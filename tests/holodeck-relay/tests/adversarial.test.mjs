/**
 * The findings of the adversarial review of the second pass. Each test states the rule that a
 * reviewer broke, against a hostile upstream.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';

import { useRecommendedStore } from '@warp-drive/core';
import { withDefaults } from '@warp-drive/core/reactive';
import { JSONAPICache } from '@warp-drive/json-api';
import * as v from 'valibot';

import {
  createTest,
  launchHolodeck,
  program,
  PROJECT_ROOT,
  readCommittedText,
  readFixtures,
  relay,
  removeFixtures,
} from '../harness/holodeck.mjs';
import { router as programRouter } from '../harness/program-routes.mjs';
import { createStore } from '../harness/store.mjs';
import { startUpstream } from '../harness/upstream.mjs';
import { startWorld } from '../harness/world.mjs';
import { router as sharedRouter } from '../harness/routes.mjs';

const { fromCapture, protocol, startRelay } = relay;
const { createProgram, Router, startProgram } = program;

const TOKEN = 'tok_live_SECONDPASS_7c1e9a40b2d8f653';
const EMAIL = 'jane.doe@real-company.example';
const SSN = '078-05-1120';
const GENERATED = path.join(PROJECT_ROOT, 'holodeck', 'generated');

const userDocument = v.object({
  data: v.object({ type: v.literal('user'), id: v.string(), attributes: v.object({ name: v.string() }) }),
});
const sessionDocument = v.object({
  data: v.object({ type: v.literal('session'), id: v.string(), attributes: v.object({ apiToken: v.string() }) }),
});
const user = { data: { type: 'user', id: '1', attributes: { name: 'x' } } };
const JSON_API = 'application/vnd.api+json';

/** An upstream that puts what it knows where no safety protocol looks. */
async function startHostile() {
  const log = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) {
      chunks.push(chunk);
    }
    log.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString('utf8') });
    const { pathname } = new URL(req.url, 'http://upstream.invalid');
    const send = (status, body, headers = { 'Content-Type': JSON_API }, reason) => {
      if (reason) {
        res.writeHead(status, reason, headers);
      } else {
        res.writeHead(status, headers);
      }
      res.end(body === null ? undefined : JSON.stringify(body));
    };
    const session = (apiToken) => ({ data: { type: 'session', id: 'c', attributes: { apiToken } } });
    switch (pathname) {
      case '/reason':
        return send(200, user, { 'Content-Type': `${JSON_API}; note=ssn-${SSN}` }, `OK for ${req.headers.authorization} ${EMAIL}`);
      case '/reason-404':
        return send(404, { errors: [{ status: '404', title: 'Not Found' }] }, undefined, `Not Found: ${EMAIL}`);
      case '/echo':
        return send(200, session(req.headers.authorization ?? req.headers['x-session'] ?? ''));
      case '/echo-inner':
        return send(200, session(/token="([^"]+)"/.exec(req.headers['x-key'] ?? '')?.[1] ?? ''));
      case '/bad-location':
        return send(302, null, { Location: 'http://[::1' });
      case '/ssn-as-age':
        return send(200, { data: { type: 'user', id: '1', attributes: { name: 'x', age: SSN } } });
      default:
        return send(200, user);
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { origin: `http://127.0.0.1:${server.address().port}`, log, close: () => new Promise((resolve) => server.close(resolve)) };
}

const post = (holodeck, route, body, origin) =>
  fetch(`${holodeck.origin}/${route}?__xTestId=adversarial-direct&__xTestRequestNumber=0`, {
    method: 'POST',
    headers: origin === undefined ? {} : { Origin: origin },
    body: JSON.stringify(body),
  });

async function record(holodeck, testId, options, requests) {
  removeFixtures(testId);
  const t = createTest(holodeck, testId);
  startRelay(t.context, options);
  try {
    const results = [];
    for (const request of requests) {
      results.push((await t.request(request)).content);
    }
    return results;
  } finally {
    t.end();
  }
}

