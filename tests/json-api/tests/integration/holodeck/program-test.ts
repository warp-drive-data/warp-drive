import { Fetch, recordIdentifierFor, RequestManager, useRecommendedStore } from '@warp-drive/core';
import { withDefaults } from '@warp-drive/core/reactive';
import { withReactiveResponse } from '@warp-drive/core/request';
import type { Type } from '@warp-drive/core/types/symbols';
import { module, test } from '@warp-drive/diagnostic';
import { getIsRecording, MockServerHandler, setTestId } from '@warp-drive/holodeck';
import { GET, PATCH } from '@warp-drive/holodeck/mock';
import type { BehaviorMap, Program, RouteHandler, Seed, SeedResource } from '@warp-drive/holodeck/program';
import { createProgram, Router, serializeCache, startProgram, updateProgram } from '@warp-drive/holodeck/program';
import { JSONAPICache } from '@warp-drive/json-api';
import { buildBaseURL } from '@warp-drive/utilities';

import { router } from '../../programs/router';
import seed from '../../programs/seeds/users-and-pets';
import { createStore } from '../../programs/store';
import { usersAndPets } from '../../programs/users-and-pets';

interface NewUser {
  [Type]: 'user';
  id: string | null;
  firstName: string;
}

interface UserDocument {
  data: SeedResource;
}

function setupManager(context: object): RequestManager {
  return new RequestManager().use([new MockServerHandler(context), Fetch]);
}

function urlFor(resourcePath: string): string {
  return buildBaseURL({ resourcePath });
}

async function getUser(manager: RequestManager, id: string): Promise<SeedResource> {
  const { content } = await manager.request<UserDocument>({ url: urlFor(`api/user/${id}`), method: 'GET' });
  return content.data;
}

function patchUser(manager: RequestManager, id: string, changes: Partial<SeedResource>): Promise<unknown> {
  return manager.request({
    url: urlFor(`api/user/${id}`),
    method: 'PATCH',
    body: JSON.stringify({ data: { type: 'user', id, ...changes } }),
  });
}

/**
 * A program that counts what runs, so that a test can assert what replay skips.
 */
const typedForUser: RouteHandler<'/api/user/:id'> = {
  request: (ctx) => ({ body: { data: ctx.find('user', ctx.params.id) } }),
};

function setupCountedProgram(): {
  program: Program;
  calls: { store: number; seed: number; define: number; handler: number };
} {
  const calls = { store: 0, seed: 0, define: 0, handler: 0 };
  const router = new Router((r) => {
    calls.define++;
    r.GET('/api/user/:id', () => ({
      request(ctx) {
        calls.handler++;
        return { body: { data: ctx.find('user', ctx.params.id) } };
      },
    }));
  });
  const program = createProgram({
    name: 'counted',
    store: () => {
      calls.store++;
      return createStore();
    },
    seed: () => {
      calls.seed++;
      return seed;
    },
    router,
  });
  return { program, calls };
}

/**
 * Ends a context that a test created for itself, and returns the error that
 * the unused-mock check reports, if any.
 */
function endContext(context: object): Error | null {
  try {
    setTestId(context, null);
    return null;
  } catch (e) {
    return e as Error;
  }
}

async function failureOf(promise: Promise<unknown>): Promise<Error | null> {
  try {
    await promise;
    return null;
  } catch (e) {
    return e as Error;
  }
}

