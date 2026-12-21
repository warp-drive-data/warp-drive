import { module, test } from '@warp-drive/diagnostic';
import { PATCH } from '@warp-drive/holodeck/mock';

import { createUser, failureOf, getUser, patchUser, setupManager } from '../client';
import { startProgram } from './api';
import { usersAndPets, usersAndPetsStateIds } from './program';

module('DX | direct', function () {
  test('read: a user has its attributes and its pets', async function (assert) {
    startProgram(this, usersAndPets);
    const manager = setupManager(this);

    const user = await getUser(manager, '1');

    assert.deepEqual(user.attributes, { firstName: 'Chris', lastName: 'Thoburn' }, 'the attributes');
    assert.deepEqual(user.relationships?.pets.data, [{ type: 'pet', id: '1' }], 'the pets');
  });

  test('mutation chain: a pet moves to another owner', async function (assert) {
    startProgram(this, usersAndPets);
    const manager = setupManager(this);
    const pets = [
      { type: 'pet', id: '1' },
      { type: 'pet', id: '2' },
    ];

    await patchUser(
      manager,
      '1',
      JSON.stringify({ data: { type: 'user', id: '1', relationships: { pets: { data: pets } } } })
    );
    const tom = await getUser(manager, '2');

    assert.deepEqual(tom.relationships?.pets.data, [], 'the second user has no pets');
  });

  test('create: the program assigns the id', async function (assert) {
    startProgram(this, usersAndPets);
    const manager = setupManager(this);

    const created = await createUser(manager, { firstName: 'Krystan', lastName: 'HuffMenne' });
    const user = await getUser(manager, created.id);

    assert.equal(created.id, '3', 'the program assigned the id');
    assert.deepEqual(user.attributes, { firstName: 'Krystan', lastName: 'HuffMenne' }, 'the new user reads back');
  });

  // dx:option state-ids
  test('create, ids from state: the program assigns the id', async function (assert) {
    startProgram(this, usersAndPetsStateIds);
    const manager = setupManager(this);

    const created = await createUser(manager, { firstName: 'Krystan', lastName: 'HuffMenne' });
    const user = await getUser(manager, created.id);

    assert.equal(created.id, '3', 'the program assigned the id');
    assert.deepEqual(user.attributes, { firstName: 'Krystan', lastName: 'HuffMenne' }, 'the new user reads back');
  });
  // dx:end-option

  test('error and override: a 404, then a mocked 409, then the program', async function (assert) {
    startProgram(this, usersAndPets);
    const manager = setupManager(this);
    const body = JSON.stringify({ data: { type: 'user', id: '1', attributes: { firstName: 'Christopher' } } });

    const missing = await failureOf(getUser(manager, '99'));
    await PATCH(this, 'api/user/1', () => ({ errors: [{ status: '409', title: 'Conflict' }] }), { status: 409, body });
    const conflict = await failureOf(patchUser(manager, '1', body));
    const served = await patchUser(manager, '1', body);

    assert.equal(missing?.status, 404, 'an unknown user is a 404');
    assert.equal(conflict?.status, 409, 'the mock answers the first PATCH');
    assert.equal(served.attributes?.firstName, 'Christopher', 'the program answers the second PATCH');
  });
});
