import type { Store } from '@warp-drive/core';
import { Fetch, RequestManager } from '@warp-drive/core';
import type { Handler } from '@warp-drive/core/request';
import type { RequestContext } from '@warp-drive/core/types/request';
import { module, test } from '@warp-drive/diagnostic';
import { getIsRecording, MockServerHandler, setTestId } from '@warp-drive/holodeck';
import { GET } from '@warp-drive/holodeck/mock';
import type { BehaviorMap, ProgramContext, ProgramMethod, RouteMap, SeedResource } from '@warp-drive/holodeck/program';
import { createProgram, Router, serializeCache, startProgram, updateProgram } from '@warp-drive/holodeck/program';
import { buildBaseURL } from '@warp-drive/utilities';

import { router } from '../../programs/router';
import seed from '../../programs/seeds/users-and-pets';
import { createStore } from '../../programs/store';
import { usersAndPets } from '../../programs/users-and-pets';

/**
 * These tests prove the rules of the HoloPrograms RFC that `program-test.ts` does not prove.
 * `tests/json-api/dx-evidence/claims.md` maps each rule to its test.
 */

interface UserDocument {
  data: SeedResource;
}

interface RawResult {
  status: number;
  text: string;
  contentType: string | null;
}

type Failure = (Error & { status?: number; content?: unknown }) | null;

function setupManager(context: object): RequestManager {
  return new RequestManager().use([new MockServerHandler(context), Fetch]);
}

/**
 * A handler that gives the status, the body text, and the content type of the response. The `Fetch` handler of core
 * cannot read a response with status 205 or 304, and gives no body for a HEAD request.
 */
const RawFetch: Handler = {
  async request<T>(context: RequestContext): Promise<T> {
    const { url, method, body, headers, mode, credentials, cache, referrerPolicy } = context.request;
    const response = await fetch(url!, {
      method,
      body,
      headers,
      mode,
      credentials,
      cache,
      referrerPolicy,
    });
    const result: RawResult = {
      status: response.status,
      text: await response.text(),
      contentType: response.headers.get('content-type'),
    };
    return result as T;
  },
};

function setupRawManager(context: object): RequestManager {
  return new RequestManager().use([new MockServerHandler(context), RawFetch]);
}

async function rawRequest(manager: RequestManager, path: string, method: string, body?: string): Promise<RawResult> {
  const { content } = await manager.request<RawResult>({ url: urlFor(path), method: method as 'GET', ...bodyOf(body) });
  return content;
}

