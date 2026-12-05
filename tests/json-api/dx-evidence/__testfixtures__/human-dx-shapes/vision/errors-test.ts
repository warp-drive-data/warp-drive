import { module, test } from '@warp-drive/diagnostic';
import { getIsRecording } from '@warp-drive/holodeck';
import { createProgram, Router, startProgram } from '@warp-drive/holodeck/program';

import { createStore } from '../../programs/store';
import { failureOf, getUser, setupManager, urlFor } from '../client';
import { usersAndPets } from './program';

const broken = createProgram({
  name: 'dx vision broken',
  store: () => createStore(),
  seed: async () => (await import('../../programs/seeds/users-and-pets')).default,
  router: new Router((r) => {
    r.GET('/api/user/:id', () => ({
      request(ctx) {
        return { body: { data: ctx.find('user', ctx.params.userId) } };
      },
    }));
    r.GET('/api/pet/:id', () => ({
      request(ctx) {
        const owner = ctx.find('user', '99')!;
        return { body: { data: owner.attributes } };
      },
    }));
  }),
});

module('DX | vision | runtime errors', function () {
  test('(vi) a request with no matching route', async function (assert) {
    if (!getIsRecording()) return assert.true(true, 'recording only');
    startProgram(this, usersAndPets);
    const error = await failureOf(setupManager(this).request({ url: urlFor('api/user/1/pets'), method: 'GET' }));
    assert.equal(
      error?.message,
      "Holodeck: program \"dx vision\" has no route for GET api/user/1/pets (request #0). Add the route to the program's Router, or declare an override for this request with GET(this, 'api/user/1/pets', ...). The router defines: GET /api/user/:id, PATCH /api/user/:id, POST /api/user."
    );
  });

  test('(vii) a handler that throws', async function (assert) {
    if (!getIsRecording()) return assert.true(true, 'recording only');
    startProgram(this, broken);
    const error = await failureOf(setupManager(this).request({ url: urlFor('api/pet/1'), method: 'GET' }));
    assert.equal(
      error?.message,
      'Holodeck: the route handler for GET /api/pet/:id in program "dx vision broken" threw while recording request #0. Cannot read properties of null (reading \'attributes\')'
    );
  });

  test('(iii) a handler reads a param the pattern does not have', async function (assert) {
    if (!getIsRecording()) return assert.true(true, 'recording only');
    startProgram(this, broken);
    const user = await getUser(setupManager(this), '1');
    assert.equal(user, null, 'no error: the program answers 200 with { data: null }');
  });
});
