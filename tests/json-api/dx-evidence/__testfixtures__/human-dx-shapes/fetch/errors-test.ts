import './program';

import { module, test } from '@warp-drive/diagnostic';
import { getIsRecording } from '@warp-drive/holodeck';

import { createStore } from '../../programs/store';
import { failureOf, setupManager, urlFor } from '../client';
import { registerProgram, Router, startProgram } from './api';

declare module './api' {
  interface ProgramRegistry {
    'dx-fetch-broken': true;
    'dx-fetch-never-registered': true;
  }
}

registerProgram('dx-fetch-broken', {
  store: () => createStore(),
  seed: async () => (await import('../../programs/seeds/users-and-pets')).default,
  router: new Router((r) => {
    r.GET('/api/pet/:id', (request, ctx) => {
      const owner = ctx.find('user', '99')!;
      return Response.json({ data: owner.attributes });
    });
    r.PATCH('/api/user/:id', async (request, ctx) => {
      const { data } = await request.json();
      ctx.push({ ...data, id: ctx.params.id });
      return Response.json({ data: ctx.find('user', ctx.params.id) });
    });
  }),
});

module('DX | fetch | runtime errors', function () {
  test('(vi) a request with no matching route', async function (assert) {
    if (!getIsRecording()) return assert.true(true, 'recording only');
    startProgram(this, 'dx-fetch-users-and-pets');
    const error = await failureOf(setupManager(this).request({ url: urlFor('api/user/1/pets'), method: 'GET' }));
    assert.equal(
      error?.message,
      "Holodeck: program \"dx-fetch-users-and-pets\" has no route for GET api/user/1/pets (request #0). Add the route to the program's Router, or declare an override for this request with GET(this, 'api/user/1/pets', ...). The router defines: GET /api/user/:id, PATCH /api/user/:id, POST /api/user."
    );
  });

  test('(vii) a handler that throws', async function (assert) {
    if (!getIsRecording()) return assert.true(true, 'recording only');
    startProgram(this, 'dx-fetch-broken');
    const error = await failureOf(setupManager(this).request({ url: urlFor('api/pet/1'), method: 'GET' }));
    assert.equal(
      error?.message,
      'Holodeck: the route handler for GET /api/pet/:id in program "dx-fetch-broken" threw while recording request #0. Cannot read properties of null (reading \'attributes\')'
    );
  });

  test('(i) a name in the registry type that no module registered', function (assert) {
    let message: string | null = null;
    try {
      startProgram(this, 'dx-fetch-never-registered');
    } catch (e) {
      message = (e as Error).message;
    }
    assert.equal(
      message,
      'Holodeck: startProgram() found no program registered as "dx-fetch-never-registered". Import the module that calls registerProgram() before the test runs. Registered: "dx-fetch-users-and-pets", "dx-fetch-broken".'
    );
  });

  test('a PATCH body that is not JSON:API reaches the store', async function (assert) {
    if (!getIsRecording()) return assert.true(true, 'recording only');
    startProgram(this, 'dx-fetch-broken');
    const body = JSON.stringify({ type: 'user', attributes: { firstName: 'X' } });
    const error = await failureOf(setupManager(this).request({ url: urlFor('api/user/1'), method: 'PATCH', body }));
    assert.equal(
      error?.message,
      'Holodeck: the route handler for PATCH /api/user/:id in program "dx-fetch-broken" threw while recording request #0. Holodeck: a program resource needs a string "type" and a string "id". Received {"id":"1"}. Use the shape { type: \'user\', id: \'1\', attributes: { ... } }.'
    );
  });
});