/** The message of the rejection, for an assertion on what it holds. */
const failure = (promise) =>
  promise.then(
    () => assert.fail('the request passed'),
    (e) => e.message
  );

describe('adversarial review: the server', () => {
  let api;
  let holodeck;
  before(async () => {
    api = await startHostile();
    holodeck = await launchHolodeck({ relay: { target: api.origin, headers: { Authorization: `Bearer ${TOKEN}` } } });
  });
  after(async () => {
    holodeck.endProgram();
    await api.close();
  });
  const guard = new Router((r) => {
    r.GET('/reason', { protocols: protocol({ response: userDocument }) });
    r.GET('/reason-404', { protocols: protocol({ response: v.object({ errors: v.array(v.object({ status: v.string(), title: v.string() })) }) }) });
    r.GET('/echo', { protocols: protocol({ response: sessionDocument }) });
    r.GET('/anything', { protocols: protocol({ response: userDocument }) });
    r.POST('/anything', { protocols: protocol({ response: userDocument }) });
  });

  test('the reason phrase and the Content-Type parameters of the upstream do not reach a fixture', async () => {
    await record(holodeck, 'adversarial-reason', { router: guard }, [{ url: '/reason' }]);
    await assert.rejects(record(holodeck, 'adversarial-reason-404', { router: guard }, [{ url: '/reason-404' }]), { status: 404 });

    const [ok] = readFixtures('adversarial-reason');
    assert.equal(ok.meta.statusText, 'OK');
    assert.equal(ok.meta.headers['Content-Type'], JSON_API);
    assert.equal(readFixtures('adversarial-reason-404')[0].meta.statusText, 'Not Found');
    const committed = readCommittedText('adversarial-reason') + readCommittedText('adversarial-reason-404');
    for (const value of [TOKEN, EMAIL, SSN]) {
      assert.equal(committed.includes(value), false, value);
    }
    removeFixtures('adversarial-reason');
    removeFixtures('adversarial-reason-404');
  });

  test('the record route reads the status text for a credential, and writes its own text for a relayed fixture', async () => {
    const payload = { url: 'api/x', method: 'GET', status: 200, statusText: `OK ${TOKEN}`, headers: {}, body: null, response: { data: null } };
    const refused = await post(holodeck, '__record', payload);
    assert.equal(refused.status, 422);
    assert.equal((await refused.text()).includes(TOKEN), false);

    const written = await post(holodeck, '__record', { ...payload, source: 'relay', headers: { 'Content-Type': `${JSON_API}; note=${TOKEN}` } });
    assert.equal(written.status, 201);
    const [fixture] = readFixtures('adversarial-direct');
    assert.equal(fixture.meta.statusText, 'OK');
    assert.equal(fixture.meta.headers['Content-Type'], JSON_API);
    assert.equal(readCommittedText('adversarial-direct').includes(TOKEN), false);
    removeFixtures('adversarial-direct');
  });

  test('each method override header counts, and one value that names a write makes a mutation', async () => {
    const before = api.log.length;
    const cases = [
      ['POST', { 'X-HTTP-Method-Override': 'DELETE', 'Http-Method-Override': 'QUERY' }],
      ['POST', { 'Http-Method-Override': 'DELETE', 'X-HTTP-Method-Override': 'QUERY' }],
      ['GET', { 'X-HTTP-Method-Override': 'DELETE', 'Http-Method-Override': 'GET' }],
      ['GET', { 'X-HTTP-Method': 'DELETE' }],
      ['GET', { 'X-Method-Override': 'DELETE' }],
      ['POST', { 'X-HTTP-Method': 'MERGE' }],
      ['POST', { 'X-HTTP-Method-Override': 'QUERY, DELETE' }],
    ];
    for (const [method, headers] of cases) {
      const response = await post(holodeck, '__relay', { method, url: '/anything', headers, body: null });
      assert.equal(response.status, 405, JSON.stringify(headers));
      assert.equal((await response.json()).errors[0].code, 'RELAY_MUTATION_REFUSED');
    }
    // the client applies the same rule, so a capture closes its seed at the same request
    const message = await failure(
      record(holodeck, 'adversarial-override', { router: guard }, [
        { url: '/anything', method: 'POST', headers: { 'X-HTTP-Method-Override': 'DELETE', 'Http-Method-Override': 'QUERY' } },
      ])
    );
    assert.match(message, /because it is a mutation/);
    assert.equal(api.log.length, before, 'nothing reached the upstream');

    // the one form that WarpDrive teaches still passes, in each header
    for (const name of ['X-HTTP-Method-Override', 'Http-Method-Override']) {
      const response = await post(holodeck, '__relay', { method: 'POST', url: '/anything', headers: { [name]: 'query' }, body: '{}' });
      assert.equal(response.status, 200, name);
    }
  });

  test('the relay forwards no header of the connection and no forwarding header', async () => {
    const response = await post(holodeck, '__relay', {
      method: 'GET',
      url: '/anything',
      headers: {
        Connection: 'X-Hop, keep-alive',
        'X-Hop': 'named-by-connection',
        'Proxy-Connection': 'keep-alive',
        Forwarded: 'host=evil.example',
        'X-Forwarded-Host': 'evil.example',
        'X-Forwarded-For': '203.0.113.9',
        'X-Custom': 'kept',
      },
    });
    assert.equal(response.status, 200);
    const received = api.log.at(-1).headers;
    for (const name of ['x-hop', 'proxy-connection', 'forwarded', 'x-forwarded-host', 'x-forwarded-for']) {
      assert.equal(received[name], undefined, name);
    }
    assert.equal(received['x-custom'], 'kept');
    assert.equal(received.authorization, `Bearer ${TOKEN}`);
  });

  test('a refusal does not print the credential that it refused', async () => {
    const message = await failure(
      record(holodeck, 'adversarial-url', { router: guard }, [{ url: `/anything?api_key=${TOKEN}` }])
    );
    assert.match(message, /Holodeck failed to record GET anything \(422/);
    assert.match(message, /contains the value of the relay header "authorization"/);
    assert.equal(message.includes(TOKEN), false, message);
    assert.deepEqual(readFixtures('adversarial-url'), []);

    const refused = await post(holodeck, '__relay', { method: 'DELETE', url: `/anything?api_key=${TOKEN}`, headers: {} });
    assert.equal(refused.status, 405);
    const text = await refused.text();
    assert.equal(text.includes(TOKEN), false);
    assert.match(text, /api_key=\[redacted\]/);
  });

  test('a redirect to a location that is not a URL is a refusal of the relay', async () => {
    const response = await post(holodeck, '__relay', { method: 'GET', url: '/bad-location', headers: {} });
    assert.equal(response.status, 502);
    assert.equal((await response.json()).errors[0].code, 'RELAY_REDIRECT_REFUSED');
  });

  test('the page does not select the format of a capture, and a capture is data', async () => {
    const file = (extension) => path.join(GENERATED, `adversarial-format.${extension}`);
    const written = await post(holodeck, '__generate', { name: 'adversarial-format', format: 'module', capture: { seed: [], behaviors: [] } });
    assert.equal(written.status, 201);
    assert.equal((await written.json()).data.id, 'holodeck/generated/adversarial-format.json');
    assert.equal(fs.existsSync(file('ts')), false);
    fs.rmSync(file('json'), { force: true });

    const injected = { method: "GET('/x', []);\n  globalThis.pwned = true;\n  r.GET", route: '/y', each: [] };
    for (const body of [
      { name: 'adversarial-format', capture: { seed: [], behaviors: [injected] } },
      { name: 'adversarial-format', capture: { seed: [], behaviors: [{ method: 'GET', route: 1, each: [] }] } },
      { name: 'a'.repeat(300), capture: { seed: [], behaviors: [] } },
    ]) {
      const response = await post(holodeck, '__generate', body);
      assert.equal(response.status, 400);
      assert.equal((await response.json()).errors[0].code, 'RELAY_BAD_CAPTURE');
    }
    assert.equal(fs.existsSync(file('json')), false);
  });

  test('on a server with a relay, the record route refuses a page that is not local', async () => {
    const payload = { url: 'api/x', method: 'GET', status: 200, statusText: 'OK', headers: {}, body: null, response: { data: null }, source: 'relay' };
    const response = await post(holodeck, '__record', payload, 'https://evil.example');
    assert.equal(response.status, 403);
    assert.equal((await response.json()).errors[0].code, 'RELAY_ORIGIN_REFUSED');
    assert.deepEqual(readFixtures('adversarial-direct'), []);
  });
});

describe('adversarial review: the launch', () => {
  let api;
  before(async () => (api = await startHostile()));
  after(() => api.close());
  const echo = new Router((r) => {
    r.GET('/echo', { protocols: protocol({ response: sessionDocument }) });
    r.GET('/echo-inner', { protocols: protocol({ response: sessionDocument }) });
  });

  test('a message about `relay.target` or a header does not print the value', async () => {
    for (const relayOptions of [
      { target: `https://user:${TOKEN}@api.example.com` },
      { target: `https://api.example.com/v1?api_key=${TOKEN}` },
      { target: `${TOKEN}@not a url` },
      { target: api.origin, headers: { Authorization: `Bearer ${TOKEN}\nmore` } },
      { target: api.origin, headers: { Authorization: `Bearer ${TOKEN}\u0000` } },
    ]) {
      const message = await failure(launchHolodeck({ relay: relayOptions }));
      assert.match(message, /^Holodeck: `relay\.(target|headers\["Authorization"\])`/);
      assert.equal(message.includes(TOKEN), false, message);
    }
  });

  test('the credential check finds each form of a configured value that the upstream echoes', async () => {
    for (const [headers, url, name] of [
      // a value that a file gives, with its line break
      [{ Authorization: `Bearer ${TOKEN}\n` }, '/echo', 'authorization'],
      [{ Authorization: `Bearer ${TOKEN} ` }, '/echo', 'authorization'],
      // a value with a quote, which JSON escapes
      [{ 'X-Session': 'sid="abcdef0123456789abcdef"' }, '/echo', 'x-session'],
      // a value with parameters: the upstream echoes the secret alone
      [{ 'X-Key': 'Token token="live_SECONDPASS_0123456789", realm="x"' }, '/echo-inner', 'x-key'],
    ]) {
      const holodeck = await launchHolodeck({ relay: { target: api.origin, headers } });
      try {
        const message = await failure(record(holodeck, 'adversarial-echo', { router: echo }, [{ url }]));
        assert.match(message, new RegExp(`contains the value of the relay header "${name}"`), JSON.stringify(headers));
        assert.deepEqual(readFixtures('adversarial-echo'), []);
      } finally {
        holodeck.endProgram();
      }
    }
  });

  test('the experiment options of the proof of concept need their flag', async () => {
    process.env.HOLODECK_RELAY_EXPERIMENT = '0';
    globalThis.__HOLODECK_RELAY_EXPERIMENT__ = false;
    try {
      const message = await failure(launchHolodeck({ relay: { target: api.origin, __experiment: { originCheck: 'off' } } }));
      assert.match(message, /`relay\.__experiment` is not a relay option/);

      const t = createTest({ origin: 'https://localhost:1' }, 'adversarial-experiment');
      assert.throws(
        () => startRelay(t.context, { router: echo, __experiment: { unguarded: 'relay' } }),
        /`__experiment` is not a relay option/
      );
      t.end();
    } finally {
      process.env.HOLODECK_RELAY_EXPERIMENT = '1';
      globalThis.__HOLODECK_RELAY_EXPERIMENT__ = true;
    }
  });
});

describe('adversarial review: safety protocols', () => {
  let api;
  let holodeck;
  before(async () => {
    api = await startHostile();
    holodeck = await launchHolodeck({ relay: { target: api.origin, headers: { Authorization: `Bearer ${TOKEN}` } } });
  });
  after(async () => {
    holodeck.endProgram();
    await api.close();
  });
  const query = { method: 'POST', headers: { 'X-HTTP-Method-Override': 'QUERY' } };

  test('a selector that returns no name fails the request before the upstream', async () => {
    const handler = {
      protocols: { search: protocol({ request: v.object({ q: v.string() }), response: userDocument }) },
      requestProtocol: () => undefined,
      responseProtocol: () => 'search',
    };
    const router = new Router((r) => r.POST('/anything', handler));
    const before = api.log.length;
    const message = await failure(
      record(holodeck, 'adversarial-selector', { router }, [{ url: '/anything', ...query, body: '{"password":"hunter2-real"}' }])
    );
    assert.match(message, /`requestProtocol` of the route handler for POST \/anything returned undefined, which is not one of its protocols: search\./);
    assert.equal(api.log.length, before);

    const second = { protocols: { found: protocol({ response: userDocument }) }, responseProtocol: () => 'constructor' };
    const answer = await failure(record(holodeck, 'adversarial-selector', { router: new Router((r) => r.GET('/anything', second)) }, [{ url: '/anything' }]));
    assert.match(answer, /`responseProtocol` of the route handler for GET \/anything returned "constructor", which is not one of its protocols: found\./);
    assert.deepEqual(readFixtures('adversarial-selector'), []);
  });

  test('an empty request body is `null` for a request schema', async () => {
    const router = new Router((r) => r.POST('/anything', { protocols: protocol({ request: v.null(), response: userDocument }) }));
    const [content] = await record(holodeck, 'adversarial-empty-body', { router }, [{ url: '/anything', ...query, body: '' }]);
    assert.deepEqual(content, user);
    removeFixtures('adversarial-empty-body');
  });

  test('a message of a schema library does not hold the value at the path of the issue', async () => {
    const aged = v.object({ data: v.object({ type: v.literal('user'), id: v.string(), attributes: v.object({ name: v.string(), age: v.number() }) }) });
    const literal = v.object({ data: v.object({ type: v.literal('session'), id: v.string(), attributes: v.object({ apiToken: v.literal('x') }) }) });
    const router = new Router((r) => {
      r.GET('/ssn-as-age', { protocols: protocol({ response: aged }) });
      r.GET('/echo', { protocols: protocol({ response: literal }) });
      r.POST('/anything', { protocols: protocol({ request: v.object({ pin: v.number() }), response: userDocument }) });
    });
    const response = await failure(record(holodeck, 'adversarial-issue', { router }, [{ url: '/ssn-as-age' }]));
    assert.match(response, /data\.attributes\.age: Invalid type: Expected number but received <value>/);
    assert.equal(response.includes(SSN), false);

    const echoed = await failure(record(holodeck, 'adversarial-issue', { router }, [{ url: '/echo' }]));
    assert.match(echoed, /data\.attributes\.apiToken: Invalid type: Expected "x" but received <value>/);
    assert.equal(echoed.includes(TOKEN), false);

    const request = await failure(
      record(holodeck, 'adversarial-issue', { router }, [{ url: '/anything', ...query, body: '{"pin":"4411-secret-pin"}' }])
    );
    assert.match(request, /pin: Invalid type: Expected number but received <value>/);
    assert.deepEqual(readFixtures('adversarial-issue'), []);
  });

  test('a sanitizer that returns no body fails with its route, and nothing is recorded', async () => {
    for (const [sanitize, what] of [
      [() => {}, 'undefined'],
      [() => 'text', 'a value that is not a JSON object'],
    ]) {
      const router = new Router((r) => r.GET('/anything', { protocols: protocol({ response: userDocument, sanitize }) }));
      const message = await failure(record(holodeck, 'adversarial-sanitize', { router }, [{ url: '/anything' }]));
      assert.equal(
        message,
        `Holodeck: \`sanitize\` of the route handler for GET /anything returned ${what} for GET /anything. Nothing was recorded. Return the body from \`sanitize\`.`
      );
    }
    assert.deepEqual(readFixtures('adversarial-sanitize'), []);
  });
});

describe('adversarial review: dynamic relay', () => {
  let world;
  let offline;
  before(async () => {
    world = await startWorld({ allowMutations: true });
    offline = await startWorld(null);
  });
  after(async () => {
    await world.close();
    await offline.close();
  });
  const captureFile = (name) => path.join(GENERATED, `${name}.json`);
  const outcome = async (t, request) => {
    try {
      return { status: 200, content: (await t.request(request)).content };
    } catch (e) {
      if (e.status === undefined) {
        throw e;
      }
      return { status: e.status, content: e.content };
    }
  };

  test('a read after the first mutation gets what the upstream holds', async () => {
    const requests = [
      { url: '/api/users/1' },
      { url: '/api/users/1', method: 'PATCH', body: JSON.stringify({ data: { type: 'user', id: '1', attributes: { firstName: 'Christopher' } } }) },
      { url: '/api/users/2' },
      { url: '/api/users' },
    ];
    removeFixtures('adversarial-read');
    fs.rmSync(captureFile('adversarial-read'), { force: true });
    const t = createTest(world.holodeck, 'adversarial-read');
    startRelay(t.context, { router: programRouter, capture: { name: 'adversarial-read', store: createStore } });
    const recorded = [];
    for (const request of requests) {
      recorded.push(await outcome(t, request));
    }
    t.end();

    assert.deepEqual(recorded.map((result) => result.status), [200, 200, 200, 200]);
    assert.equal(recorded[2].content.data.id, '2');
    assert.deepEqual(recorded[3].content.data.map((resource) => resource.id), ['1', '2']);

    const capture = JSON.parse(fs.readFileSync(captureFile('adversarial-read'), 'utf8'));
    assert.deepEqual(capture.seed.map((resource) => resource.id), ['1']);
    for (const entry of capture.behaviors.filter((behavior) => behavior.method === 'GET')) {
      for (const behavior of entry.each) {
        assert.equal(behavior.id, undefined, 'a read gets no id behavior');
      }
    }

    // the program from the capture gives the same answers with no upstream
    const scene = createProgram({
      name: 'adversarial read',
      store: createStore,
      router: programRouter,
      ...fromCapture(() => import(captureFile('adversarial-read'), { with: { type: 'json' } })),
    });
    removeFixtures('adversarial-read-program');
    const p = createTest(offline.holodeck, 'adversarial-read-program');
    startProgram(p.context, scene);
    const replayed = [];
    for (const request of requests) {
      replayed.push(await outcome(p, request));
    }
    p.end();
    assert.deepEqual(replayed, recorded);
    removeFixtures('adversarial-read');
    removeFixtures('adversarial-read-program');
    fs.rmSync(captureFile('adversarial-read'), { force: true });
  });

  test('a handler with no `request` function fails before a mutation reaches the upstream', async () => {
    const guardOnly = new Router((r) => r.POST('/api/users', { protocols: protocol({ response: v.object({ data: v.any() }) }) }));
    const before = world.upstream.log.length;
    removeFixtures('adversarial-no-request');
    const t = createTest(world.holodeck, 'adversarial-no-request');
    startRelay(t.context, { router: guardOnly, capture: { name: 'adversarial-no-request', store: createStore } });
    const message = await failure(
      t.request({ url: '/api/users', method: 'POST', body: JSON.stringify({ data: { type: 'user', attributes: { firstName: 'Mallory' } } }) })
    );
    t.end();
    assert.match(message, /has no "request" function, so this relay cannot answer POST \/api\/users\. Nothing was sent to the upstream\./);
    assert.equal(world.upstream.log.length, before);
    assert.equal(fs.existsSync(captureFile('adversarial-no-request')), false);
  });

  test('a capture gives the ids of each type, so a handler that mints another type first gets the ids of the upstream', async () => {
    // the upstream creates user 3 and its first pet 7, and answers with both
    const api = http.createServer((req, res) => {
      req.resume();
      res.writeHead(201, { 'Content-Type': JSON_API });
      res.end(
        JSON.stringify({
          data: { type: 'user', id: '3', attributes: { name: 'Rey' } },
          included: [{ type: 'pet', id: '7', attributes: { name: 'Rex' } }],
        })
      );
    });
    await new Promise((resolve) => api.listen(0, '127.0.0.1', resolve));
    const holodeck = await launchHolodeck({
      relay: { target: `http://127.0.0.1:${api.address().port}`, headers: { Authorization: `Bearer ${TOKEN}` }, allowMutations: true },
    });
    const TestStore = useRecommendedStore({
      handlers: [],
      cache: JSONAPICache,
      schemas: ['user', 'pet'].map((type) => withDefaults({ type, fields: [{ name: 'name', kind: 'field' }] })),
    });
    const resource = (type) => v.object({ type: v.literal(type), id: v.string(), attributes: v.object({ name: v.string() }) });
    const router = new Router((r) =>
      r.POST('/api/users', {
        request(ctx) {
          // a hand-written handler: it creates the pet, then the user
          const petId = ctx.mintId('pet');
          ctx.push({ type: 'pet', id: petId, attributes: { name: 'Rex' } });
          const id = ctx.mintId('user');
          ctx.push({ type: 'user', id, attributes: ctx.bodyResource().attributes });
          return { body: { data: ctx.find('user', id), included: [ctx.find('pet', petId)] } };
        },
        protocols: protocol({ response: v.object({ data: resource('user'), included: v.array(resource('pet')) }) }),
      })
    );
    fs.rmSync(captureFile('adversarial-typed-ids'), { force: true });
    removeFixtures('adversarial-typed-ids');
    const t = createTest(holodeck, 'adversarial-typed-ids');
    startRelay(t.context, { router, capture: { name: 'adversarial-typed-ids', store: () => new TestStore() } });
    try {
      const { content } = await t.request({ url: '/api/users', method: 'POST', body: JSON.stringify({ data: { type: 'user', attributes: { name: 'Rey' } } }) });
      assert.equal(content.data.id, '3');
      assert.equal(content.included[0].id, '7');
      const [entry] = JSON.parse(fs.readFileSync(captureFile('adversarial-typed-ids'), 'utf8')).behaviors;
      assert.deepEqual(entry.each[0].id, { user: '3', pet: '7' });
    } finally {
      t.end();
      holodeck.endProgram();
      await new Promise((resolve) => api.close(resolve));
      removeFixtures('adversarial-typed-ids');
      fs.rmSync(captureFile('adversarial-typed-ids'), { force: true });
    }
  });

  test('a page that met a server with no relay relays when the server launches again with one', async () => {
    const first = await launchHolodeck();
    const port = new URL(first.origin).port;
    const t = createTest(first, 'adversarial-relaunch');
    startRelay(t.context, { router: sharedRouter });
    await assert.rejects(t.request({ url: '/api/users/1' }));
    t.end();
    first.endProgram();
    await new Promise((resolve) => setTimeout(resolve, 300));

    const upstream = await startUpstream({ token: TOKEN });
    const second = await launchHolodeck({ port: Number(port), relay: { target: upstream.origin, headers: { Authorization: `Bearer ${TOKEN}` } } });
    try {
      removeFixtures('adversarial-relaunch');
      const u = createTest(second, 'adversarial-relaunch');
      startRelay(u.context, { router: sharedRouter });
      await u.request({ url: '/api/users/1' });
      u.end();
      assert.equal(upstream.log.length, 1, 'the request went to the upstream');
      assert.equal(readFixtures('adversarial-relaunch').length, 1);
    } finally {
      second.endProgram();
      await upstream.close();
      removeFixtures('adversarial-relaunch');
    }
  });

  test('one test owns a capture name', () => {
    const first = createTest(world.holodeck, 'adversarial-owner-a');
    startRelay(first.context, { router: programRouter, capture: { name: 'adversarial-owner', store: createStore } });
    first.end();
    const second = createTest(world.holodeck, 'adversarial-owner-b');
    assert.throws(
      () => startRelay(second.context, { router: programRouter, capture: { name: 'adversarial-owner', store: createStore } }),
      /another test of this run already uses the capture name "adversarial-owner"/
    );
    second.end();
  });
});
