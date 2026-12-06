/**
 * Safety protocols for a program, and dynamic relay: the capture of a scene
 * from the upstream as the seed and the behaviors of a program.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';

import * as v from 'valibot';

import { createTest, program, PROJECT_ROOT, readFixtures, relay, removeFixtures } from '../harness/holodeck.mjs';
import { calls, router } from '../harness/program-routes.mjs';
import { userDocument } from '../harness/routes.mjs';
import { createStore } from '../harness/store.mjs';
import { REAL } from '../harness/upstream.mjs';
import { startWorld, TOKEN } from '../harness/world.mjs';

const { fromCapture, protocol, startRelay } = relay;
const { createProgram, Router, startProgram } = program;

const GENERATED = path.join(PROJECT_ROOT, 'holodeck', 'generated');
const captureFile = (name, extension = 'json') => path.join(GENERATED, `${name}.${extension}`);
const readCapture = (name) => JSON.parse(fs.readFileSync(captureFile(name), 'utf8'));
const removeCapture = (name) => {
  fs.rmSync(captureFile(name), { force: true });
  fs.rmSync(captureFile(name, 'ts'), { force: true });
};

const json = (data) => JSON.stringify(data);
const chris = { type: 'user', id: '1', attributes: { firstName: 'Chris', lastName: 'Thoburn', email: 'user-1@example.com' } };
const wesley = { type: 'user', id: '2', attributes: { firstName: 'Wesley', lastName: 'Thoburn', email: 'user-2@example.com' } };

/** Runs the requests of one test and returns each response body. */
async function issue(t, requests) {
  const results = [];
  for (const request of requests) {
    try {
      results.push((await t.request(request)).content);
    } catch (e) {
      if (e.status === undefined) {
        throw e;
      }
      results.push({ status: e.status, content: e.content });
    }
  }
  return results;
}

async function capture(world, testId, name, requests, options = {}) {
  removeFixtures(testId);
  removeCapture(name);
  const t = createTest(world.holodeck, testId);
  startRelay(t.context, { router, capture: { name, store: createStore }, ...options });
  try {
    return await issue(t, requests);
  } finally {
    t.end();
  }
}

async function runProgram(holodeck, testId, definition, requests, { recording = true } = {}) {
  if (recording) {
    removeFixtures(testId);
  }
  const t = createTest(holodeck, testId, { recording });
  startProgram(t.context, definition);
  try {
    return await issue(t, requests);
  } finally {
    t.end();
  }
}

