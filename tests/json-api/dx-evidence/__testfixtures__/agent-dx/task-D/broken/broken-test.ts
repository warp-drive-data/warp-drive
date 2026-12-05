import { Fetch, RequestManager } from '@warp-drive/core';
import { module, test } from '@warp-drive/diagnostic';
import { MockServerHandler } from '@warp-drive/holodeck';
import { PATCH } from '@warp-drive/holodeck/mock';
import { startProgram } from '@warp-drive/holodeck/program';
import { buildBaseURL } from '@warp-drive/utilities';

import { flaky, program } from './program';

interface Resource {
  type: string;
  id: string;
  attributes: Record<string, unknown>;
  relationships?: Record<string, { data: unknown }>;
}
interface Doc {
  data: Resource;
}
interface ListDoc {
  data: Resource[];
}

function setup(context: object): RequestManager {
  return new RequestManager().use([new MockServerHandler(context), Fetch]);
}
function urlFor(resourcePath: string): string {
  return buildBaseURL({ resourcePath });
}
async function statusOf(promise: Promise<unknown>): Promise<number | undefined> {
  try {
    const result = (await promise) as { response?: { status?: number } };
    return result.response?.status;
  } catch (e) {
    return (e as { status?: number }).status;
  }
}

module('task D', function () {
  test('1 reads a user', async function (assert) {
    startProgram(this, 'users and pets');
    const user = await setup(this).request<Doc>({ url: urlFor('api/user/1'), method: 'GET' });

    assert.equal(user.content.data.attributes.firstName, 'Chris', 'the user is Chris');
  });

  test('2 reads a pet', async function (assert) {
    startProgram(this, program);
    const pet = await setup(this).request<Doc>({ url: urlFor('api/pet/1'), method: 'GET' });

    assert.equal(pet.content.data.attributes.name, 'Rey', 'the pet is Rey');
  });

  test('3 lists the pets of a user', async function (assert) {
    startProgram(this, program);
    const pets = await setup(this).request<ListDoc>({ url: urlFor('api/user/1/pets'), method: 'GET' });

    assert.deepEqual(
      pets.content.data.map((pet) => pet.attributes.name),
      ['Rey'],
      'user 1 owns Rey'
    );
  });

  test('4 deletes a pet', async function (assert) {
    startProgram(this, program);
    const manager = setup(this);

    const removed = await manager.request({ url: urlFor('api/pet/2'), method: 'DELETE' });
    const user = await manager.request<Doc>({ url: urlFor('api/user/2'), method: 'GET' });

    assert.equal(removed.response?.status, 204, 'the delete has status 204');
    assert.deepEqual(user.content.data.relationships?.pets?.data, [], 'user 2 has no pet');
  });

  test('5 the second rename is a conflict', async function (assert) {
    startProgram(this, flaky);
    const manager = setup(this);
    const rename = () =>
      manager.request<Doc>({
        url: urlFor('api/user/1'),
        method: 'PATCH',
        body: JSON.stringify({ data: { type: 'user', id: '1', attributes: { firstName: 'Christopher' } } }),
      });

    const first = await rename();
    const second = await statusOf(rename());

    assert.equal(first.content.data.attributes.firstName, 'Christopher', 'the first rename succeeds');
    assert.equal(second, 409, 'the second rename is a conflict');
  });

  test('6 reads two users', async function (assert) {
    const manager = setup(this);
    const first = await manager.request<Doc>({ url: urlFor('api/user/1'), method: 'GET' });
    startProgram(this, program);
    const second = await manager.request<Doc>({ url: urlFor('api/user/2'), method: 'GET' });

    assert.equal(first.content.data.attributes.firstName, 'Chris', 'user 1 is Chris');
    assert.equal(second.content.data.attributes.firstName, 'Tom', 'user 2 is Tom');
  });

  test('7 creates a user', async function (assert) {
    startProgram(this, program);
    const created = await setup(this).request<Doc>({
      url: urlFor('api/user'),
      method: 'POST',
      body: { data: { type: 'user', attributes: { firstName: 'Krystan', lastName: 'HuffMenne' } } },
    });

    assert.equal(created.content.data.id, '3', 'the new user has id 3');
    assert.equal(created.content.data.attributes.firstName, 'Krystan', 'the new user is Krystan');
  });

  test('8 reads a user two times', async function (assert) {
    startProgram(this, program);
    const manager = setup(this);
    await PATCH(this, 'api/user/1', () => ({ data: { type: 'user', id: '1', attributes: { firstName: 'Mocked' } } }));

    const first = await manager.request<Doc>({ url: urlFor('api/user/1'), method: 'GET' });
    const second = await manager.request<Doc>({ url: urlFor('api/user/1'), method: 'GET' });

    assert.equal(first.content.data.attributes.firstName, 'Chris', 'the first read is Chris');
    assert.equal(second.content.data.attributes.firstName, 'Chris', 'the second read is Chris');
  });

  test('9 reads the owner of a pet', async function (assert) {
    startProgram(this, program);
    const owner = await setup(this).request<Doc>({ url: urlFor('api/pet/1/owner'), method: 'GET' });

    assert.equal(owner.content.data.attributes.firstName, 'Chris', 'the owner of Rey is Chris');
  });
});