module('Integration | holodeck | programs', function () {
  test('a program answers a request from its seed', async function (assert) {
    startProgram(this, usersAndPets);
    const manager = setupManager(this);

    const user = await getUser(manager, '1');

    assert.deepEqual(user.attributes, { firstName: 'Chris', lastName: 'Thoburn' }, 'the seed attributes are returned');
    assert.deepEqual(
      user.relationships?.pets,
      {
        links: { self: '/api/user/1/relationships/pets', related: '/api/user/1/pets' },
        data: [{ type: 'pet', id: '1' }],
      },
      'the relationship has its links, and its data has no lid'
    );
  });

  test('a mutation changes what a later request returns', async function (assert) {
    startProgram(this, usersAndPets);
    const manager = setupManager(this);

    await patchUser(manager, '1', {
      relationships: {
        pets: {
          data: [
            { type: 'pet', id: '1' },
            { type: 'pet', id: '2' },
          ],
        },
      },
    });
    const chris = await getUser(manager, '1');
    const tom = await getUser(manager, '2');

    assert.deepEqual(
      chris.relationships?.pets?.data,
      [
        { type: 'pet', id: '1' },
        { type: 'pet', id: '2' },
      ],
      'the first user has both pets'
    );
    assert.deepEqual(
      chris.relationships?.pets?.links,
      { self: '/api/user/1/relationships/pets', related: '/api/user/1/pets' },
      'a write that names no links keeps the stored links'
    );
    assert.deepEqual(tom.relationships?.pets?.data, [], 'the store moved the pet away from the second user');
  });

  test('replay does not boot the program', async function (assert) {
    const { program, calls } = setupCountedProgram();
    startProgram(this, program);
    const manager = setupManager(this);

    assert.deepEqual(calls, { store: 0, seed: 0, define: 0, handler: 0 }, 'startProgram boots nothing');

    const first = await getUser(manager, '1');
    const second = await getUser(manager, '1');

    assert.equal(first.attributes?.firstName, 'Chris', 'the first request has its answer');
    assert.equal(second.attributes?.firstName, 'Chris', 'the second request has its answer');
    if (getIsRecording()) {
      assert.deepEqual(
        calls,
        { store: 1, seed: 1, define: 1, handler: 2 },
        'recording boots once and runs each handler'
      );
    } else {
      assert.deepEqual(calls, { store: 0, seed: 0, define: 0, handler: 0 }, 'replay runs no program code');
    }
  });

  test('each test context has its own program store', async function (assert) {
    const a = {};
    const b = {};
    setTestId(a, 'holoprograms-isolation-a');
    setTestId(b, 'holoprograms-isolation-b');
    startProgram(a, usersAndPets);
    startProgram(b, usersAndPets);
    const managerA = setupManager(a);
    const managerB = setupManager(b);

    await Promise.all([
      patchUser(managerA, '1', { attributes: { firstName: 'A' } }),
      patchUser(managerB, '1', { attributes: { firstName: 'B' } }),
    ]);
    const [userA, userB] = await Promise.all([getUser(managerA, '1'), getUser(managerB, '1')]);

    assert.equal(userA.attributes?.firstName, 'A', 'context a reads its own write');
    assert.equal(userB.attributes?.firstName, 'B', 'context b reads its own write');
    assert.equal(endContext(a), null, 'context a ends clean');
    assert.equal(endContext(b), null, 'context b ends clean');
  });

  test('a mock declared before a request owns that request, and the program owns the next', async function (assert) {
    startProgram(this, usersAndPets);
    const manager = setupManager(this);
    const body = JSON.stringify({ data: { type: 'user', id: '1', attributes: { firstName: 'Christopher' } } });
    const patch = () => manager.request<UserDocument>({ url: urlFor('api/user/1'), method: 'PATCH', body });

    await PATCH(
      this,
      'api/user/1',
      () => ({ data: { type: 'user', id: '1', attributes: { firstName: 'OVERRIDE' } } }),
      {
        body,
      }
    );
    const overridden = await patch();
    const afterOverride = await getUser(manager, '1');
    const served = await patch();

    assert.equal(overridden.content.data.attributes?.firstName, 'OVERRIDE', 'PATCH #0 reads the mock');
    assert.equal(
      afterOverride.attributes?.firstName,
      'Chris',
      'the overridden request did not change the program store'
    );
    assert.equal(served.content.data.attributes?.firstName, 'Christopher', 'PATCH #1 reads the program');
  });

  test('a mock declared after a program-served request lands on the next request', async function (assert) {
    startProgram(this, usersAndPets);
    const manager = setupManager(this);

    const first = await getUser(manager, '1');
    await GET(this, 'api/user/1', () => ({ data: { type: 'user', id: '1', attributes: { firstName: 'OVERRIDE' } } }));
    const second = await getUser(manager, '1');
    const third = await getUser(manager, '1');

    assert.equal(first.attributes?.firstName, 'Chris', 'GET #0 reads the program');
    assert.equal(second.attributes?.firstName, 'OVERRIDE', 'GET #1 reads the mock');
    assert.equal(third.attributes?.firstName, 'Chris', 'GET #2 reads the program');
  });

  test('a mock declared while a program-served request is in flight lands after it', async function (assert) {
    startProgram(this, usersAndPets);
    const manager = setupManager(this);

    const inFlight = getUser(manager, '1');
    await GET(this, 'api/user/1', () => ({ data: { type: 'user', id: '1', attributes: { firstName: 'OVERRIDE' } } }));
    const first = await inFlight;
    const second = await getUser(manager, '1');

    assert.equal(first.attributes?.firstName, 'Chris', 'GET #0 was issued first, so the program owns it');
    assert.equal(second.attributes?.firstName, 'OVERRIDE', 'GET #1 reads the mock');
  });

  test('a mock that no request reaches fails the test, with a program started', async function (assert) {
    const context = {};
    setTestId(context, 'holoprograms-unused-override');
    startProgram(context, usersAndPets);
    const manager = setupManager(context);

    await GET(context, 'api/user/2', () => ({
      data: { type: 'user', id: '2', attributes: { firstName: 'OVERRIDE' } },
    }));
    await getUser(manager, '1');

    assert.equal(
      endContext(context)?.message,
      'Holodeck: this test declared mocks it never requested.\n\n\tGET api/user/2 (mocked 1, requested 0)\n\n' +
        'A mock that is never requested proves nothing. Remove it, or make the request it describes.',
      'the unused-mock check names the mock, and does not name the program-served request'
    );
  });

  test('program-served requests do not trip the unused-mock check', async function (assert) {
    const context = {};
    setTestId(context, 'holoprograms-no-false-report');
    startProgram(context, usersAndPets);
    const manager = setupManager(context);

    await getUser(manager, '1');
    await getUser(manager, '1');
    await getUser(manager, '2');
    await patchUser(manager, '1', { attributes: { firstName: 'Christopher' } });

    assert.equal(endContext(context), null, 'four program-served requests report nothing');
  });

  test('a request with no route fails with a message that names the fix', async function (assert) {
    startProgram(this, usersAndPets);
    const manager = setupManager(this);

    const error = await failureOf(manager.request({ url: urlFor('api/user/1/pets'), method: 'GET' }));

    if (getIsRecording()) {
      assert.equal(
        error?.message,
        'Holodeck: program "users and pets" has no route for GET api/user/1/pets (request #0). ' +
          "Add the route to the program's Router, or declare an override for this request with " +
          "GET(this, 'api/user/1/pets', ...). " +
          'The router defines: GET /api/user/:id, PATCH /api/user/:id, POST /api/user/ops/bulk.create, ' +
          'GET /api/pet/:id, POST /api/pet, DELETE /api/pet/:id.',
        'recording names the missing route and both fixes'
      );
    } else {
      assert.true(
        error!.message.includes(
          'This test started program "users and pets". Programs do not run in replay, so every request the program ' +
            'serves needs a committed fixture. Run the test locally to record it, then commit .mock-cache.'
        ),
        `replay explains the missing fixture: ${error?.message}`
      );
    }
  });

  test('updateProgram changes the program store for one test', async function (assert) {
    startProgram(this, usersAndPets);
    const manager = setupManager(this);
    let calls = 0;

    await updateProgram(this, () => {
      calls++;
      return [
        { type: 'user', id: '1', attributes: { firstName: 'Updated' } },
        {
          type: 'pet',
          id: '3',
          attributes: { name: 'Muffin' },
          relationships: { owner: { data: { type: 'user', id: '1' } } },
        },
      ];
    });
    const user = await getUser(manager, '1');

    assert.equal(calls, getIsRecording() ? 1 : 0, 'the callback runs only while the suite records');
    assert.deepEqual(
      user.attributes,
      { firstName: 'Updated', lastName: 'Thoburn' },
      'the update merged into the seeded resource'
    );
    assert.deepEqual(
      user.relationships?.pets?.data,
      [
        { type: 'pet', id: '1' },
        { type: 'pet', id: '3' },
      ],
      'a later request lists the new pet, at the end of the list of its owner'
    );
  });

  test('updateProgram rejects each wrong call with a message that names the fix', async function (assert) {
    const noProgram = await failureOf(updateProgram(this, () => []));
    const noTestId = await failureOf(updateProgram({}, () => []));
    startProgram(this, usersAndPets);
    const noFunction = await failureOf(updateProgram(this, [] as never));
    const wrongShape = await failureOf(updateProgram(this, () => ({ type: 'user', id: '1' }) as never));

    assert.equal(
      noProgram?.message,
      'Holodeck: updateProgram() needs a started program. Call startProgram(this, program) first, at the start of the test.',
      'a call before startProgram'
    );
    assert.true(
      noTestId!.message.startsWith('Holodeck: updateProgram() needs a test context that has a test id.'),
      'a context without a test id rejects, and does not throw'
    );
    assert.true(
      noFunction!.message.startsWith('Holodeck: updateProgram() needs a function that returns the resources'),
      'a value in place of the function'
    );
    if (getIsRecording()) {
      assert.true(
        wrongShape!.message.startsWith(
          'Holodeck: the updateProgram() callback must return an array of resource objects or a document with "data".'
        ),
        'a callback that returns one bare resource'
      );
    } else {
      assert.equal(wrongShape, null, 'replay does not run the callback');
    }
  });

  test('a query with a comma and brackets records and replays', async function (assert) {
    startProgram(this, usersAndPets);
    const manager = setupManager(this);

    const { content } = await manager.request<UserDocument>({
      url: `${urlFor('api/user/1')}?include=pets,pets.owner&fields[user]=firstName`,
      method: 'GET',
    });

    assert.equal(content.data.id, '1', 'the program keys the fixture the way replay looks it up');
  });

  test('a handler result with a null body records a 204, and a removal clears each reference', async function (assert) {
    startProgram(this, usersAndPets);
    const manager = setupManager(this);

    const removal = await manager.request({ url: urlFor('api/pet/1'), method: 'DELETE' });
    const owner = await getUser(manager, '1');
    const missing = await failureOf(manager.request({ url: urlFor('api/pet/1'), method: 'GET' }));

    assert.equal(removal.response?.status, 204, 'a null body gives 204');
    assert.deepEqual(owner.relationships?.pets?.data, [], 'the owner no longer lists the removed pet');
    assert.equal((missing as Error & { status?: number })?.status, 404, 'a later read of the pet is a 404');
  });

  // This branch adds safety protocols, so the three members are not reserved any more.
  test('a handler with named protocols and no selector fails while recording', async function (assert) {
    const router = new Router((r) => {
      r.GET(
        '/api/user/:id',
        () =>
          ({
            request: () => ({ body: { data: null } }),
            protocols: { found: {}, missing: {} },
          })
      );
    });
    startProgram(this, createProgram({ name: 'reserved', store: () => createStore(), seed: () => [], router }));
    const manager = setupManager(this);

    const error = await failureOf(manager.request({ url: urlFor('api/user/1'), method: 'GET' }));

    if (getIsRecording()) {
      assert.equal(
        error?.message,
        'Holodeck: the route handler for GET /api/user/:id declares named protocols without `responseProtocol`. ' +
          'Add `responseProtocol(request, response)` and return the name of the protocol for that response.',
        'recording rejects the protocols'
      );
    } else {
      assert.true(error!.message.includes('This test started program "reserved".'), 'replay has no fixture to serve');
    }
  });

  test('a record that the client created does not hide a program resource', async function (assert) {
    startProgram(this, usersAndPets);
    const store = createStore([new MockServerHandler(this)]);
    const body = JSON.stringify({ data: [{ type: 'user', attributes: { firstName: 'Krystan' } }] });
    const created = store.createRecord<NewUser>('user', { firstName: 'Krystan' });

    await store.request(
      withReactiveResponse({
        op: 'createRecord',
        url: urlFor('api/user/ops/bulk.create'),
        method: 'POST',
        body,
        records: [recordIdentifierFor(created)],
      })
    );
    const user = await getUser(setupManager(this), '3');

    assert.equal(created.id, '3', 'the program assigned the id');
    assert.equal(user.attributes?.firstName, 'Krystan', 'the program finds the created resource by its id');
    store.destroy();
  });

  test('a seed and a write need no links for a linksMode relationship', async function (assert) {
    const router = new Router((r) => {
      r.GET('/api/pet/:id', () => ({ request: (ctx) => ({ body: { data: ctx.find('pet', ctx.params.id) } }) }));
      r.POST('/api/pet', () => ({
        request(ctx) {
          const { data } = ctx.body as { data: Omit<SeedResource, 'id'> };
          ctx.push({ ...data, id: '2' });
          return { body: { data: ctx.find('pet', '2') } };
        },
      }));
    });
    const program = createProgram({
      name: 'no links',
      store: () => createStore(),
      seed: () => [
        { type: 'user', id: '1', relationships: { pets: { data: [{ type: 'pet', id: '1' }] } } },
        {
          type: 'pet',
          id: '1',
          attributes: { name: 'Rey' },
          relationships: { owner: { data: { type: 'user', id: '1' } } },
        },
      ],
      router,
    });
    startProgram(this, program);
    const manager = setupManager(this);

    const seeded = await manager.request<UserDocument>({ url: urlFor('api/pet/1'), method: 'GET' });
    const created = await manager.request<UserDocument>({
      url: urlFor('api/pet'),
      method: 'POST',
      body: JSON.stringify({
        data: {
          type: 'pet',
          attributes: { name: 'Muffin' },
          relationships: { owner: { data: { type: 'user', id: '1' } } },
        },
      }),
    });

    assert.deepEqual(seeded.content.data.relationships?.owner?.data, { type: 'user', id: '1' }, 'the seed loads');
    assert.deepEqual(created.content.data.relationships?.owner?.data, { type: 'user', id: '1' }, 'the write lands');
  });

  test('a request delay lets a later mutation land first, and the mock server waits for both delays', async function (assert) {
    const program = createProgram({
      name: 'delays',
      store: () => createStore(),
      seed: async () => (await import('../../programs/seeds/users-and-pets')).default,
      router,
      behaviors: (r) => {
        r.GET('/api/user/:id', [{ requestDelay: 150, responseDelay: 50 }]);
      },
    });
    startProgram(this, program);
    const manager = setupManager(this);

    const start = performance.now();
    const slow = manager.request<UserDocument>({ url: urlFor('api/user/1'), method: 'GET' });
    // The write has the same URL and the same request number as the delayed read.
    await patchUser(manager, '1', { attributes: { firstName: 'Later' } });
    const written = performance.now() - start;
    const delayed = await slow;
    const elapsed = performance.now() - start;
    const next = await manager.request<UserDocument>({ url: urlFor('api/user/1'), method: 'GET' });
    const afterNext = performance.now() - start - elapsed;

    assert.equal(delayed.content.data.attributes?.firstName, 'Later', 'the delayed read sees the later write');
    assert.true(written < 150, `the write does not wait for the delayed read (${Math.round(written)} ms)`);
    assert.true(elapsed >= 195, `the delayed read takes the sum of both delays or more (${Math.round(elapsed)} ms)`);
    assert.true(
      afterNext < 150,
      `the array has one entry, so the next read has no delay (${Math.round(afterNext)} ms)`
    );
    assert.equal(next.content.data.attributes?.firstName, 'Later', 'the next read has the same state');
    // oxlint-disable-next-line no-console
    console.log(`[delays] mode=${getIsRecording() ? 'record' : 'replay'} delayed read ${Math.round(elapsed)} ms`);
  });

  test('a delayed response does not hold a request for the same URL', async function (assert) {
    const program = createProgram({
      name: 'slow first read',
      store: () => createStore(),
      seed: () => seed,
      router,
      behaviors: (r) => {
        r.GET('/api/user/:id', [{ responseDelay: 300 }]);
      },
    });
    startProgram(this, program);
    const manager = setupManager(this);
    const order: string[] = [];

    // The read and the write are each request 0 of their method for this path,
    // so the browser sends them to the same URL.
    const read = getUser(manager, '1').then(() => order.push('read'));
    const write = patchUser(manager, '1', { attributes: { firstName: 'Fast' } }).then(() => order.push('write'));
    await Promise.all([read, write]);

    assert.deepEqual(order, ['write', 'read'], 'the write ends before the delayed read');
  });

  test('a program loads its seed before it defines its behaviors', async function (assert) {
    const order: string[] = [];
    const program = createProgram({
      name: 'boot order',
      store: () => createStore(),
      seed: async () => {
        await Promise.resolve();
        order.push('seed');
        return seed;
      },
      router,
      behaviors: (r) => {
        order.push('behaviors');
        r.GET('/api/user/:id', {});
      },
    });
    startProgram(this, program);

    await getUser(setupManager(this), '1');

    assert.deepEqual(order, getIsRecording() ? ['seed', 'behaviors'] : [], 'the order of the boot');
  });

  test('a route handler with no request function fails while recording', async function (assert) {
    const router = new Router((r) => {
      // On this branch the relay RFC makes `request` optional, so this compiles. The program still fails the request.
      r.GET('/api/user/:id', {});
    });
    startProgram(this, createProgram({ name: 'no request', store: () => createStore(), seed: () => [], router }));
    const manager = setupManager(this);

    const error = await failureOf(manager.request({ url: urlFor('api/user/1'), method: 'GET' }));

    if (getIsRecording()) {
      assert.equal(
        error?.message,
        'Holodeck: the route GET /api/user/:id has no route handler. A route handler is an object with a ' +
          "request(ctx, request) method. Use r.GET('/api/user/:id', { request(ctx) { return { body: { data: null } }; } }), " +
          'or a function that returns such an object.',
        'recording rejects the handler'
      );
    } else {
      assert.true(error!.message.includes('This test started program "no request".'), 'replay has no fixture to serve');
    }
  });

  test('an after behavior changes the program state when the response reaches the application', async function (assert) {
    const program = createProgram({
      name: 'after',
      store: () => createStore(),
      seed: async () => (await import('../../programs/seeds/users-and-pets')).default,
      router,
      behaviors: (r) => {
        r.PATCH('/api/user/:id', {
          after(ctx) {
            ctx.push({ type: 'user', id: ctx.params.id, attributes: { lastName: 'Processed' } });
          },
        });
      },
    });
    startProgram(this, program);
    const manager = setupManager(this);
    const url = urlFor('api/user/1');

    const patch = manager.request<UserDocument>({
      url,
      method: 'PATCH',
      body: JSON.stringify({ data: { type: 'user', id: '1', attributes: { firstName: 'Christopher' } } }),
    });
    const during = manager.request<UserDocument>({ url, method: 'GET' });
    const [patched, inFlight] = await Promise.all([patch, during]);
    const later = await manager.request<UserDocument>({ url, method: 'GET' });

    assert.equal(patched.content.data.attributes?.lastName, 'Thoburn', 'the response has the state before after()');
    assert.equal(inFlight.content.data.attributes?.firstName, 'Christopher', 'a request in flight sees the write');
    assert.equal(inFlight.content.data.attributes?.lastName, 'Thoburn', 'a request in flight does not see after()');
    assert.equal(later.content.data.attributes?.lastName, 'Processed', 'a later request sees after()');
  });

  test('mintId gives each created resource the next id, and does not use an id again', async function (assert) {
    startProgram(this, usersAndPets);
    const manager = setupManager(this);
    const create = (name: string) =>
      manager.request<UserDocument>({
        url: urlFor('api/pet'),
        method: 'POST',
        body: JSON.stringify({ data: { type: 'pet', attributes: { name } } }),
      });

    const first = await create('Muffin');
    await manager.request({ url: urlFor('api/pet/3'), method: 'DELETE' });
    const second = await create('Biscuit');

    assert.equal(first.response?.status, 201, 'a POST with a body has status 201');
    assert.equal(first.content.data.id, '3', 'the seed has pets 1 and 2, so the first new id is 3');
    assert.equal(second.content.data.id, '4', 'the id of a removed resource is not used again');
  });

  test('serializeCache turns created records into a seed, with the same ids each time', async function (assert) {
    function build(): Promise<Seed> {
      const store = createStore();
      const rey = store.createRecord('pet', { id: '1', name: 'Rey' });
      const pixel = store.createRecord('pet', { name: 'Pixel' });
      store.createRecord('user', { id: '1', firstName: 'Chris', pets: [rey, pixel] });
      return serializeCache(store);
    }
    const first = await build();
    const second = await build();

    assert.deepEqual(first, second, 'two runs of the seed function give the same seed');
    assert.deepEqual(
      first.map((resource) => `${resource.type}:${resource.id}`),
      ['user:1', 'pet:1', 'pet:pet-1'],
      'the record with no id gets a minted id'
    );
    assert.deepEqual(
      first[0].relationships?.pets?.data,
      [
        { type: 'pet', id: '1' },
        { type: 'pet', id: 'pet-1' },
      ],
      'a relationship names the record by its minted id'
    );

    startProgram(this, createProgram({ name: 'created', store: () => createStore(), seed: build, router }));
    const manager = setupManager(this);
    const pet = await manager.request<{ data: SeedResource }>({ url: urlFor('api/pet/pet-1'), method: 'GET' });

    assert.equal(pet.content.data.attributes?.name, 'Pixel', 'the program serves the record by its minted id');
    assert.deepEqual(pet.content.data.relationships?.owner?.data, { type: 'user', id: '1' }, 'with its owner');
  });

  test('serializeCache does not give an id that the store already has', async function (assert) {
    const store = createStore();
    store.createRecord('pet', { id: 'pet-1', name: 'Rey' });
    store.createRecord('pet', { name: 'Pixel' });
    store.createRecord('pet', { name: 'Muffin' });

    const made = await serializeCache(store);

    assert.deepEqual(
      made.map((resource) => `${resource.id}:${String(resource.attributes?.name)}`),
      ['pet-1:Rey', 'pet-2:Pixel', 'pet-3:Muffin'],
      'the default id skips the id that a record already has'
    );

    let message = '';
    try {
      await serializeCache(store, { mintId: () => 'pet-1' });
    } catch (e) {
      message = (e as Error).message;
    }
    assert.equal(
      message,
      'Holodeck: the mintId option of serializeCache() returned "pet-1" for pet #1, and another pet already has that id. ' +
        'Return an id that no resource of the type has.',
      'a mintId option that returns a used id fails'
    );
  });

  test('a type and an id that join to the same text name two resources', async function (assert) {
    const BlogStore = useRecommendedStore({
      cache: JSONAPICache,
      schemas: [
        withDefaults({ type: 'blog', fields: [{ name: 'title', kind: 'field' }] }),
        withDefaults({ type: 'blog-post', fields: [{ name: 'title', kind: 'field' }] }),
      ],
    });
    const blogs = new Router((r) => {
      r.GET('/api/both', {
        request: (ctx) => ({ body: { data: [ctx.find('blog', 'post-1'), ctx.find('blog-post', '1')] } }),
      });
    });
    const program = createProgram({
      name: 'blogs',
      store: () => new BlogStore(),
      seed: () => [
        { type: 'blog', id: 'post-1', attributes: { title: 'a blog' } },
        { type: 'blog-post', id: '1', attributes: { title: 'a post' } },
      ],
      router: blogs,
    });
    startProgram(this, program);

    const both = await setupManager(this).request<{ data: SeedResource[] }>({ url: urlFor('api/both'), method: 'GET' });

    assert.deepEqual(
      both.content.data.map((resource) => `${resource.type} ${resource.id}: ${String(resource.attributes?.title)}`),
      ['blog post-1: a blog', 'blog-post 1: a post'],
      'each resource keeps its own type, id, and attributes'
    );
  });

  test('a QUERY request with a body records and replays', async function (assert) {
    const search = new Router((r) => {
      r.QUERY('/api/users', {
        request(ctx) {
          const { firstName } = ctx.body as { firstName: string };
          return { body: { data: ctx.findAll('user').filter((user) => user.attributes?.firstName === firstName) } };
        },
      });
    });
    startProgram(this, createProgram({ name: 'search', store: () => createStore(), seed: () => seed, router: search }));

    const found = await setupManager(this).request<{ data: SeedResource[] }>({
      url: urlFor('api/users'),
      method: 'QUERY',
      body: JSON.stringify({ firstName: 'Tom' }),
    });

    assert.equal(found.response?.status, 200, 'a QUERY has status 200');
    assert.deepEqual(
      found.content.data.map((user) => user.id),
      ['2'],
      'the route handler reads the body of the QUERY'
    );
  });

  test('findRelated gives the resources of a relationship, in order', async function (assert) {
    const related = new Router((r) => {
      r.GET('/api/user/:id/pets', {
        request: (ctx) => ({ body: { data: ctx.findRelated('user', ctx.params.id, 'pets') } }),
      });
      r.GET('/api/pet/:id/owner', {
        request: (ctx) => ({ body: { data: ctx.findRelated('pet', ctx.params.id, 'owner') } }),
      });
      r.GET('/api/user/:id/friends', {
        request: (ctx) => ({ body: { data: ctx.findRelated('user', ctx.params.id, 'friends') } }),
      });
    });
    startProgram(
      this,
      createProgram({ name: 'related', store: () => createStore(), seed: () => seed, router: related })
    );
    const manager = setupManager(this);
    const list = async (path: string) =>
      (await manager.request<{ data: SeedResource[] }>({ url: urlFor(path), method: 'GET' })).content.data;
    await updateProgram(this, () => [
      {
        type: 'pet',
        id: '3',
        attributes: { name: 'Muffin' },
        relationships: { owner: { data: { type: 'user', id: '1' } } },
      },
    ]);

    const pets = await list('api/user/1/pets');
    const owner = await list('api/pet/2/owner');
    const none = await list('api/user/99/pets');
    const wrong = await failureOf(manager.request({ url: urlFor('api/user/1/friends'), method: 'GET' }));

    assert.deepEqual(
      pets.map((pet) => pet.attributes?.name),
      ['Rey', 'Muffin'],
      'a to-many relationship gives each resource, and a new one is last'
    );
    assert.deepEqual(
      owner.map((user) => user.attributes?.firstName),
      ['Tom'],
      'a to-one relationship gives an array with one resource'
    );
    assert.deepEqual(none, [], 'a resource that the store does not have gives an empty array');
    if (getIsRecording()) {
      assert.equal(
        wrong?.message,
        'Holodeck: the route handler for GET /api/user/:id/friends in program "related" threw while recording request #0. ' +
          'Holodeck: ctx.findRelated() names the relationship "friends", and the schema of "user" has no such relationship. ' +
          'Its relationships are: pets.',
        'a wrong relationship name'
      );
    }
  });

  test('a wrong call in a route handler fails while recording, with a message that names the fix', async function (assert) {
    function explodes(): never {
      throw new Error('the handler has a defect');
    }
    const loose: RouteHandler = {
      request: (ctx) => ({ body: { data: ctx.find('user', ctx.params.userId) } }),
    };
    const failing = new Router((r) => {
      r.GET('/api/wrong-param/:id', loose);
      r.GET('/api/wrong-type/:id', { request: (ctx) => ({ body: { data: ctx.find('users', ctx.params.id) } }) });
      r.POST('/api/no-body', { request: (ctx) => ({ body: { data: ctx.bodyResource() } }) });
      r.GET('/api/throws', { request: () => explodes() });
      // @ts-expect-error a result needs a "body", so a bare document does not compile
      r.GET('/api/bare/:id', { request: (ctx) => ({ data: ctx.find('user', ctx.params.id) }) });
      r.GET('/api/typed/:id', {
        // @ts-expect-error the pattern has no param "userId", so this does not compile
        // oxlint-disable-next-line typescript/no-unsafe-argument
        request: (ctx) => ({ body: { data: ctx.find('user', ctx.params.userId) } }),
      });
      // @ts-expect-error a handler typed for one pattern does not compile on another
      r.GET('/api/pet/:petId', typedForUser);
    });
    startProgram(
      this,
      createProgram({ name: 'wrong calls', store: () => createStore(), seed: () => seed, router: failing })
    );
    const manager = setupManager(this);

    const wrongParam = await failureOf(manager.request({ url: urlFor('api/wrong-param/1'), method: 'GET' }));
    const wrongType = await failureOf(manager.request({ url: urlFor('api/wrong-type/1'), method: 'GET' }));
    const noBody = await failureOf(manager.request({ url: urlFor('api/no-body'), method: 'POST' }));
    const thrown = await failureOf(manager.request({ url: urlFor('api/throws'), method: 'GET' }));
    const bare = await failureOf(manager.request({ url: urlFor('api/bare/1'), method: 'GET' }));

    if (!getIsRecording()) {
      assert.true(wrongParam!.message.includes('This test started program "wrong calls".'), 'replay has no fixture');
      return;
    }
    const prefix = (route: string) =>
      `Holodeck: the route handler for ${route} in program "wrong calls" threw while recording request #0. `;
    assert.equal(
      wrongParam?.message,
      prefix('GET /api/wrong-param/:id') +
        'Holodeck: the route GET /api/wrong-param/:id has no param "userId". Its params are: id.',
      'a wrong param name'
    );
    assert.equal(
      wrongType?.message,
      prefix('GET /api/wrong-type/:id') +
        'Holodeck: ctx.find() names the resource type "users", and the program store has no schema for it. ' +
        'The types are: user, pet.',
      'a wrong resource type'
    );
    assert.equal(
      noBody?.message,
      prefix('POST /api/no-body') +
        'Holodeck: ctx.bodyResource() needs a request body with one resource object in "data". ' +
        'The body of this POST request is empty. ' +
        'Send a body such as {"data":{"type":"user","attributes":{}}}, or read ctx.body for another shape.',
      'a missing body'
    );
    assert.equal(
      bare?.message,
      'Holodeck: the route handler for GET /api/bare/:id in program "wrong calls" must return an object with a "body", ' +
        'such as return { body: { data: resource } }. Use body: null for a response with no content. ' +
        'Holodeck then records status 204 for a POST, PUT, PATCH, or DELETE.',
      'a document without the "body" wrapper'
    );
    assert.equal(thrown?.message, prefix('GET /api/throws') + 'the handler has a defect', 'a handler that throws');
    assert.true(thrown!.stack!.includes('explodes'), 'the error keeps the stack of the handler');
  });

  // This branch adds the relay RFC, which defines the `id` and `patch` behaviors.
  test('an id behavior gives ctx.mintId its value, and a patch behavior wins over the route handler', async function (assert) {
    const program = createProgram({
      name: 'scripted create',
      store: () => createStore(),
      seed: () => seed,
      router,
      behaviors: (r) => {
        r.POST('/api/pet', [{ id: '70', patch: [{ type: 'pet', id: '70', attributes: { name: 'MUFFIN' } }] }]);
      },
    });
    startProgram(this, program);
    const manager = setupManager(this);
    const create = (name: string) =>
      manager.request<UserDocument>({
        url: urlFor('api/pet'),
        method: 'POST',
        body: JSON.stringify({ data: { type: 'pet', attributes: { name } } }),
      });

    const first = await create('Muffin');
    const second = await create('Biscuit');

    assert.equal(first.content.data.id, '70', 'the behavior gives the id');
    assert.equal(first.content.data.attributes?.name, 'MUFFIN', 'the patch holds what the real API answered');
    assert.equal(second.content.data.id, '71', 'the next request has no behavior, so the next id follows');
    assert.equal(second.content.data.attributes?.name, 'Biscuit');
  });

  test('a behavior with a wrong route, field, delay, or status fails when the program boots', async function (assert) {
    const cases: { id: string; behaviors: (r: BehaviorMap) => void; message: string }[] = [
      {
        id: 'route',
        behaviors: (r) => r.GET('/api/users/:id', { responseDelay: 5 }),
        message:
          'Holodeck: program "wrong route" sets a behavior for GET /api/users/:id, and the router defines no such route. ' +
          'A behavior uses the exact pattern of a route. The GET routes are: /api/user/:id, /api/pet/:id.',
      },
      {
        id: 'field',
        behaviors: (r) => r.GET('/api/user/:id', { delay: 5 } as never),
        message:
          'Holodeck: program "wrong field" sets the behavior "delay" for GET /api/user/:id, and no such behavior exists. ' +
          'The behaviors are: requestDelay, responseDelay, error, after, id, patch.',
      },
      {
        id: 'delay',
        behaviors: (r) => r.GET('/api/user/:id', { requestDelay: -1 }),
        message:
          'Holodeck: program "wrong delay" sets requestDelay to -1 for GET /api/user/:id. ' +
          'A delay is a number of milliseconds, 0 or more.',
      },
      {
        id: 'status',
        behaviors: (r) => r.GET('/api/user/:id', { error: { status: 302 } }),
        message:
          'Holodeck: program "wrong status" sets an error behavior with status 302 for GET /api/user/:id. ' +
          'An error status is 400 or higher. For another response, return it from the route handler.',
      },
    ];

    for (const { id, behaviors, message } of cases) {
      const context = {};
      setTestId(context, `holoprograms-wrong-behavior-${id}`);
      startProgram(
        context,
        createProgram({ name: `wrong ${id}`, store: () => createStore(), seed: () => seed, router, behaviors })
      );
      // updateProgram boots the program at the call while the suite records, and does nothing in replay
      const error = await failureOf(updateProgram(context, () => []));

      assert.equal(error?.message, getIsRecording() ? message : undefined, `a wrong ${id}`);
      assert.equal(endContext(context), null, `the context for a wrong ${id} ends clean`);
    }
  });

  test('a request that an override owns does not use an array entry of a behavior', async function (assert) {
    const conflict = { errors: [{ status: '409', title: 'Conflict' }] };
    const program = createProgram({
      name: 'flaky with an override',
      store: () => createStore(),
      seed: () => seed,
      router,
      behaviors: (r) => {
        r.PATCH('/api/user/:id', [{}, { error: { status: 409, body: conflict } }]);
      },
    });
    startProgram(this, program);
    const manager = setupManager(this);
    const body = JSON.stringify({ data: { type: 'user', id: '1', attributes: { firstName: 'Christopher' } } });
    const patch = () => manager.request<UserDocument>({ url: urlFor('api/user/1'), method: 'PATCH', body });

    await PATCH(this, 'api/user/1', () => ({ data: { type: 'user', id: '1', attributes: { firstName: 'MOCK' } } }), {
      body,
    });
    const overridden = await patch();
    const first = await patch();
    const second: (Error & { status?: number }) | null = await failureOf(patch());

    assert.equal(overridden.content.data.attributes?.firstName, 'MOCK', 'PATCH #0 reads the mock');
    assert.equal(first.content.data.attributes?.firstName, 'Christopher', 'PATCH #1 gets the first array entry');
    assert.equal(second?.status, 409, 'PATCH #2 gets the second array entry');
  });

  test('the first route that matches answers, and a route defined two times fails', async function (assert) {
    const ordered = new Router((r) => {
      r.GET('/api/user/me', { request: () => ({ body: { data: { type: 'user', id: 'me' } } }) });
      r.GET('/api/user/:id', typedForUser);
      // a pattern with no leading slash gets one
      r.GET('api/pet/:id', { request: (ctx) => ({ body: { data: ctx.find('pet', ctx.params.id) } }) });
    });
    startProgram(
      this,
      createProgram({ name: 'ordered', store: () => createStore(), seed: () => seed, router: ordered })
    );
    const manager = setupManager(this);

    const me = await getUser(manager, 'me');
    const chris = await getUser(manager, '1');
    const pet = await manager.request<UserDocument>({ url: urlFor('api/pet/1'), method: 'GET' });

    assert.equal(me.id, 'me', 'the route that the router defines first answers');
    assert.equal(chris.id, '1', 'the next route answers another URL');
    assert.equal(pet.content.data.id, '1', 'a pattern with no leading slash matches');

    const twice = {};
    setTestId(twice, 'holoprograms-route-twice');
    const duplicate = new Router((r) => {
      r.GET('/api/user/:id', typedForUser);
      r.GET('api/user/:id', typedForUser);
    });
    startProgram(
      twice,
      createProgram({ name: 'twice', store: () => createStore(), seed: () => seed, router: duplicate })
    );
    const error = await failureOf(updateProgram(twice, () => []));

    assert.equal(
      error?.message,
      getIsRecording() ? 'Holodeck: the router defines GET /api/user/:id twice. Remove one definition.' : undefined,
      'a route defined two times fails when the program boots'
    );
    assert.equal(endContext(twice), null, 'the context ends clean');
  });

  test('a handler reads the query without the test params, and a request body that is not a string fails', async function (assert) {
    const echo = new Router((r) => {
      r.GET('/api/echo', { request: (ctx) => ({ body: { meta: { query: [...ctx.query.keys()] } } }) });
      r.POST('/api/echo', { request: () => ({ body: { data: null } }) });
    });
    startProgram(this, createProgram({ name: 'echo', store: () => createStore(), seed: () => seed, router: echo }));
    const manager = setupManager(this);

    const read = await manager.request<{ meta: { query: string[] } }>({
      url: `${urlFor('api/echo')}?include=pets&page[size]=2`,
      method: 'GET',
    });
    // RequestManager accepts this body, and it is not a string
    const failure = await failureOf(
      manager.request({ url: urlFor('api/echo'), method: 'POST', body: new URLSearchParams({ name: 'Rey' }) })
    );

    assert.deepEqual(read.content.meta.query, ['include', 'page[size]'], 'the query has only the params of the test');
    assert.equal(
      read.response?.headers.get('content-type'),
      'application/vnd.api+json',
      'the response has the JSON:API content type'
    );
    if (getIsRecording()) {
      assert.equal(
        failure?.message,
        'Holodeck: program "echo" cannot record POST api/echo (request #0), because the request body is not a string. ' +
          'Replay matches a fixture on the request text. Pass the body as a string, such as body: JSON.stringify(data).',
        'recording rejects a body that is not a string'
      );
    } else {
      assert.true(failure!.message.includes('This test started program "echo".'), 'replay has no fixture');
    }
  });

  test('an error behavior answers in place of the route handler, one array entry for each request', async function (assert) {
    const conflict = { errors: [{ status: '409', title: 'Conflict' }] };
    const program = createProgram({
      name: 'flaky',
      store: () => createStore(),
      seed: () => seed,
      router,
      behaviors: (r) => {
        r.PATCH('/api/user/:id', [{}, { error: { status: 409, body: conflict } }]);
      },
    });
    startProgram(this, program);
    const manager = setupManager(this);
    const rename = (firstName: string) =>
      manager.request<UserDocument>({
        url: urlFor('api/user/1'),
        method: 'PATCH',
        body: JSON.stringify({ data: { type: 'user', id: '1', attributes: { firstName } } }),
      });

    const first = await rename('One');
    const second: (Error & { status?: number; content?: unknown }) | null = await failureOf(rename('Two'));
    const afterError = await getUser(manager, '1');
    const third = await rename('Three');

    assert.equal(first.content.data.attributes?.firstName, 'One', 'the first request reaches the handler');
    assert.equal(second?.status, 409, 'the second request gets the error status');
    assert.deepEqual(second?.content, conflict, 'the second request gets the error body');
    assert.equal(afterError.attributes?.firstName, 'One', 'the handler did not run for the second request');
    assert.equal(third.content.data.attributes?.firstName, 'Three', 'a request after the last entry has no behavior');
  });

  test('an error behavior with status 503 and a body records and replays', async function (assert) {
    const unavailable = { errors: [{ status: '503', title: 'Service Unavailable', detail: 'The API is down.' }] };
    const program = createProgram({
      name: 'down',
      store: () => createStore(),
      seed: () => seed,
      router,
      behaviors: (r) => {
        r.GET('/api/user/:id', { error: { status: 503, body: unavailable } });
      },
    });
    startProgram(this, program);

    const failure: (Error & { status?: number; content?: unknown }) | null = await failureOf(
      getUser(setupManager(this), '1')
    );

    assert.equal(failure?.status, 503, 'the request gets the error status');
    assert.deepEqual(failure?.content, unavailable, 'the request gets the error body');
  });

  test('a request before startProgram fails with a hint, while the suite records', async function (assert) {
    const error = await failureOf(setupManager(this).request({ url: urlFor('api/user/1'), method: 'GET' }));

    assert.true(error!.message.includes('No meta was found'), 'the request has no fixture');
    assert.equal(
      error!.message.includes(
        'This test did not start a program before this request. If a program answers the request, ' +
          'call startProgram(this, program) before the first request of the test.'
      ),
      getIsRecording(),
      'the hint is present only while the suite records'
    );
  });

  test('startProgram rejects each wrong call with a message that names the fix', async function (assert) {
    const manager = setupManager(this);

    assert.throws(
      () => startProgram({}, usersAndPets),
      /startProgram\(\) needs a test context that has a test id/,
      'a context without a test id'
    );
    assert.throws(
      () => startProgram(this, 'users and pets' as never),
      /needs the object that createProgram\(\) returned, not the name "users and pets"\. Import that object and pass it: startProgram\(this, program\)\./,
      'a name in place of the program object'
    );

    const late = {};
    setTestId(late, 'holoprograms-late-start');
    await GET(late, 'api/user/1', () => ({ data: { type: 'user', id: '1', attributes: { firstName: 'Chris' } } }));
    await getUser(setupManager(late), '1');
    assert.throws(
      () => startProgram(late, usersAndPets),
      /startProgram\(\) ran after this test issued a request/,
      'a start after the first request'
    );
    assert.equal(endContext(late), null, 'the late context ends clean');

    startProgram(this, usersAndPets);
    assert.throws(
      () => startProgram(this, usersAndPets),
      /this test already started program "users and pets"/,
      'a second start'
    );
    await getUser(manager, '1');
  });

  test('an after behavior that throws runs one time and fails the request', async function (assert) {
    let calls = 0;
    const program = createProgram({
      name: 'after throws',
      store: () => createStore(),
      seed: () => seed,
      router,
      behaviors: (r) => {
        r.GET('/api/user/:id', {
          after() {
            calls++;
            throw new Error('after failed');
          },
        });
      },
    });
    startProgram(this, program);

    const error = await failureOf(getUser(setupManager(this), '1'));

    if (getIsRecording()) {
      assert.equal(calls, 1, 'the behavior runs one time');
      assert.equal(
        error?.message,
        'Holodeck: the "after" behavior for GET /api/user/:id in program "after throws" threw after request #0. after failed',
        'the request fails with the error of the behavior'
      );
    } else {
      assert.equal(calls, 0, 'replay does not run the behavior');
      assert.equal(error, null, 'replay serves the fixture');
    }
  });

  test('requests with delays end in the same order in record mode and in replay mode', async function (assert) {
    const program = createProgram({
      name: 'two delays',
      store: () => createStore(),
      seed: () => seed,
      router,
      behaviors: (r) => {
        r.GET('/api/user/:id', { requestDelay: 100 });
        r.GET('/api/pet/:id', { responseDelay: 400 });
      },
    });
    startProgram(this, program);
    const manager = setupManager(this);
    const order: string[] = [];
    const start = performance.now();
    let userTime = 0;

    await Promise.all([
      getUser(manager, '1').then(() => {
        order.push('user');
        userTime = performance.now() - start;
      }),
      manager.request({ url: urlFor('api/pet/1'), method: 'GET' }).then(() => order.push('pet')),
    ]);

    assert.deepEqual(order, ['user', 'pet'], 'the request with the shorter delay ends first');
    assert.true(userTime >= 95, `the request waits for its delay (${Math.round(userTime)} ms)`);
    assert.true(userTime < 300, `the request does not wait for its delay two times (${Math.round(userTime)} ms)`);
  });

  test('mintId gives a new id after an id with more digits than a number holds', async function (assert) {
    const program = createProgram({
      name: 'long ids',
      store: () => createStore(),
      seed: () => [{ type: 'pet', id: '1234567890123456789', attributes: { name: 'Rey' } }],
      router,
    });
    startProgram(this, program);
    const manager = setupManager(this);
    const create = (name: string) =>
      manager.request<UserDocument>({
        url: urlFor('api/pet'),
        method: 'POST',
        body: JSON.stringify({ data: { type: 'pet', attributes: { name } } }),
      });

    const first = await create('Pixel');
    const second = await create('Muffin');

    assert.equal(first.content.data.id, '1234567890123456790', 'the first new id');
    assert.equal(second.content.data.id, '1234567890123456791', 'the second new id');
  });

  test('a read gives the links and the meta of a resource, and a write keeps them', async function (assert) {
    const program = createProgram({
      name: 'resource links',
      store: () => createStore(),
      seed: () => [
        {
          type: 'user',
          id: '1',
          attributes: { firstName: 'Chris', lastName: 'Thoburn' },
          links: { self: '/api/user/1' },
          meta: { revision: 7 },
        },
      ],
      router,
    });
    startProgram(this, program);
    const manager = setupManager(this);

    const read = await getUser(manager, '1');
    await patchUser(manager, '1', { attributes: { firstName: 'Christopher' } });
    await updateProgram(this, () => [
      { type: 'user', id: '1', attributes: { lastName: undefined }, meta: { revision: 8 } },
    ]);
    const later = await getUser(manager, '1');

    assert.deepEqual(read.links, { self: '/api/user/1' }, 'the links of the seed');
    assert.deepEqual(read.meta, { revision: 7 }, 'the meta of the seed');
    assert.deepEqual(later.links, { self: '/api/user/1' }, 'a write that names no links keeps them');
    assert.deepEqual(later.meta, { revision: 8 }, 'a write that names meta replaces it');
    assert.deepEqual(
      later.attributes,
      { firstName: 'Christopher', lastName: 'Thoburn' },
      'an attribute with the value undefined keeps its stored value'
    );
  });

  test('a write with a name that the schema does not have fails while recording', async function (assert) {
    startProgram(this, usersAndPets);

    const attribute = await failureOf(
      updateProgram(this, () => [{ type: 'user', id: '1', attributes: { firstname: 'Chris' } }])
    );
    const relationship = await failureOf(
      updateProgram(this, () => [{ type: 'user', id: '1', relationships: { pet: { data: null } } }])
    );

    if (getIsRecording()) {
      assert.equal(
        attribute?.message,
        'Holodeck: a program resource of the type "user" has the attribute "firstname", and the schema has no such attribute. ' +
          'The attributes are: firstName, lastName.',
        'a wrong attribute name'
      );
      assert.equal(
        relationship?.message,
        'Holodeck: a program resource of the type "user" has the relationship "pet", and the schema has no such relationship. ' +
          'The relationships are: pets.',
        'a wrong relationship name'
      );
    } else {
      assert.deepEqual([attribute, relationship], [null, null], 'replay does not run the callback');
    }
  });

  test('a content-type header in lower case stays the one content type of the response', async function (assert) {
    const plain = new Router((r) => {
      r.GET('/api/plain', {
        request: () => ({ headers: { 'content-type': 'application/json' }, body: { data: null } }),
      });
    });
    startProgram(this, createProgram({ name: 'plain', store: () => createStore(), seed: () => [], router: plain }));

    const { response } = await setupManager(this).request({ url: urlFor('api/plain'), method: 'GET' });

    assert.equal(response?.headers.get('content-type'), 'application/json', 'the header of the handler result');
  });

  test('a param keeps the text of a percent escape that is not valid, and a pattern can end a name with a dot or a dash', async function (assert) {
    const files = new Router((r) => {
      r.GET('/api/file/:name.json', { request: (ctx) => ({ body: { meta: { name: ctx.params.name } } }) });
      r.GET('/api/range/:from-:to', {
        request: (ctx) => ({ body: { meta: { from: ctx.params.from, to: ctx.params.to } } }),
      });
      r.GET('/api/raw/:id', { request: (ctx) => ({ body: { meta: { id: ctx.params.id } } }) });
    });
    startProgram(this, createProgram({ name: 'files', store: () => createStore(), seed: () => [], router: files }));
    const manager = setupManager(this);
    const meta = async (path: string) =>
      (await manager.request<{ meta: Record<string, string> }>({ url: urlFor(path), method: 'GET' })).content.meta;

    assert.deepEqual(await meta('api/file/report.json'), { name: 'report' }, 'a name ends at a dot');
    assert.deepEqual(await meta('api/range/10-20'), { from: '10', to: '20' }, 'a name ends at a dash');
    assert.deepEqual(await meta('api/raw/50%'), { id: '50%' }, 'a percent sign with no escape');
  });

  test('a behavior entry that is not an object, and a status out of range, each fail with a message', async function (assert) {
    const hole = createProgram({
      name: 'hole',
      store: () => createStore(),
      seed: () => seed,
      router,
      behaviors: (r) => {
        r.GET('/api/user/:id', [undefined as never, { error: { status: 500 } }]);
      },
    });
    const teapot = new Router((r) => {
      r.GET('/api/user/:id', { request: () => ({ status: 99, body: null }) });
    });
    const context = {};
    setTestId(context, 'holoprograms-wrong-status');
    startProgram(
      context,
      createProgram({ name: 'status', store: () => createStore(), seed: () => [], router: teapot })
    );
    startProgram(this, hole);

    const entry = await failureOf(getUser(setupManager(this), '1'));
    const status = await failureOf(getUser(setupManager(context), '1'));
    setTestId(context, null);

    if (getIsRecording()) {
      assert.equal(
        entry?.message,
        'Holodeck: program "hole" sets a behavior for GET /api/user/:id, and entry 0 is undefined. ' +
          'A behavior is an object. Use {} for a request with no behavior.',
        'an entry that is not an object'
      );
      assert.equal(
        status?.message,
        'Holodeck: the route handler for GET /api/user/:id in program "status" returned the status 99. ' +
          'A status is an integer from 200 to 599.',
        'a status out of range'
      );
    } else {
      assert.true(entry!.message.includes('This test started program "hole".'), 'replay has no fixture for the first');
      assert.true(status!.message.includes('This test started program "status".'), 'or for the second');
    }
  });

  test('a request that misses the fixture of its override gets no hint to start a program', async function (assert) {
    startProgram(this, usersAndPets);
    const sent = JSON.stringify({ data: { type: 'user', id: '1', attributes: { firstName: 'Sent' } } });
    const mocked = JSON.stringify({ data: { type: 'user', id: '1', attributes: { firstName: 'Mocked' } } });
    await PATCH(this, 'api/user/1', () => ({ data: { type: 'user', id: '1' } }), { body: mocked });

    const error = await failureOf(
      setupManager(this).request({ url: urlFor('api/user/1'), method: 'PATCH', body: sent })
    );

    assert.true(Boolean(error), 'the request has no fixture for its body');
    assert.false(error!.message.includes('did not start a program'), 'the test did start a program');
  });

  test('serializeCache keeps a created record that has no field', async function (assert) {
    const store = createStore();
    const empty = store.createRecord('pet', {});
    store.createRecord('user', { id: '1', firstName: 'Chris', pets: [empty] });

    const made = await serializeCache(store);

    assert.deepEqual(
      made.map((resource) => `${resource.type}:${resource.id}`),
      ['user:1', 'pet:pet-1'],
      'the record is in the seed'
    );
    assert.deepEqual(
      made[0].relationships?.pets?.data,
      [{ type: 'pet', id: 'pet-1' }],
      'with its id in the relationship'
    );
  });

  test('one write to two resources keeps a relationship write and an attribute write', async function (assert) {
    startProgram(this, usersAndPets);
    const manager = setupManager(this);
    const pet = async (id: string) =>
      (await manager.request<UserDocument>({ url: urlFor(`api/pet/${id}`), method: 'GET' })).content.data;

    // Pet 2 has the owner user 2. The write takes each pet from user 2, and renames pet 2.
    await updateProgram(this, () => [
      { type: 'user', id: '2', relationships: { pets: { data: [] } } },
      { type: 'pet', id: '2', attributes: { name: 'Pixel II' } },
    ]);
    const tom = await getUser(manager, '2');
    const free = await pet('2');

    // The write gives pet 2 to user 1, and renames it again.
    await updateProgram(this, () => [
      { type: 'pet', id: '2', attributes: { name: 'Pixel III' } },
      {
        type: 'user',
        id: '1',
        relationships: {
          pets: {
            data: [
              { type: 'pet', id: '1' },
              { type: 'pet', id: '2' },
            ],
          },
        },
      },
    ]);
    const chris = await getUser(manager, '1');
    const moved = await pet('2');

    assert.deepEqual(tom.relationships?.pets?.data, [], 'the relationship write lands');
    assert.equal(free.relationships?.owner?.data, null, 'on the other side too');
    assert.equal(free.attributes?.name, 'Pixel II', 'and the attribute write lands');
    assert.deepEqual(
      chris.relationships?.pets?.data,
      [
        { type: 'pet', id: '1' },
        { type: 'pet', id: '2' },
      ],
      'a second write gives the pet to another user'
    );
    assert.deepEqual(moved.relationships?.owner?.data, { type: 'user', id: '1' }, 'on the other side too');
    assert.equal(moved.attributes?.name, 'Pixel III', 'with its new attribute');
  });

  test('the report of an unused mock counts the mocks, and not the requests that the program served', async function (assert) {
    const context = {};
    setTestId(context, 'holoprograms-unused-after-served');
    startProgram(context, usersAndPets);
    const manager = setupManager(context);

    await getUser(manager, '1');
    await getUser(manager, '1');
    await GET(context, 'api/user/1', () => ({
      data: { type: 'user', id: '1', attributes: { firstName: 'OVERRIDE' } },
    }));

    assert.equal(
      endContext(context)?.message,
      'Holodeck: this test declared mocks it never requested.\n\n\tGET api/user/1 (mocked 1, requested 0)\n\n' +
        'A mock that is never requested proves nothing. Remove it, or make the request it describes.',
      'one mock, and no request for it'
    );
  });

  test('a message names the member that the handler called, and no helper that holodeck does not have', async function (assert) {
    const wrong = new Router((r) => {
      r.GET('/api/mint', { request: (ctx) => ({ body: { meta: { id: ctx.mintId('users') } } }) });
      r.GET('/api/push', {
        request(ctx) {
          ctx.push({ type: 'user', id: '' });
          return { body: null };
        },
      });
    });
    startProgram(this, createProgram({ name: 'names', store: () => createStore(), seed: () => seed, router: wrong }));
    const manager = setupManager(this);

    const mint = await failureOf(manager.request({ url: urlFor('api/mint'), method: 'GET' }));
    const push = await failureOf(manager.request({ url: urlFor('api/push'), method: 'GET' }));
    const query = await failureOf(manager.request({ url: urlFor('api/users'), method: 'QUERY', body: '{}' }));
    const member = await failureOf(
      updateProgram(this, () => [
        { type: 'user', id: '1', relationships: { pets: { data: [{ type: 'user', id: '2' }] } } },
      ])
    );

    if (getIsRecording()) {
      assert.true(
        mint!.message.includes('ctx.mintId() names the resource type "users"'),
        `mintId with a wrong type: ${mint!.message}`
      );
      assert.true(
        push!.message.includes('a program resource needs a string "type" and a string "id" that is not empty'),
        `push with an empty id: ${push!.message}`
      );
      assert.true(
        query!.message.includes(
          "Add the route to the program's Router. Holodeck has no mock helper for QUERY, so an override is not possible."
        ),
        `a QUERY request with no route: ${query!.message}`
      );
      assert.true(
        member!.message.startsWith('Holodeck: updateProgram() did not write the resources.'),
        `a relationship member of a wrong type: ${member!.message}`
      );
    } else {
      assert.true(mint!.message.includes('This test started program "names".'), 'replay has no fixture');
      assert.equal(member, null, 'replay does not run the callback');
    }
  });

  test('serializeCache leaves out a reference to a deleted record', async function (assert) {
    const store = createStore();
    const rey = store.createRecord('pet', { id: '1', name: 'Rey' });
    const pixel = store.createRecord('pet', { id: '2', name: 'Pixel' });
    store.createRecord('user', { id: '1', firstName: 'Chris', pets: [rey, pixel] });
    store.deleteRecord(pixel);

    const made = await serializeCache(store);

    assert.deepEqual(
      made.map((resource) => `${resource.type}:${resource.id}`),
      ['user:1', 'pet:1'],
      'the deleted record is not in the seed'
    );
    assert.deepEqual(made[0].relationships?.pets?.data, [{ type: 'pet', id: '1' }], 'and no relationship names it');
  });

  test('a program that sets two behaviors for one route fails while recording', async function (assert) {
    const twice = createProgram({
      name: 'twice',
      store: () => createStore(),
      seed: () => seed,
      router,
      behaviors: (r) => {
        r.GET('/api/user/:id', { responseDelay: 1 });
        r.GET('api/user/:id', [{}]);
      },
    });
    startProgram(this, twice);
    const failure = await failureOf(getUser(setupManager(this), '1'));

    if (getIsRecording()) {
      assert.true(
        failure!.message.includes(
          'Holodeck: program "twice" sets a behavior for GET /api/user/:id two times. ' +
            'Set one behavior for a route. Use an array to give each request its own behavior.'
        ),
        `the message names the route: ${failure!.message}`
      );
    } else {
      assert.true(failure!.message.includes('This test started program "twice".'), 'replay has no fixture');
    }
  });
});