describe('safety protocols for a program', () => {
  let world;
  // a holodeck server with no relay: a program needs no upstream
  before(async () => (world = await startWorld(null)));
  after(() => world.close());

  const users = (extra = {}) =>
    createProgram({ name: 'users', store: createStore, seed: () => [structuredClone(chris)], router, ...extra });

  test('a request body that its `request` schema rejects fails, and nothing is recorded', async () => {
    const before = calls.request;
    await assert.rejects(
      runProgram(world.holodeck, 'protocol-program-bad-request', users(), [
        { url: '/api/users/1', method: 'PATCH', body: json({ data: { type: 'user', id: '1', attributes: { firstName: 7 } } }) },
      ]),
      (e) => {
        assert.equal(
          e.message,
          'Holodeck: the request PATCH /api/users/1 failed its safety protocol, so nothing was recorded.\n' +
            '  data.attributes.firstName: Invalid type: Expected string but received 7'
        );
        return true;
      }
    );
    assert.equal(calls.request, before, 'the handler did not run');
    assert.deepEqual(readFixtures('protocol-program-bad-request'), []);
  });

  test('a handler body that its `response` schema rejects fails, and nothing is recorded', async () => {
    const broken = new Router((r) => {
      r.GET('/api/users/:id', () => ({
        request: (ctx) => ({ body: { data: { type: 'user', id: ctx.params.id } } }),
        protocols: protocol({ response: userDocument }),
      }));
    });
    await assert.rejects(
      runProgram(world.holodeck, 'protocol-program-bad-response', users({ router: broken }), [{ url: '/api/users/1' }]),
      (e) => {
        assert.equal(
          e.message,
          'Holodeck: the response of the route handler for GET /api/users/:id to GET /api/users/1 (status 200) failed its safety protocol and was not recorded.\n' +
            '  data.attributes: Invalid key: Expected "attributes" but received undefined'
        );
        return true;
      }
    );
    assert.deepEqual(readFixtures('protocol-program-bad-response'), []);
  });

  test('`sanitize` does not run, and the output of the schema does not replace the handler body', async () => {
    let sanitized = 0;
    const upper = new Router((r) => {
      r.GET('/api/users/:id', () => ({
        request: (ctx) => ({ body: { data: ctx.find('user', ctx.params.id), meta: { served: 'by a program' } } }),
        protocols: protocol({
          // a schema that changes what it validates, and that does not list `meta`
          response: v.object({
            data: v.object({
              type: v.literal('user'),
              id: v.string(),
              attributes: v.object({
                firstName: v.pipe(v.string(), v.transform((name) => name.toUpperCase())),
                lastName: v.string(),
                email: v.string(),
              }),
            }),
          }),
          sanitize(body) {
            sanitized++;
            return body;
          },
        }),
      }));
    });
    const [content] = await runProgram(world.holodeck, 'protocol-program-output', users({ router: upper }), [
      { url: '/api/users/1' },
    ]);
    assert.equal(sanitized, 0);
    assert.deepEqual(content, { data: chris, meta: { served: 'by a program' } });
    const [fixture] = readFixtures('protocol-program-output');
    assert.equal(fixture.meta.program, 'users');
    assert.equal(fixture.meta.source, undefined);
  });

  test('a handler with named protocols and no `responseProtocol` fails at the first request to its route', async () => {
    const named = new Router((r) => {
      r.GET('/api/users/:id', () => ({
        request: (ctx) => ({ body: { data: ctx.find('user', ctx.params.id) } }),
        protocols: { found: protocol({ response: userDocument }) },
      }));
    });
    await assert.rejects(
      runProgram(world.holodeck, 'protocol-program-named', users({ router: named }), [{ url: '/api/users/1' }]),
      /declares named protocols without `responseProtocol`/
    );
    assert.deepEqual(readFixtures('protocol-program-named'), []);
  });

  test('replay runs no schema and no handler', async () => {
    const requests = [
      { url: '/api/users/1' },
      { url: '/api/users/1', method: 'PATCH', body: json({ data: { type: 'user', id: '1', attributes: { firstName: 'Kris' } } }) },
    ];
    let validated = 0;
    const counted = new Router((r) => {
      const response = {
        '~standard': {
          version: 1,
          vendor: 'test',
          validate(value) {
            validated++;
            return { value };
          },
        },
      };
      r.GET('/api/users/:id', () => ({ request: (ctx) => ({ body: { data: ctx.find('user', ctx.params.id) } }), protocols: { response } }));
      r.PATCH('/api/users/:id', () => ({
        request(ctx) {
          ctx.push({ type: 'user', id: ctx.params.id, attributes: ctx.body.data.attributes });
          return { body: { data: ctx.find('user', ctx.params.id) } };
        },
        protocols: { request: response, response },
      }));
    });
    const recorded = await runProgram(world.holodeck, 'protocol-program-replay', users({ router: counted }), requests);
    assert.equal(validated, 3, 'one request schema and two response schemas ran while recording');

    const replayed = await runProgram(world.holodeck, 'protocol-program-replay', users({ router: counted }), requests, {
      recording: false,
    });
    assert.equal(validated, 3, 'no schema ran in replay');
    assert.deepEqual(replayed, recorded);
  });
});