/** A request with no body has no `body` key, because the RequestManager rejects the value `undefined`. */
function bodyOf(body: string | undefined): { body?: string } {
  return body === undefined ? {} : { body };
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

async function metaOf<T>(manager: RequestManager, path: string, method = 'GET', body?: string): Promise<T> {
  const { content } = await manager.request<{ meta: T }>({
    url: urlFor(path),
    method: method as 'GET',
    ...bodyOf(body),
  });
  return content.meta;
}

/**
 * Ends a context that a test created for itself, and returns the error that the unused-mock check reports, if any.
 */
function endContext(context: object): Error | null {
  try {
    setTestId(context, null);
    return null;
  } catch (e) {
    return e as Error;
  }
}

function contextFor(testId: string): object {
  const context = {};
  setTestId(context, testId);
  return context;
}

async function failureOf(promise: Promise<unknown>): Promise<Failure> {
  try {
    await promise;
    return null;
  } catch (e) {
    return e as Failure;
  }
}

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/**
 * The type check proves that each data member of the program context is readonly. This function does not run.
 */
export function assignEachMember(ctx: ProgramContext<'/api/user/:id'>, store: Store): void {
  // @ts-expect-error ctx.params is readonly
  ctx.params = { id: '2' };
  // @ts-expect-error a param is readonly
  ctx.params.id = '2';
  // @ts-expect-error ctx.query is readonly
  ctx.query = new URLSearchParams();
  // @ts-expect-error ctx.body is readonly
  ctx.body = null;
  // @ts-expect-error ctx.route is readonly
  ctx.route = '/api/user/:id';
  // @ts-expect-error ctx.routeRequestNumber is readonly
  ctx.routeRequestNumber = 0;
  // @ts-expect-error ctx.store is readonly
  ctx.store = store;
}

/**
 * The type check proves that each reserved member of a route handler has the type `never`. This function does not run.
 */
export function declareReservedMembers(r: RouteMap): void {
  // @ts-expect-error protocols has the type never
  r.GET('/api/protocols', { request: () => ({ body: null }), protocols: {} });
  // @ts-expect-error requestProtocol has the type never
  r.GET('/api/request-protocol', { request: () => ({ body: null }), requestProtocol: {} });
  // @ts-expect-error responseProtocol has the type never
  r.GET('/api/response-protocol', { request: () => ({ body: null }), responseProtocol: {} });
}

/**
 * The fixtures that the tests in this file write for the contexts with the test ids `holoprograms-rules-fixture-*`.
 * Vite reads them when it builds the tests. So in replay mode they are the fixtures of the last record run, and a test
 * reads them only in replay mode.
 */
const FIXTURES = import.meta.glob<string>('../../../.mock-cache/holoprograms-rules-fixture-*/*/*.meta.json', {
  query: '?raw',
  import: 'default',
  eager: true,
  exhaustive: true,
});

function fixtureFor(testId: string, directory: string): { raw: string; meta: Record<string, unknown> } | null {
  const marker = `/.mock-cache/${testId}/${directory}/`;
  const found = Object.entries(FIXTURES).find(([path]) => path.includes(marker));
  return found ? { raw: found[1], meta: JSON.parse(found[1]) as Record<string, unknown> } : null;
}

module('Integration | holodeck | program rules', function () {
  test('a router runs its define callback at the first boot of a program with that router, and not again', async function (assert) {
    let defines = 0;
    const shared = new Router((r) => {
      defines++;
      r.GET('/api/user/:id', { request: (ctx) => ({ body: { data: ctx.find('user', ctx.params.id) } }) });
    });
    const first = createProgram({ name: 'first', store: () => createStore(), seed: () => seed, router: shared });
    const second = createProgram({ name: 'second', store: () => createStore(), seed: () => seed, router: shared });
    const other = contextFor('holoprograms-rules-shared-router');

    assert.equal(defines, 0, 'new Router() and createProgram() do not run the define callback');

    startProgram(this, first);
    startProgram(other, second);
    await getUser(setupManager(this), '1');
    await getUser(setupManager(other), '1');

    assert.equal(defines, getIsRecording() ? 1 : 0, 'two boots run the define callback one time, while recording');
    assert.equal(endContext(other), null, 'the other context ends clean');
  });

  test('a lazy route handler loads only when a request matches its route, and one time', async function (assert) {
    const loads = { user: 0, pet: 0 };
    const lazy = new Router((r) => {
      r.GET('/api/user/:id', () => {
        loads.user++;
        return { request: (ctx) => ({ body: { data: ctx.find('user', ctx.params.id) } }) };
      });
      r.GET('/api/pet/:id', () => {
        loads.pet++;
        return { request: (ctx) => ({ body: { data: ctx.find('pet', ctx.params.id) } }) };
      });
    });
    startProgram(this, createProgram({ name: 'lazy', store: () => createStore(), seed: () => seed, router: lazy }));
    const manager = setupManager(this);

    await getUser(manager, '1');
    await getUser(manager, '2');

    assert.deepEqual(
      loads,
      getIsRecording() ? { user: 1, pet: 0 } : { user: 0, pet: 0 },
      'the matched route loads one time, and the other route does not load'
    );
  });

  test('boot calls store, awaits seed, defines the routes, and runs behaviors, one time for concurrent first requests', async function (assert) {
    const order: string[] = [];
    const ordered = new Router((r) => {
      order.push('define');
      r.GET('/api/user/:id', { request: (ctx) => ({ body: { data: ctx.find('user', ctx.params.id) } }) });
    });
    const program = createProgram({
      name: 'boot steps',
      store: () => {
        order.push('store');
        return createStore();
      },
      seed: async () => {
        await Promise.resolve();
        order.push('seed');
        return seed;
      },
      router: ordered,
      behaviors: (r) => {
        order.push('behaviors');
        r.GET('/api/user/:id', {});
      },
    });
    startProgram(this, program);
    const manager = setupManager(this);

    const users = await Promise.all([getUser(manager, '1'), getUser(manager, '2')]);

    assert.deepEqual(
      users.map((user) => user.attributes?.firstName),
      ['Chris', 'Tom'],
      'both first requests have their answers'
    );
    assert.deepEqual(
      order,
      getIsRecording() ? ['store', 'seed', 'define', 'behaviors'] : [],
      'one boot runs each step one time, in order'
    );
  });

  test('a seed resource with no id fails when the program boots, before the router defines its routes', async function (assert) {
    let defines = 0;
    const guarded = new Router((r) => {
      defines++;
      r.GET('/api/user/:id', { request: (ctx) => ({ body: { data: ctx.find('user', ctx.params.id) } }) });
    });
    const program = createProgram({
      name: 'no id',
      store: () => createStore(),
      seed: () => [{ type: 'user', attributes: { firstName: 'Chris' } } as never],
      router: guarded,
    });
    startProgram(this, program);

    const error = await failureOf(updateProgram(this, () => []));

    assert.equal(
      error?.message,
      getIsRecording()
        ? 'Holodeck: the seed of program "no id" did not load. Holodeck: a program resource needs a string "type" ' +
            'and a string "id" that is not empty. Received {"type":"user","attributes":{"firstName":"Chris"}}. ' +
            "Use the shape { type: 'user', id: '1', attributes: { ... } }."
        : undefined,
      'the boot fails with a message that shows the shape'
    );
    assert.equal(defines, 0, 'the router does not define its routes');
  });

  test('a program exposes only its name, and the name of a program with no name is null', function (assert) {
    // @ts-expect-error a test cannot reach the seed through a program
    const seedOf: unknown = usersAndPets.seed;
    // @ts-expect-error a test cannot reach the router through a program
    const routerOf: unknown = usersAndPets.router;
    const unnamed = createProgram({ store: () => createStore(), seed: () => seed, router });

    assert.deepEqual(Object.keys(usersAndPets), ['name'], 'the program has one member');
    assert.deepEqual([seedOf, routerOf], [undefined, undefined], 'the seed and the router are not on the program');
    assert.equal(unnamed.name, null, 'a program with no name has the name null');
  });

  test('two programs can have the same name, and each one answers the requests of its own test', async function (assert) {
    const chris = createProgram({ name: 'same name', store: () => createStore(), seed: () => seed, router });
    const other = createProgram({
      name: 'same name',
      store: () => createStore(),
      seed: () => [{ type: 'user', id: '1', attributes: { firstName: 'Other', lastName: 'Name' } }],
      router,
    });
    const context = contextFor('holoprograms-rules-same-name');
    startProgram(this, chris);
    startProgram(context, other);

    const first = await getUser(setupManager(this), '1');
    const second = await getUser(setupManager(context), '1');

    assert.equal(first.attributes?.firstName, 'Chris', 'the first program answers from its seed');
    assert.equal(second.attributes?.firstName, 'Other', 'the second program answers from its seed');
    assert.equal(endContext(context), null, 'the other context ends clean');
  });

  test('updateProgram takes a document with data and included, as store.push takes it', async function (assert) {
    startProgram(this, usersAndPets);
    const manager = setupManager(this);

    await updateProgram(this, () => ({
      data: {
        type: 'pet',
        id: '3',
        attributes: { name: 'Muffin' },
        relationships: { owner: { data: { type: 'user', id: '2' } } },
      },
      included: [{ type: 'user', id: '2', attributes: { firstName: 'Thomas' } }],
    }));
    await updateProgram(this, () => ({ data: null }));
    const tom = await getUser(manager, '2');

    assert.equal(tom.attributes?.firstName, 'Thomas', 'the included resource is written');
    assert.deepEqual(
      tom.relationships?.pets?.data,
      [
        { type: 'pet', id: '2' },
        { type: 'pet', id: '3' },
      ],
      'the primary resource is written'
    );
  });

  test('updateProgram takes no request number', async function (assert) {
    startProgram(this, usersAndPets);
    const manager = setupManager(this);

    const first = await getUser(manager, '1');
    await updateProgram(this, () => [{ type: 'user', id: '1', attributes: { firstName: 'Updated' } }]);
    // The mock count is 1 after GET #0, so this mock owns GET #1.
    await GET(this, 'api/user/1', () => ({ data: { type: 'user', id: '1', attributes: { firstName: 'OVERRIDE' } } }));
    const second = await getUser(manager, '1');
    const third = await getUser(manager, '1');

    assert.equal(first.attributes?.firstName, 'Chris', 'GET #0 reads the program');
    assert.equal(second.attributes?.firstName, 'OVERRIDE', 'the next request is GET #1, which the mock owns');
    assert.equal(third.attributes?.firstName, 'Updated', 'GET #2 reads the program, with the update');
  });

  test('updateProgram runs after each request that the test issued before it', async function (assert) {
    startProgram(this, usersAndPets);
    const manager = setupManager(this);

    const patched = patchUser(manager, '1', { attributes: { firstName: 'Patched' } });
    await updateProgram(this, () => [{ type: 'user', id: '1', attributes: { firstName: 'Updated' } }]);
    await patched;
    const user = await getUser(manager, '1');

    assert.equal(user.attributes?.firstName, 'Updated', 'the update writes after the PATCH that the test issued first');
  });

  test('setTestId with null ends the test, and the program store goes away', async function (assert) {
    const context = contextFor('holoprograms-rules-end-1');
    startProgram(context, usersAndPets);
    await patchUser(setupManager(context), '1', { attributes: { firstName: 'Gone' } });

    assert.equal(endContext(context), null, 'the first test id ends clean');

    setTestId(context, 'holoprograms-rules-end-2');
    startProgram(context, usersAndPets);
    const user = await getUser(setupManager(context), '1');

    assert.equal(user.attributes?.firstName, 'Chris', 'the next test id starts from the seed');
    assert.equal(endContext(context), null, 'the second test id ends clean');
  });

  test('a route pattern is a URLPattern pathname pattern that matches the whole pathname', async function (assert) {
    const patterns = new Router((r) => {
      r.GET('/api/number/:id(\\d+)', { request: (ctx) => ({ body: { meta: { id: ctx.params.id } } }) });
      r.GET('/api/files/*', { request: (ctx) => ({ body: { meta: { rest: ctx.params['0'] } } }) });
      r.GET('/api/user', { request: () => ({ body: { meta: { list: true } } }) });
    });
    startProgram(
      this,
      createProgram({ name: 'patterns', store: () => createStore(), seed: () => [], router: patterns })
    );
    const manager = setupManager(this);

    const number = await metaOf<{ id: string }>(manager, 'api/number/42');
    const rest = await metaOf<{ rest: string }>(manager, 'api/files/a/b.json');
    const word = await failureOf(manager.request({ url: urlFor('api/number/abc'), method: 'GET' }));
    const longer = await failureOf(manager.request({ url: urlFor('api/user/1'), method: 'GET' }));

    assert.deepEqual(number, { id: '42' }, 'a group with a regular expression matches');
    assert.deepEqual(rest, { rest: 'a/b.json' }, 'a wildcard matches the rest of the path');
    if (getIsRecording()) {
      assert.true(
        word!.message.startsWith('Holodeck: program "patterns" has no route for GET api/number/abc (request #0).'),
        'a segment that the regular expression rejects has no route'
      );
      assert.true(
        longer!.message.startsWith('Holodeck: program "patterns" has no route for GET api/user/1 (request #0).'),
        'a pattern does not match a longer pathname'
      );
    } else {
      assert.deepEqual([Boolean(word), Boolean(longer)], [true, true], 'replay has no fixture for either request');
    }
  });

  test('a behavior pattern with no leading slash gets one', async function (assert) {
    const conflict = { errors: [{ status: '409', title: 'Conflict' }] };
    const program = createProgram({
      name: 'relative behavior',
      store: () => createStore(),
      seed: () => seed,
      router,
      behaviors: (r) => {
        r.GET('api/user/:id', { error: { status: 409, body: conflict } });
      },
    });
    startProgram(this, program);

    const failure = await failureOf(getUser(setupManager(this), '1'));

    assert.equal(failure?.status, 409, 'the behavior applies to the route /api/user/:id');
  });

  test('a handler that returns a Response, or a body that is not JSON, fails while recording', async function (assert) {
    const shapes = new Router((r) => {
      // @ts-expect-error a handler result is not a Response
      r.GET('/api/response', { request: () => new Response('{}') });
      // @ts-expect-error a body is a JSON object or null, and not a string
      r.GET('/api/text', { request: () => ({ body: 'plain text' }) });
    });
    startProgram(this, createProgram({ name: 'shapes', store: () => createStore(), seed: () => [], router: shapes }));
    const manager = setupManager(this);

    const response = await failureOf(manager.request({ url: urlFor('api/response'), method: 'GET' }));
    const text = await failureOf(manager.request({ url: urlFor('api/text'), method: 'GET' }));

    if (getIsRecording()) {
      const message = (route: string) =>
        `Holodeck: the route handler for GET ${route} in program "shapes" must return an object with a "body", ` +
        'such as return { body: { data: resource } }. Use body: null for a response with no content. ' +
        'Holodeck then records status 204 for a POST, PUT, PATCH, or DELETE.';
      assert.equal(response?.message, message('/api/response'), 'a Response fails');
      assert.equal(text?.message, message('/api/text'), 'a string body fails');
    } else {
      assert.true(response!.message.includes('This test started program "shapes".'), 'replay has no fixture');
      assert.true(text!.message.includes('This test started program "shapes".'), 'replay has no fixture');
    }
  });

  test('each data member of the program context is readonly', async function (assert) {
    const frozen = new Router((r) => {
      r.GET('/api/readonly/:id', {
        request(ctx) {
          let threw = false;
          try {
            // @ts-expect-error a param is readonly
            ctx.params.id = '2';
          } catch {
            threw = true;
          }
          return { body: { meta: { threw, id: ctx.params.id } } };
        },
      });
    });
    startProgram(this, createProgram({ name: 'readonly', store: () => createStore(), seed: () => [], router: frozen }));

    const meta = await metaOf<{ threw: boolean; id: string }>(setupManager(this), 'api/readonly/1');

    assert.deepEqual(meta, { threw: true, id: '1' }, 'a write to a param throws, and the param keeps its value');
    assert.equal(typeof assignEachMember, 'function', 'the type check rejects a write to each data member');
  });

  test('ctx.body is the parsed request text or null, and ctx.bodyResource throws if data is an array', async function (assert) {
    const echo = new Router((r) => {
      r.POST('/api/echo', { request: (ctx) => ({ body: { meta: { body: ctx.body } } }) });
      r.POST('/api/one', { request: (ctx) => ({ body: { data: ctx.bodyResource() } }) });
    });
    startProgram(this, createProgram({ name: 'echo body', store: () => createStore(), seed: () => [], router: echo }));
    const manager = setupManager(this);

    const parsed = await metaOf<{ body: unknown }>(manager, 'api/echo', 'POST', '{"name":"Rey"}');
    const empty = await metaOf<{ body: unknown }>(manager, 'api/echo', 'POST');
    const notJson = await metaOf<{ body: unknown }>(manager, 'api/echo', 'POST', 'not json');
    const array = await failureOf(
      manager.request({ url: urlFor('api/one'), method: 'POST', body: '{"data":[{"type":"user"}]}' })
    );

    assert.deepEqual(parsed, { body: { name: 'Rey' } }, 'JSON text is parsed');
    assert.deepEqual(empty, { body: null }, 'no body gives null');
    assert.deepEqual(notJson, { body: null }, 'text that is not JSON gives null');
    if (getIsRecording()) {
      assert.equal(
        array?.message,
        'Holodeck: the route handler for POST /api/one in program "echo body" threw while recording request #0. ' +
          'Holodeck: ctx.bodyResource() needs a request body with one resource object in "data". ' +
          'The body of this POST request is {"data":[{"type":"user"}]}. ' +
          'Send a body such as {"data":{"type":"user","attributes":{}}}, or read ctx.body for another shape.',
        'an array in data throws'
      );
    } else {
      assert.true(array!.message.includes('This test started program "echo body".'), 'replay has no fixture');
    }
  });

  test('ctx.findAll gives each resource of a type, and ctx.findRelated gives an empty array for an empty relationship', async function (assert) {
    const reads = new Router((r) => {
      r.GET('/api/users', { request: (ctx) => ({ body: { data: ctx.findAll('user') } }) });
      r.GET('/api/user/:id/pets', {
        request: (ctx) => ({ body: { data: ctx.findRelated('user', ctx.params.id, 'pets') } }),
      });
    });
    const program = createProgram({
      name: 'reads',
      store: () => createStore(),
      seed: () => [
        ...seed,
        { type: 'user', id: '3', attributes: { firstName: 'Empty' }, relationships: { pets: { data: [] } } },
        { type: 'user', id: '4', attributes: { firstName: 'Absent' } },
      ],
      router: reads,
    });
    startProgram(this, program);
    const manager = setupManager(this);
    const list = async (path: string) =>
      (await manager.request<{ data: SeedResource[] }>({ url: urlFor(path), method: 'GET' })).content.data;

    const users = await list('api/users');
    const empty = await list('api/user/3/pets');
    const absent = await list('api/user/4/pets');

    assert.deepEqual(users.map((user) => user.id).sort(), ['1', '2', '3', '4'], 'each user of the store');
    assert.deepEqual(empty, [], 'a relationship with empty data gives an empty array');
    assert.deepEqual(absent, [], 'a resource with no data for the relationship gives an empty array');
  });

  test('ctx.remove of a missing id is not an error, and ctx.mintId gives 1 if no id of the type is numeric', async function (assert) {
    const program = createProgram({
      name: 'words for ids',
      store: () => createStore(),
      seed: () => [{ type: 'pet', id: 'rey', attributes: { name: 'Rey' } }],
      router,
    });
    startProgram(this, program);
    const manager = setupManager(this);

    const removal = await manager.request({ url: urlFor('api/pet/99'), method: 'DELETE' });
    const created = await manager.request<UserDocument>({
      url: urlFor('api/pet'),
      method: 'POST',
      body: JSON.stringify({ data: { type: 'pet', attributes: { name: 'Muffin' } } }),
    });

    assert.equal(removal.response?.status, 204, 'the removal of a missing pet succeeds');
    assert.equal(created.content.data.id, '1', 'the first new id is 1');
  });

  test('ctx.route is the pattern that matched, and ctx.routeRequestNumber counts the program-served requests on the route from 0', async function (assert) {
    const counted = new Router((r) => {
      r.GET('/api/user/:id', {
        request: (ctx) => ({ body: { meta: { route: ctx.route, number: ctx.routeRequestNumber } } }),
      });
    });
    startProgram(this, createProgram({ name: 'counted', store: () => createStore(), seed: () => [], router: counted }));
    const manager = setupManager(this);
    type Meta = { route: string; number: number };

    const first = await metaOf<Meta>(manager, 'api/user/1');
    const second = await metaOf<Meta>(manager, 'api/user/2');
    await GET(this, 'api/user/1', () => ({ meta: { route: 'override', number: -1 } }));
    const overridden = await metaOf<Meta>(manager, 'api/user/1');
    const third = await metaOf<Meta>(manager, 'api/user/1');

    assert.deepEqual(first, { route: '/api/user/:id', number: 0 }, 'the first request on the route');
    assert.deepEqual(second, { route: '/api/user/:id', number: 1 }, 'another URL on the same route');
    assert.deepEqual(overridden, { route: 'override', number: -1 }, 'the mock owns this request');
    assert.deepEqual(third, { route: '/api/user/:id', number: 2 }, 'the overridden request does not count');
  });

  test('ctx.store is the program store, and a write through it does not get the merge of ctx.push', async function (assert) {
    const raw = new Router((r) => {
      r.GET('/api/count', { request: (ctx) => ({ body: { meta: { users: ctx.store.peekAll('user').length } } }) });
      r.POST('/api/move', {
        request(ctx) {
          const pet = { type: 'pet', id: '1', relationships: { owner: { data: { type: 'user', id: '2' } } } };
          let rawFailed = false;
          try {
            ctx.store.push({ data: pet });
          } catch {
            rawFailed = true;
          }
          ctx.push(pet);
          return { body: { meta: { rawFailed, owner: ctx.find('pet', '1')?.relationships?.owner?.data } } };
        },
      });
    });
    startProgram(this, createProgram({ name: 'raw store', store: () => createStore(), seed: () => seed, router: raw }));
    const manager = setupManager(this);

    const count = await metaOf<{ users: number }>(manager, 'api/count');
    const moved = await metaOf<{ rawFailed: boolean; owner: unknown }>(manager, 'api/move', 'POST');

    assert.deepEqual(count, { users: 2 }, 'ctx.store holds the seed');
    assert.deepEqual(
      moved,
      { rawFailed: true, owner: { type: 'user', id: '2' } },
      'a raw push of a linksMode relationship with no links fails, and ctx.push of the same resource succeeds'
    );
  });

  test('a write that names the links of a relationship replaces them', async function (assert) {
    startProgram(this, usersAndPets);

    await updateProgram(this, () => [
      {
        type: 'user',
        id: '1',
        relationships: { pets: { links: { related: '/api/v2/user/1/pets' }, data: [{ type: 'pet', id: '1' }] } },
      },
    ]);
    const user = await getUser(setupManager(this), '1');

    assert.deepEqual(user.relationships?.pets?.links, { related: '/api/v2/user/1/pets' }, 'the new links');
  });

  test('a resource with no type or no id throws a message that shows the shape', async function (assert) {
    startProgram(this, usersAndPets);

    const noType = await failureOf(updateProgram(this, () => [{ id: '1', attributes: {} } as never]));
    const noId = await failureOf(updateProgram(this, () => [{ type: 'pet', attributes: { name: 'Muffin' } } as never]));

    if (getIsRecording()) {
      const message = (shape: string) =>
        `Holodeck: a program resource needs a string "type" and a string "id" that is not empty. Received ${shape}. ` +
        "Use the shape { type: 'user', id: '1', attributes: { ... } }.";
      assert.equal(noType?.message, message('{"id":"1","attributes":{}}'), 'a resource with no type');
      assert.equal(noId?.message, message('{"type":"pet","attributes":{"name":"Muffin"}}'), 'a resource with no id');
    } else {
      assert.deepEqual([noType, noId], [null, null], 'replay does not run the callback');
    }
  });

  test('a program records the default status of each method, for a result with a body and for a null body', async function (assert) {
    const methods: ProgramMethod[] = ['GET', 'HEAD', 'QUERY', 'POST', 'PUT', 'PATCH', 'DELETE'];
    const statuses = new Router((r) => {
      for (const method of methods) {
        r[method]('/api/status/body', { request: () => ({ body: { data: null } }) });
        r[method]('/api/status/null', { request: () => ({ body: null }) });
      }
    });
    startProgram(
      this,
      createProgram({ name: 'statuses', store: () => createStore(), seed: () => [], router: statuses })
    );
    const manager = setupRawManager(this);

    const recorded: Record<string, [number, number]> = {};
    for (const method of methods) {
      const withBody = await rawRequest(manager, 'api/status/body', method);
      const withNull = await rawRequest(manager, 'api/status/null', method);
      recorded[method] = [withBody.status, withNull.status];
    }
    const nullGet = await rawRequest(manager, 'api/status/null', 'GET');

    assert.deepEqual(
      recorded,
      {
        GET: [200, 200],
        HEAD: [200, 200],
        QUERY: [200, 200],
        POST: [201, 204],
        PUT: [200, 204],
        PATCH: [200, 204],
        DELETE: [200, 204],
      },
      'the status of each method, with a body and with a null body'
    );
    assert.equal(nullGet.text, 'null', 'the fixture of a null body holds null');
  });

  test('the server sends no body for a status 204, 205, or 304', async function (assert) {
    const empty = new Router((r) => {
      r.GET('/api/status/:code', { request: (ctx) => ({ status: Number(ctx.params.code), body: { data: null } }) });
    });
    startProgram(this, createProgram({ name: 'no body', store: () => createStore(), seed: () => [], router: empty }));
    const manager = setupRawManager(this);

    const results: RawResult[] = [];
    for (const code of ['204', '205', '304']) {
      results.push(await rawRequest(manager, `api/status/${code}`, 'GET'));
    }

    assert.deepEqual(
      results.map(({ status, text }) => [status, text]),
      [
        [204, ''],
        [205, ''],
        [304, ''],
      ],
      'each status replays, with no body'
    );
  });

  test('requests reach the program in the order the test issued them, and each one fixes its route number and behavior then', async function (assert) {
    const numbered = new Router((r) => {
      r.GET('/api/user/:id', { request: (ctx) => ({ body: { meta: { number: ctx.routeRequestNumber } } }) });
    });
    const program = createProgram({
      name: 'arrivals',
      store: () => createStore(),
      seed: () => [],
      router: numbered,
      behaviors: (r) => {
        r.GET('/api/user/:id', [{ requestDelay: 150 }, {}]);
      },
    });
    startProgram(this, program);
    const manager = setupManager(this);
    const order: string[] = [];
    const start = performance.now();
    let slowTime = 0;

    const [slow, fast] = await Promise.all([
      metaOf<{ number: number }>(manager, 'api/user/1').then((meta) => {
        order.push('slow');
        slowTime = performance.now() - start;
        return meta;
      }),
      metaOf<{ number: number }>(manager, 'api/user/2').then((meta) => {
        order.push('fast');
        return meta;
      }),
    ]);

    assert.deepEqual([slow.number, fast.number], [0, 1], 'each request has the number of its arrival');
    assert.deepEqual(order, ['fast', 'slow'], 'the request with no delay ends first');
    assert.true(slowTime >= 145, `the first request has the delay of the first entry (${Math.round(slowTime)} ms)`);
  });

  test('handlers run one at a time, and an async handler holds the queue until it settles', async function (assert) {
    let counter = 0;
    const counting = new Router((r) => {
      r.POST('/api/counter', {
        async request() {
          const before = counter;
          await sleep(30);
          counter = before + 1;
          return { body: { meta: { count: counter } } };
        },
      });
    });
    startProgram(this, createProgram({ name: 'queue', store: () => createStore(), seed: () => [], router: counting }));
    const manager = setupManager(this);

    const counts = await Promise.all([
      metaOf<{ count: number }>(manager, 'api/counter', 'POST'),
      metaOf<{ count: number }>(manager, 'api/counter', 'POST'),
      metaOf<{ count: number }>(manager, 'api/counter', 'POST'),
    ]);

    assert.deepEqual(
      counts.map((meta) => meta.count),
      [1, 2, 3],
      'each handler reads the write of the handler before it'
    );
  });

  test('a mock and a request on a URL with a query use one URL key', async function (assert) {
    startProgram(this, usersAndPets);
    const manager = setupManager(this);
    const url = `${urlFor('api/user/1')}?include=pets,pets.owner`;

    await GET(this, 'api/user/1?include=pets%2Cpets.owner', () => ({
      data: { type: 'user', id: '1', attributes: { firstName: 'OVERRIDE' } },
    }));
    const overridden = await manager.request<UserDocument>({ url, method: 'GET' });
    const served = await manager.request<UserDocument>({ url, method: 'GET' });

    assert.equal(overridden.content.data.attributes?.firstName, 'OVERRIDE', 'the mock owns GET #0');
    assert.equal(served.content.data.attributes?.firstName, 'Chris', 'the program owns GET #1');
  });

  test('a mock declared while a program-served request waits for its requestDelay lands on the next request', async function (assert) {
    const program = createProgram({
      name: 'waits',
      store: () => createStore(),
      seed: () => seed,
      router,
      behaviors: (r) => {
        r.GET('/api/user/:id', [{ requestDelay: 100 }]);
      },
    });
    startProgram(this, program);
    const manager = setupManager(this);

    const waiting = getUser(manager, '1');
    await GET(this, 'api/user/1', () => ({ data: { type: 'user', id: '1', attributes: { firstName: 'OVERRIDE' } } }));
    const first = await waiting;
    const second = await getUser(manager, '1');

    assert.equal(first.attributes?.firstName, 'Chris', 'the program owns GET #0 before its delay');
    assert.equal(second.attributes?.firstName, 'OVERRIDE', 'the mock owns GET #1');
  });

  test('each test that starts a program gets its behaviors from the start of the test, and another program on the same router gets none', async function (assert) {
    const unavailable = { errors: [{ status: '503', title: 'Service Unavailable' }] };
    const flaky = createProgram({
      name: 'first read fails',
      store: () => createStore(),
      seed: () => seed,
      router,
      behaviors: (r) => {
        r.GET('/api/user/:id', [{ error: { status: 503, body: unavailable } }]);
      },
    });
    const plain = createProgram({ name: 'plain', store: () => createStore(), seed: () => seed, router });
    const other = contextFor('holoprograms-rules-behaviors-other');
    const third = contextFor('holoprograms-rules-behaviors-plain');
    startProgram(this, flaky);
    startProgram(other, flaky);
    startProgram(third, plain);

    const results: (number | string)[] = [];
    for (const context of [this, other]) {
      const manager = setupManager(context);
      const failure = await failureOf(getUser(manager, '1'));
      results.push(failure?.status ?? 'no error', (await getUser(manager, '1')).attributes?.firstName as string);
    }
    const plainRead = await getUser(setupManager(third), '1');

    assert.deepEqual(results, [503, 'Chris', 503, 'Chris'], 'each test gets the first entry on its first request');
    assert.equal(plainRead.attributes?.firstName, 'Chris', 'the program with no behavior answers from its seed');
    assert.equal(endContext(other), null, 'the second context ends clean');
    assert.equal(endContext(third), null, 'the third context ends clean');
  });

  test('an object behavior applies to each program-served request on the route', async function (assert) {
    const program = createProgram({
      name: 'always fails',
      store: () => createStore(),
      seed: () => seed,
      router,
      behaviors: (r) => {
        r.GET('/api/user/:id', { error: { status: 503 } });
      },
    });
    startProgram(this, program);
    const manager = setupManager(this);

    const statuses: (number | undefined)[] = [];
    for (const id of ['1', '1', '2']) {
      statuses.push((await failureOf(getUser(manager, id)))?.status);
    }

    assert.deepEqual(statuses, [503, 503, 503], 'each request on the route gets the error');
  });

  test('an error behavior with no body sends null, with its headers and its delays', async function (assert) {
    const program = createProgram({
      name: 'problem',
      store: () => createStore(),
      seed: () => seed,
      router,
      behaviors: (r) => {
        r.GET('/api/user/:id', {
          requestDelay: 60,
          responseDelay: 60,
          error: { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
        });
      },
    });
    startProgram(this, program);

    const start = performance.now();
    const result = await rawRequest(setupRawManager(this), 'api/user/1', 'GET');
    const elapsed = performance.now() - start;

    assert.deepEqual(
      result,
      { status: 422, text: 'null', contentType: 'application/problem+json' },
      'the status, a null body, and the headers of the error'
    );
    assert.true(elapsed >= 115, `the request waits for both delays (${Math.round(elapsed)} ms)`);
  });

  test('the browser waits for requestDelay only while the suite records, and the server does not wait for it again', async function (assert) {
    const program = createProgram({
      name: 'one wait',
      store: () => createStore(),
      seed: () => seed,
      router,
      behaviors: (r) => {
        r.GET('/api/user/:id', [{ requestDelay: 300 }]);
      },
    });
    startProgram(this, program);

    const start = performance.now();
    await getUser(setupManager(this), '1');
    const elapsed = performance.now() - start;

    assert.true(elapsed >= 295, `the request waits for the delay (${Math.round(elapsed)} ms)`);
    assert.true(elapsed < 550, `the request does not wait for the delay two times (${Math.round(elapsed)} ms)`);
  });

  test('boot fails for a delay that is not a number', async function (assert) {
    const cases: { id: string; behaviors: (r: BehaviorMap) => void; message: string }[] = [
      {
        id: 'text',
        behaviors: (r) => r.GET('/api/user/:id', { responseDelay: '50' as never }),
        message:
          'Holodeck: program "delay text" sets responseDelay to 50 for GET /api/user/:id. ' +
          'A delay is a number of milliseconds, 0 or more.',
      },
      {
        id: 'nan',
        behaviors: (r) => r.GET('/api/user/:id', { requestDelay: Number.NaN }),
        message:
          'Holodeck: program "delay nan" sets requestDelay to NaN for GET /api/user/:id. ' +
          'A delay is a number of milliseconds, 0 or more.',
      },
    ];

    for (const { id, behaviors, message } of cases) {
      const context = contextFor(`holoprograms-rules-delay-${id}`);
      startProgram(
        context,
        createProgram({ name: `delay ${id}`, store: () => createStore(), seed: () => seed, router, behaviors })
      );
      const error = await failureOf(updateProgram(context, () => []));

      assert.equal(error?.message, getIsRecording() ? message : undefined, `a delay that is ${id}`);
      assert.equal(endContext(context), null, `the context for ${id} ends clean`);
    }
  });

  test('serializeCache leaves out a deleted record and writes no lid', async function (assert) {
    const store = createStore();
    const rey = store.createRecord('pet', { name: 'Rey' });
    const unsaved = store.createRecord('pet', { name: 'Unsaved' });
    const saved = store.push({ data: { type: 'pet', id: '7', attributes: { name: 'Saved' } } });
    store.createRecord('user', { firstName: 'Chris', pets: [rey] });
    store.deleteRecord(unsaved);
    store.deleteRecord(saved);

    const made = await serializeCache(store);

    assert.deepEqual(
      made.map(
        (resource) =>
          `${resource.type}:${resource.id}:${String(resource.attributes?.firstName ?? resource.attributes?.name)}`
      ),
      ['user:user-1:Chris', 'pet:pet-1:Rey'],
      'a deleted record is not in the seed'
    );
    assert.deepEqual(made[0].relationships?.pets?.data, [{ type: 'pet', id: 'pet-1' }], 'the relationship names Rey');
    assert.false(JSON.stringify(made).includes('lid'), 'no resource and no relationship member has a lid');
  });

  test('serializeCache gives each resource with no id the id that the mintId option returns', async function (assert) {
    const store = createStore();
    store.createRecord('pet', { name: 'Rey' });
    store.createRecord('pet', { name: 'Pixel' });

    const made = await serializeCache(store, { mintId: (type, ordinal) => `${type}_${ordinal * 10}` });

    assert.deepEqual(
      made.map((resource) => `${resource.id}:${String(resource.attributes?.name)}`),
      ['pet_10:Rey', 'pet_20:Pixel'],
      'the option gives each id'
    );
  });

  test('a program fixture holds the name of the program and the delay, each only when set, and the default status text', async function (assert) {
    const fixtures = new Router((r) => {
      r.GET('/api/rules/:id', { request: (ctx) => ({ body: { data: ctx.find('user', ctx.params.id) } }) });
      r.POST('/api/rules', { request: () => ({ body: { data: null } }) });
      r.DELETE('/api/rules/:id', { request: () => ({ body: null }) });
    });
    const named = createProgram({
      name: 'rules fixtures',
      store: () => createStore(),
      seed: () => seed,
      router: fixtures,
      behaviors: (r) => {
        r.GET('/api/rules/:id', [{}, { responseDelay: 25 }]);
      },
    });
    const unnamed = createProgram({ store: () => createStore(), seed: () => seed, router: fixtures });
    const contexts = {
      named: contextFor('holoprograms-rules-fixture-named'),
      unnamed: contextFor('holoprograms-rules-fixture-unnamed'),
      mock: contextFor('holoprograms-rules-fixture-mock'),
    };
    startProgram(contexts.named, named);
    startProgram(contexts.unnamed, unnamed);
    await GET(contexts.mock, 'api/rules/1', () => ({ data: null }));

    const manager = setupRawManager(contexts.named);
    const results = [
      await rawRequest(manager, 'api/rules/1', 'GET'),
      await rawRequest(manager, 'api/rules/2', 'GET'),
      await rawRequest(manager, 'api/rules', 'POST', '{"a":1}'),
      await rawRequest(manager, 'api/rules/1', 'DELETE'),
      await rawRequest(setupRawManager(contexts.unnamed), 'api/rules/1', 'GET'),
      await rawRequest(setupRawManager(contexts.mock), 'api/rules/1', 'GET'),
    ];

    assert.deepEqual(
      results.map((result) => result.status),
      [200, 200, 201, 204, 200, 200],
      'each request has its answer'
    );
    for (const context of Object.values(contexts)) {
      assert.equal(endContext(context), null, 'the context ends clean');
    }
    if (getIsRecording()) {
      return;
    }

    const prefix = 'holoprograms-rules-fixture-';
    const get = fixtureFor(`${prefix}named`, 'GET::api_rules_1::0');
    const delayed = fixtureFor(`${prefix}named`, 'GET::api_rules_2::0');
    const post = fixtureFor(`${prefix}named`, 'POST::api_rules::0');
    const removal = fixtureFor(`${prefix}named`, 'DELETE::api_rules_1::0');
    const noName = fixtureFor(`${prefix}unnamed`, 'GET::api_rules_1::0');
    const mock = fixtureFor(`${prefix}mock`, 'GET::api_rules_1::0');

    assert.true(get!.raw.includes('"program":"rules fixtures"'), 'git grep finds the name in the compact JSON');
    assert.deepEqual(
      {
        url: get!.meta.url,
        method: get!.meta.method,
        status: get!.meta.status,
        statusText: get!.meta.statusText,
        requestBody: get!.meta.requestBody,
        program: get!.meta.program,
        contentType: (get!.meta.headers as Record<string, string>)['Content-Type'],
        hasDelay: 'delay' in get!.meta,
      },
      {
        url: 'api/rules/1',
        method: 'GET',
        status: 200,
        statusText: 'OK',
        requestBody: null,
        program: 'rules fixtures',
        contentType: 'application/vnd.api+json',
        hasDelay: false,
      },
      'the fixture has the URL with no origin and no test params, the status text, the program, and no delay'
    );
    assert.equal(delayed!.meta.delay, 25, 'a fixture with a delay holds it');
    assert.deepEqual(
      [post!.meta.statusText, post!.meta.requestBody, removal!.meta.statusText],
      ['Created', '{"a":1}', 'No Content'],
      'the default status text of 201 and 204, and the exact request text'
    );
    assert.false('program' in noName!.meta, 'a program with no name writes no program field');
    assert.false('program' in mock!.meta, 'a mock writes no program field');
    const layout =
      /\/\.mock-cache\/holoprograms-rules-fixture-named\/(GET|POST|DELETE)::api_rules(_\d)?::0\/(res|[0-9a-f]{32})\.meta\.json$/;
    const paths = Object.keys(FIXTURES).filter((path) => path.includes(`/${prefix}named/`));
    assert.equal(paths.length, 4, 'the program wrote four fixtures');
    assert.true(
      paths.every((path) => layout.test(path)),
      `the layout is <testId>/<METHOD>::<url>::<n>/, and the name of the program is not in it: ${paths.join(', ')}`
    );
  });

  test('each program error starts with Holodeck:, says what is wrong, and names the fix', async function (assert) {
    const definitions: Record<string, unknown> = {
      'no definition': null,
      'no store': { seed: () => [], router },
      'no seed': { store: () => createStore(), router },
      'no router': { store: () => createStore(), seed: () => [], router: {} },
    };
    const messages: string[] = [];
    for (const definition of Object.values(definitions)) {
      try {
        createProgram(definition as never);
      } catch (e) {
        messages.push((e as Error).message);
      }
    }
    try {
      new Router(null as never);
    } catch (e) {
      messages.push((e as Error).message);
    }

    const boots: Record<string, Parameters<typeof createProgram>[0]> = {
      store: { name: 'bad store', store: () => ({}) as never, seed: () => [], router },
      seed: { name: 'bad seed', store: () => createStore(), seed: () => ({}) as never, router },
      route: {
        name: 'bad route',
        store: () => createStore(),
        seed: () => [],
        router: new Router((r) => r.GET(42 as never, { request: () => ({ body: null }) })),
      },
    };
    for (const [id, definition] of Object.entries(boots)) {
      const context = contextFor(`holoprograms-rules-error-${id}`);
      startProgram(context, createProgram(definition));
      const error = await failureOf(updateProgram(context, () => []));
      if (error) {
        messages.push(error.message);
      }
      assert.equal(endContext(context), null, `the context for a bad ${id} ends clean`);
    }

    assert.equal(messages.length, getIsRecording() ? 8 : 5, 'each wrong call fails');
    for (const message of messages) {
      assert.true(/^Holodeck: .+\. (Use|Return) /.test(message), `the message names the fix: ${message}`);
    }
  });

  test('a request fails if the program cannot write its fixture', async function (assert) {
    const long = new Router((r) => {
      r.GET('/api/long/:name', { request: () => ({ body: { data: null } }) });
    });
    startProgram(this, createProgram({ name: 'long', store: () => createStore(), seed: () => [], router: long }));
    // A file name has 255 bytes at most, so the server cannot make the fixture directory.
    const name = 'x'.repeat(300);

    const error = await failureOf(setupManager(this).request({ url: urlFor(`api/long/${name}`), method: 'GET' }));

    assert.true(Boolean(error), 'the request fails');
    if (getIsRecording()) {
      assert.true(
        error!.message.startsWith(`MockError: Holodeck failed to record GET api/long/${name} (500 `),
        `the record endpoint refuses the fixture: ${error!.message.slice(0, 120)}`
      );
    }
  });

  test('each reserved member of a route handler has the type never, and a handler that declares one fails while recording', async function (assert) {
    // Holodeck checks a lazy handler when it loads, so each route fails with its own member.
    const handler = (member: string) => () => ({ request: () => ({ body: null }), [member]: {} }) as never;
    const reserved = new Router((r) => {
      r.GET('/api/protocols', handler('protocols'));
      r.GET('/api/request-protocol', handler('requestProtocol'));
      r.GET('/api/response-protocol', handler('responseProtocol'));
    });
    startProgram(
      this,
      createProgram({ name: 'reserved members', store: () => createStore(), seed: () => [], router: reserved })
    );
    const manager = setupManager(this);

    const errors: Failure[] = [];
    for (const path of ['api/protocols', 'api/request-protocol', 'api/response-protocol']) {
      errors.push(await failureOf(manager.request({ url: urlFor(path), method: 'GET' })));
    }

    if (getIsRecording()) {
      assert.deepEqual(
        errors.map((error) => /declares "(\w+)"/.exec(error?.message ?? '')?.[1]),
        ['protocols', 'requestProtocol', 'responseProtocol'],
        'each reserved member fails its request'
      );
    } else {
      assert.true(
        errors.every((error) => error?.message.includes('This test started program "reserved members".')),
        'replay has no fixture'
      );
    }
  });

  test('the behavior fields id and patch have the type never, and a program that sets patch fails when it boots', async function (assert) {
    const program = createProgram({
      name: 'reserved patch',
      store: () => createStore(),
      seed: () => seed,
      router,
      behaviors: (r) => {
        // @ts-expect-error the patch behavior is reserved
        r.PATCH('/api/user/:id', { patch: {} });
        // @ts-expect-error the id behavior is reserved
        r.POST('/api/pet', [{}, { id: '7' }]);
      },
    });
    startProgram(this, program);

    const error = await failureOf(updateProgram(this, () => []));

    assert.equal(
      error?.message,
      getIsRecording()
        ? 'Holodeck: program "reserved patch" sets the behavior "patch" for PATCH /api/user/:id. The behaviors id and ' +
            'patch are reserved for generated programs, which this version of holodeck does not make. To assign an id ' +
            'in a route handler, call ctx.mintId(type). To write more resources, call ctx.push().'
        : undefined,
      'recording rejects the reserved behavior'
    );
  });

  test('this version adds no SafetyProtocols export and no relay route', async function (assert) {
    const programModule = await import('@warp-drive/holodeck/program');
    const holodeckModule = await import('@warp-drive/holodeck');

    const relay = await failureOf(setupManager(this).request({ url: urlFor('__relay'), method: 'GET' }));

    assert.false('SafetyProtocols' in programModule, 'the program module has no SafetyProtocols');
    assert.false('SafetyProtocols' in holodeckModule, 'the holodeck module has no SafetyProtocols');
    assert.true(
      relay!.message.includes('No meta was found for GET'),
      'the server reads a fixture for /__relay, as for each other path'
    );
  });

  test('a seed with a name that the schema does not have fails the first request, for a program with no name', async function (assert) {
    const typo = createProgram({
      store: () => createStore(),
      seed: () => [{ type: 'user', id: '1', attributes: { firstname: 'Chris' } }],
      router,
    });
    startProgram(this, typo);

    const failure = await failureOf(getUser(setupManager(this), '1'));

    if (getIsRecording()) {
      assert.true(
        failure!.message.startsWith(
          'Holodeck: the seed of program (unnamed) did not load. ' +
            'Holodeck: a program resource of the type "user" has the attribute "firstname", and the schema has no such attribute.'
        ),
        `the boot fails the request, and the message names the program as unnamed: ${failure!.message}`
      );
    } else {
      assert.true(failure !== null, 'replay has no fixture, and it does not read the seed');
    }
  });

  test('a handler gets a new Request, a body resource needs a type, and findRelated leaves out a member that the store does not hold', async function (assert) {
    const probes = new Router((r) => {
      r.POST('/api/echo', {
        async request(_ctx, request) {
          return {
            body: {
              meta: { method: request.method, accept: request.headers.get('accept'), text: await request.text() },
            },
          };
        },
      });
      r.POST('/api/no-type', { request: (ctx) => ({ body: { data: ctx.bodyResource() } }) });
      r.GET('/api/user/:id/pets', {
        request: (ctx) => ({ body: { data: ctx.findRelated('user', ctx.params.id, 'pets') } }),
      });
    });
    const program = createProgram({
      name: 'probes',
      store: () => createStore(),
      seed: () => [
        {
          type: 'user',
          id: '1',
          attributes: { firstName: 'Chris' },
          relationships: {
            pets: {
              data: [
                { type: 'pet', id: '1' },
                { type: 'pet', id: '9' },
              ],
            },
          },
        },
        { type: 'pet', id: '1', attributes: { name: 'Rey' } },
      ],
      router: probes,
    });
    startProgram(this, program);
    const manager = setupManager(this);
    const text = JSON.stringify({ data: { type: 'user', attributes: { firstName: 'Echo' } } });

    const echo = await manager.request<{ meta: { method: string; accept: string | null; text: string } }>({
      url: urlFor('api/echo'),
      method: 'POST',
      headers: new Headers({ Accept: 'application/vnd.api+json' }),
      body: text,
    });
    const noType = await failureOf(
      manager.request({
        url: urlFor('api/no-type'),
        method: 'POST',
        body: JSON.stringify({ data: { attributes: {} } }),
      })
    );
    const pets = await manager.request<{ data: SeedResource[] }>({ url: urlFor('api/user/1/pets'), method: 'GET' });

    assert.deepEqual(
      echo.content.meta,
      { method: 'POST', accept: 'application/vnd.api+json', text },
      'the Request has the method, the headers, and the body text'
    );
    assert.deepEqual(
      pets.content.data.map((pet) => pet.id),
      ['1'],
      'the pet that the store does not hold is not in the result'
    );
    if (getIsRecording()) {
      assert.true(
        noType!.message.includes('ctx.bodyResource() needs a request body with one resource object in "data".'),
        `a body resource with no type: ${noType!.message}`
      );
    } else {
      assert.true(noType !== null, 'replay has no fixture');
    }
  });

  test('updateProgram runs before a request that still waits for its requestDelay, and an after behavior runs for a request with an error', async function (assert) {
    const program = createProgram({
      name: 'waits',
      store: () => createStore(),
      seed: () => seed,
      router,
      behaviors: (r) => {
        r.GET('/api/user/:id', [{ requestDelay: 60 }]);
        r.PATCH('/api/user/:id', {
          error: { status: 409 },
          after(ctx) {
            ctx.push({ type: 'user', id: '2', attributes: { firstName: 'After' } });
          },
        });
      },
    });
    startProgram(this, program);
    const manager = setupManager(this);

    const slow = getUser(manager, '1');
    await updateProgram(this, () => [{ type: 'user', id: '1', attributes: { firstName: 'Updated' } }]);
    const user = await slow;
    const conflict = await failureOf(patchUser(manager, '1', { attributes: { firstName: 'Lost' } }));
    const other = await getUser(manager, '2');

    assert.equal(user.attributes?.firstName, 'Updated', 'the delayed read sees the update that the test made after it');
    assert.equal(conflict?.status, 409, 'the error behavior answers the PATCH');
    assert.equal(other.attributes?.firstName, 'After', 'and its after behavior ran');
  });
});
