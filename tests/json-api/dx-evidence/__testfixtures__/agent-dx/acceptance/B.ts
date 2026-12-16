import { Fetch, RequestManager } from '@warp-drive/core';
import { module, test } from '@warp-drive/diagnostic';
import { MockServerHandler } from '@warp-drive/holodeck';
import { startProgram } from '@warp-drive/holodeck/program';
import { buildBaseURL } from '@warp-drive/utilities';

import { program } from './program';

interface Pet {
  type: string;
  id: string;
  attributes: Record<string, unknown>;
}

module('acceptance __ID__', function () {
  test('GET /api/user/:id/pets returns the pets, and 404 for a missing user', async function (assert) {
    startProgram(this, program);
    const manager = new RequestManager().use([new MockServerHandler(this), Fetch]);

    const pets = await manager.request<{ data: Pet[] }>({
      url: buildBaseURL({ resourcePath: 'api/user/1/pets' }),
      method: 'GET',
    });
    assert.deepEqual(
      pets.content.data.map((pet) => [pet.type, pet.id, pet.attributes.name]),
      [['pet', '1', 'Rey']],
      'user 1 has Rey'
    );

    let status: number | undefined;
    try {
      await manager.request({ url: buildBaseURL({ resourcePath: 'api/user/9/pets' }), method: 'GET' });
    } catch (e) {
      status = (e as { status?: number }).status;
    }
    assert.equal(status, 404, 'a missing user is a 404');
  });

  test('POST /api/pet creates a pet with a server-assigned id', async function (assert) {
    startProgram(this, program);
    const manager = new RequestManager().use([new MockServerHandler(this), Fetch]);
    const body = JSON.stringify({
      data: {
        type: 'pet',
        attributes: { name: 'Muffin' },
        relationships: { owner: { data: { type: 'user', id: '2' } } },
      },
    });

    const created = await manager.request<{ data: Pet }>({
      url: buildBaseURL({ resourcePath: 'api/pet' }),
      method: 'POST',
      body,
    });
    assert.equal(created.response?.status, 201, 'the status is 201');
    assert.equal(created.content.data.attributes.name, 'Muffin', 'the response has the name');
    assert.true(typeof created.content.data.id === 'string' && created.content.data.id.length > 0, 'the id is set');

    const pets = await manager.request<{ data: Pet[] }>({
      url: buildBaseURL({ resourcePath: 'api/user/2/pets' }),
      method: 'GET',
    });
    assert.deepEqual(
      pets.content.data.map((pet) => pet.attributes.name).sort(),
      ['Muffin', 'Pixel'],
      'the owner now has both pets'
    );
  });
});