describe('dynamic relay', () => {
  let world;
  let offline;
  before(async () => {
    world = await startWorld({ allowMutations: true });
    // a second holodeck server with no relay, for the tests that start the generated program
    offline = await startWorld(null);
  });
  after(async () => {
    await world.close();
    await offline.close();
  });

  const SCENE = [
    { url: '/api/users/1' },
    { url: '/api/users/2' },
    {
      url: '/api/users',
      method: 'POST',
      body: json({ data: { type: 'user', attributes: { firstName: 'Rey', lastName: 'Skybarker', email: 'rey@real-company.example' } } }),
    },
  ];
  const rey = { type: 'user', id: '3', attributes: { firstName: 'Rey', lastName: 'Skybarker', email: 'user-3@example.com' } };

  test('two reads and one create give a seed with both resources and one `id` behavior', async () => {
    const results = await capture(world, 'dynamic-scene', 'users-scene', SCENE);
    assert.deepEqual(results, [{ data: chris }, { data: wesley }, { data: rey }]);

    assert.deepEqual(readCapture('users-scene'), {
      seed: [chris, wesley],
      behaviors: [{ method: 'POST', route: '/api/users', each: [{ id: { user: '3' }, patch: [rey] }] }],
    });

    const fixtures = readFixtures('dynamic-scene');
    assert.equal(fixtures.length, 3);
    for (const fixture of fixtures) {
      assert.equal(fixture.meta.source, 'relay');
      assert.equal(fixture.meta.program, undefined);
    }
  });

  test('a member that the schema of the capture store does not have fails the request', async () => {
    // this route has no safety protocol, so each member of the upstream resource arrives
    const open = new Router((r) =>
      r.GET('/api/users/:id', { request: (ctx) => ({ body: { data: ctx.find('user', ctx.params.id) } }) })
    );
    removeFixtures('dynamic-unknown-member');
    removeCapture('unknown-member');
    const t = createTest(world.holodeck, 'dynamic-unknown-member');
    startRelay(t.context, { router: open, allowUnguarded: true, capture: { name: 'unknown-member', store: createStore } });
    await assert.rejects(t.request({ url: '/api/users/1' }), (e) => {
      assert.match(
        e.message,
        /the upstream answered GET \/api\/users\/1 with the attribute "passwordHash" on a resource of the type "user", and the schema of the capture store has no such attribute\. Nothing was recorded\./
      );
      assert.match(e.message, /Remove it in the `response` schema or in `sanitize` of the route handler for GET \/api\/users\/:id, or add it to the schema\./);
      return true;
    });
    t.end();
    assert.deepEqual(readFixtures('dynamic-unknown-member'), []);
    assert.equal(fs.existsSync(captureFile('unknown-member')), false);
  });

  test('an id or a patch behavior with a wrong shape fails when the program boots', async () => {
    const cases = [
      [{ id: 7 }, /sets the behavior "id" to 7 for POST \/api\/users\. An id behavior is one id, a list of ids, or a record of them for each type, and each id is a string that is not empty\./],
      [{ id: ['3', ''] }, /sets the behavior "id" to \["3",""\] for POST \/api\/users\./],
      [{ patch: {} }, /sets the behavior "patch" to \{\} for POST \/api\/users\. A patch behavior is an array of resource objects, and each one has a "type" and an "id"\./],
      [{ patch: [{ type: 'user' }] }, /sets the behavior "patch" to \[\{"type":"user"\}\] for POST \/api\/users\./],
    ];
    for (const [behavior, message] of cases) {
      const program = createProgram({
        name: 'wrong shape',
        store: createStore,
        seed: () => [],
        router,
        behaviors: (r) => r.POST('/api/users', behavior),
      });
      await assert.rejects(runProgram(offline.holodeck, 'behavior-shapes', program, [{ url: '/api/users/1' }]), message);
    }
  });

  test('the capture file holds no credential and no real data', () => {
    const text = fs.readFileSync(captureFile('users-scene'), 'utf8');
    for (const secret of [TOKEN, REAL.email, REAL.passwordHash, REAL.ssn, 'real-company.example', 'lastLoginAt']) {
      assert.equal(text.includes(secret), false, `the capture holds ${secret}`);
    }
  });

  test('the program from the capture records the same response bodies with no upstream', async () => {
    const recorded = readFixtures('dynamic-scene');
    const upstreamRequests = world.upstream.log.length;

    const usersScene = createProgram({
      name: 'users scene',
      store: createStore,
      router,
      ...fromCapture(() => import(captureFile('users-scene'), { with: { type: 'json' } })),
    });
    const results = await runProgram(offline.holodeck, 'dynamic-scene-program', usersScene, SCENE);
    assert.deepEqual(results, [{ data: chris }, { data: wesley }, { data: rey }]);

    const generated = readFixtures('dynamic-scene-program');
    assert.deepEqual(
      generated.map((fixture) => [fixture.dir, fixture.file]),
      recorded.map((fixture) => [fixture.dir, fixture.file]),
      'the same fixture files'
    );
    for (const [index, fixture] of generated.entries()) {
      assert.equal(fixture.bodyText, recorded[index].bodyText, `${fixture.dir}: the same body, byte for byte`);
      const { source, ...captured } = recorded[index].meta;
      // a program fixture stores the request text, and a relayed fixture does not
      const { program: name, requestBody, ...served } = fixture.meta;
      assert.equal(source, 'relay');
      assert.equal(name, 'users scene');
      assert.deepEqual(served, captured, `${fixture.dir}: the same meta, except the origin of the fixture`);
    }
    assert.equal(world.upstream.log.length, upstreamRequests, 'the upstream received nothing');
    assert.equal(offline.upstream.log.length, 0);
  });

  test('an update, a refusal of the upstream, and a removal become behaviors, and the program repeats them', async () => {
    const requests = [
      { url: '/api/users' },
      { url: '/api/users/2', method: 'PATCH', body: json({ data: { type: 'user', id: '2', attributes: { firstName: 'Wes' } } }) },
      { url: '/api/users/2' },
      { url: '/api/users/2', method: 'DELETE' },
      { url: '/api/users/2' },
      { url: '/api/users' },
    ];
    // a fresh upstream, so that the scene starts from the two users
    const fresh = await startWorld({ allowMutations: true });
    let results;
    try {
      results = await capture(fresh, 'dynamic-mutations', 'users-mutations', requests);
    } finally {
      await fresh.close();
    }
    const wes = { ...wesley, attributes: { ...wesley.attributes, firstName: 'Wes' } };
    const missing = { status: 404, content: { errors: [{ status: '404', title: 'Not Found', detail: 'No user 2' }] } };
    assert.deepEqual(results, [{ data: [chris, wesley] }, { data: wes }, { data: wes }, null, missing, { data: [chris] }]);

    const { seed, behaviors } = readCapture('users-mutations');
    assert.deepEqual(seed, [chris, wesley]);
    assert.deepEqual(behaviors, [
      // the user as the upstream answered the mutation
      { method: 'PATCH', route: '/api/users/:id', each: [{ patch: [{ type: 'user', id: '2', attributes: { firstName: 'Wes', lastName: 'Thoburn', email: 'user-2@example.com' } }] }] },
      {
        method: 'GET',
        route: '/api/users/:id',
        each: [
          {},
          {
            error: {
              status: 404,
              statusText: 'Not Found',
              headers: { 'Content-Type': 'application/vnd.api+json' },
              body: missing.content,
            },
          },
        ],
      },
    ]);

    const recorded = readFixtures('dynamic-mutations');
    const scene = createProgram({
      name: 'users mutations',
      store: createStore,
      router,
      ...fromCapture(() => import(captureFile('users-mutations'), { with: { type: 'json' } })),
    });
    assert.deepEqual(await runProgram(offline.holodeck, 'dynamic-mutations-program', scene, requests), results);
    assert.deepEqual(
      readFixtures('dynamic-mutations-program').map((fixture) => [fixture.dir, fixture.bodyText]),
      recorded.map((fixture) => [fixture.dir, fixture.bodyText])
    );
  });

  test('in replay a dynamic relay runs nothing and writes nothing', async () => {
    const upstreamRequests = world.upstream.log.length;
    const requestCalls = calls.request;
    const modified = fs.statSync(captureFile('users-scene')).mtimeMs;

    const t = createTest(offline.holodeck, 'dynamic-scene', { recording: false });
    let stores = 0;
    startRelay(t.context, {
      router,
      capture: {
        name: 'users-scene',
        store: () => {
          stores++;
          return createStore();
        },
      },
    });
    const results = await issue(t, SCENE);
    t.end();

    assert.deepEqual(results, [{ data: chris }, { data: wesley }, { data: rey }]);
    assert.equal(stores, 0, 'no capture store');
    assert.equal(calls.request, requestCalls, 'no handler');
    assert.equal(world.upstream.log.length, upstreamRequests, 'no upstream request');
    assert.equal(fs.statSync(captureFile('users-scene')).mtimeMs, modified, 'the capture file is unchanged');
  });

  test('a route handler with no `request` function cannot answer in a dynamic relay', async () => {
    const guardOnly = new Router((r) => r.GET('/api/users/:id', () => ({ protocols: protocol({ response: userDocument }) })));
    removeFixtures('dynamic-guard-only');
    const t = createTest(world.holodeck, 'dynamic-guard-only');
    startRelay(t.context, { router: guardOnly, capture: { name: 'guard-only', store: createStore } });
    await assert.rejects(t.request({ url: '/api/users/1' }), (e) => {
      assert.equal(
        e.message,
        'Holodeck: the route handler for GET /api/users/:id has no "request" function, so this relay cannot answer GET /api/users/1. Nothing was sent to the upstream. ' +
          `Add request(ctx, request) and return the response, such as request(ctx) { return { body: { data: ctx.find('user', ctx.params.id) } }; }.`
      );
      return true;
    });
    t.end();
    assert.deepEqual(readFixtures('dynamic-guard-only'), []);
    removeCapture('guard-only');
  });

  describe('the capture file', () => {
    const post = (holodeck, payload) =>
      fetch(`${holodeck.origin}/__generate?__xTestId=direct&__xTestRequestNumber=0`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });

    test('`startRelay` refuses a name that is not a file name', () => {
      for (const name of ['../evil', 'a/b', 'Users', 'x.json', '', undefined]) {
        const t = createTest(world.holodeck, 'dynamic-bad-name');
        assert.throws(
          () => startRelay(t.context, { router, capture: { name, store: createStore } }),
          /`capture.name` is the file name of the capture\. Use lower-case letters, digits, and hyphens/
        );
        t.end();
      }
    });

    test('the server refuses a name that is not a file name, and writes nothing', async () => {
      const outside = path.join(PROJECT_ROOT, 'evil.json');
      for (const name of ['../evil', '../../evil', '/tmp/evil', 'a/b', 'evil.json', '..']) {
        const response = await post(world.holodeck, { name, capture: { seed: [], behaviors: [] } });
        assert.equal(response.status, 400, name);
        assert.equal((await response.json()).errors[0].code, 'RELAY_BAD_CAPTURE');
      }
      assert.equal(fs.existsSync(outside), false);
      assert.deepEqual(
        fs.readdirSync(GENERATED).filter((file) => file.includes('evil')),
        []
      );
    });

    test('a server with no relay writes no capture', async () => {
      const response = await post(offline.holodeck, { name: 'no-relay', capture: { seed: [], behaviors: [] } });
      assert.equal(response.status, 400);
      assert.equal((await response.json()).errors[0].code, 'RELAY_NOT_CONFIGURED');
      assert.equal(fs.existsSync(captureFile('no-relay')), false);
    });

    test('the server refuses a capture that holds a relay credential', async () => {
      const response = await post(world.holodeck, {
        name: 'leaky',
        capture: { seed: [{ type: 'session', id: '1', attributes: { apiToken: TOKEN } }], behaviors: [] },
      });
      assert.equal(response.status, 422);
      const [error] = (await response.json()).errors;
      assert.equal(error.code, 'RELAY_SECRET_IN_FIXTURE');
      assert.equal(error.detail.includes(TOKEN), false);
      assert.equal(fs.existsSync(captureFile('leaky')), false);
    });
  });
});
