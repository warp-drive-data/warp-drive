/**
 * Static relay: the Phase 2 gate of the RFC, against the real holodeck server
 * and a local upstream API.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';

import {
  CACHE_ROOT,
  createTest,
  mock,
  readCommittedText,
  readFixtures,
  relay,
  removeFixtures,
  program,
} from '../harness/holodeck.mjs';
import { leakySessionHandler, router, userDocument } from '../harness/routes.mjs';
import { REAL, UPSTREAM_HEADERS } from '../harness/upstream.mjs';
import { postRelay, startWorld, TOKEN } from '../harness/world.mjs';

const { startRelay } = relay;
const { Router } = program;

/** Records one relayed test and returns what each request resolved to. */
async function record(world, testId, options, requests) {
  removeFixtures(testId);
  const t = createTest(world.holodeck, testId);
  startRelay(t.context, options);
  try {
    const results = [];
    for (const request of requests) {
      results.push(await t.request(request));
    }
    return results;
  } finally {
    t.end();
  }
}

async function replay(world, testId, options, requests) {
  const t = createTest(world.holodeck, testId, { recording: false });
  startRelay(t.context, options);
  try {
    const results = [];
    for (const request of requests) {
      results.push(await t.request(request));
    }
    return results;
  } finally {
    t.end();
  }
}

describe('record and replay', () => {
  let world;
  before(async () => (world = await startWorld()));
  after(() => world.close());

  test('a relayed GET records a sanitized fixture, and replays with the upstream stopped', async () => {
    const requests = [{ url: '/api/users/1' }];
    const [recorded] = await record(world, 'relay-get', { router }, requests);

    assert.equal(recorded.content.data.attributes.email, 'user-1@example.com', 'the test sees the sanitized body');
    const [fixture] = readFixtures('relay-get');
    assert.equal(fixture.meta.source, 'relay');
    assert.equal(fixture.dir, 'GET::api_users_1::0');
    assert.deepEqual(fixture.body, recorded.content, 'the fixture is what the test received');

    await world.upstream.close();
    const seen = world.upstream.log.length;
    const [replayed] = await replay(world, 'relay-get', { router }, requests);

    assert.deepEqual(replayed.content, recorded.content);
    assert.equal(world.upstream.log.length, seen, 'replay did not contact the upstream');
  });
});

describe('the threat model', () => {
  let world;
  before(async () => (world = await startWorld()));
  after(() => world.close());

  const requests = [{ url: '/api/users/1' }, { url: '/api/users' }, { url: '/api/users/404' }];

  // what must never be committed
  const credentials = [TOKEN, 'Bearer'];
  const upstreamHeaders = [...Object.keys(UPSTREAM_HEADERS), ...Object.values(UPSTREAM_HEADERS), 'X-Echo-Authorization'];
  const productionData = [REAL.email, REAL.passwordHash, REAL.ssn, 'real-company.example'];

  const found = (text, needles) => needles.filter((needle) => text.toLowerCase().includes(needle.toLowerCase()));

  test('no upstream header except Content-Type and no unsanitized body reaches a fixture', async () => {
    await record(world, 'threat-model', { router }, requests).catch((e) => {
      // the third request is a 404, which rejects after its fixture is written
      assert.equal(e.status, 404);
    });
    await record(world, 'threat-model', { router }, requests.slice(0, 2));
    const t = createTest(world.holodeck, 'threat-model-404');
    removeFixtures('threat-model-404');
    startRelay(t.context, { router });
    await assert.rejects(t.request({ url: '/api/users/404' }), { status: 404 });
    t.end();

    const committed = readCommittedText('threat-model') + readCommittedText('threat-model-404');
    assert.equal(readFixtures('threat-model').length, 2);
    assert.equal(readFixtures('threat-model-404').length, 1);

    assert.deepEqual(found(committed, credentials), [], 'no credential');
    assert.deepEqual(found(committed, upstreamHeaders), [], 'no upstream header name or value');
    assert.deepEqual(found(committed, productionData), [], 'no production data');

    for (const fixture of [...readFixtures('threat-model'), ...readFixtures('threat-model-404')]) {
      assert.deepEqual(
        Object.keys(fixture.meta.headers),
        ['Content-Type', 'Content-Encoding', 'Cache-Control', 'Content-Length'],
        'Content-Type from the upstream, and the three headers the server computes for every fixture'
      );
      assert.equal(fixture.meta.source, 'relay');
    }
  });

  test('the same scan finds the data when a route is relayed without a guard', async () => {
    // The control for the test above: it proves that the scan can fail.
    await record(world, 'threat-model-control', { router: new Router(() => {}), allowUnguarded: true }, requests.slice(0, 2));
    const committed = readCommittedText('threat-model-control');
    removeFixtures('threat-model-control');

    assert.deepEqual(found(committed, productionData), productionData, 'unguarded, the production data is recorded');
    assert.deepEqual(found(committed, credentials), [], 'the credential stays on the server in every case');
    assert.deepEqual(found(committed, upstreamHeaders), [], 'the headers stop at the server in every case');
  });

  test('the upstream headers do not reach the browser', async () => {
    const response = await postRelay(world.holodeck, { method: 'GET', url: '/api/users/1', headers: {} });
    const described = await response.json();

    assert.deepEqual(Object.keys(described), ['status', 'statusText', 'headers', 'body']);
    assert.deepEqual(described.headers, { 'Content-Type': 'application/vnd.api+json' });
    for (const name of [...Object.keys(UPSTREAM_HEADERS), 'X-Echo-Authorization']) {
      assert.equal(response.headers.get(name), null, `${name} is not a header of the relay's own response`);
    }
  });

  test('a fixture that contains the credential is refused by the server', async () => {
    const leaky = new Router((r) => r.GET('/api/me', () => leakySessionHandler));
    removeFixtures('credential-echo');
    await assert.rejects(record(world, 'credential-echo', { router: leaky }, [{ url: '/api/me' }]), (e) => {
      assert.match(e.message, /contains the value of the relay header "authorization", so it was not written/);
      assert.match(e.message, /Remove the value in `sanitize`/);
      assert.equal(e.message.includes(TOKEN), false, 'the error does not print the credential');
      return true;
    });
    assert.deepEqual(readFixtures('credential-echo'), [], 'nothing was written');

    // even with every client-side check off
    await assert.rejects(
      record(world, 'credential-echo', { router: new Router(() => {}), allowUnguarded: true }, [{ url: '/api/me' }]),
      /was not written/
    );
    assert.deepEqual(readFixtures('credential-echo'), []);

    // with a sanitizer that replaces the token, the fixture is written
    const [recorded] = await record(world, 'credential-echo', { router }, [{ url: '/api/me' }]);
    assert.equal(recorded.content.data.attributes.apiToken, 'tok_test_placeholder');
  });

  test('the launch banner does not print the credential', () => {
    assert.match(world.holodeck.banner, /"Authorization":"\[redacted\]"/);
    assert.equal(world.holodeck.banner.includes(TOKEN), false);
  });
});

describe('one upstream only', () => {
  let world;
  before(async () => (world = await startWorld()));
  after(() => world.close());

  test('the relay refuses every url that does not resolve to the target', async () => {
    const thief = new URL(world.thief.origin);
    const urls = [
      `${world.thief.origin}/steal`,
      `//${thief.host}/steal`,
      `/\\${thief.host}/steal`,
      `\\\\${thief.host}/steal`,
      `http://127.0.0.1@${thief.host}/steal`,
      `https://example.com/steal`,
    ];
    for (const url of urls) {
      const response = await postRelay(world.holodeck, { method: 'GET', url, headers: {} });
      const { errors } = await response.json();
      assert.equal(response.status, 400, url);
      assert.equal(errors[0].code, 'RELAY_TARGET_REFUSED', url);
    }
    assert.deepEqual(world.thief.log, [], 'nothing reached the other server');
    assert.deepEqual(world.upstream.log, [], 'nothing reached the upstream');
  });

  test('the relay does not follow a redirect that leaves the target', async () => {
    const response = await postRelay(world.holodeck, { method: 'GET', url: '/api/redirect-out', headers: {} });
    const { errors } = await response.json();

    assert.equal(response.status, 502);
    assert.equal(errors[0].code, 'RELAY_REDIRECT_REFUSED');
    assert.deepEqual(world.thief.log, [], 'the credential did not travel with the redirect');
  });

  test('the relay follows a redirect inside the target', async () => {
    const [recorded] = await record(world, 'redirect-inside', { router }, [{ url: '/api/old-users/1' }]);
    assert.equal(recorded.content.data.id, '1');
    assert.equal(readFixtures('redirect-inside')[0].dir, 'GET::api_old-users_1::0', 'keyed on the url the test requested');
  });

  test('the configured headers win, and the test headers are forwarded', async () => {
    await record(world, 'request-headers', { router }, [
      {
        url: '/api/users/1',
        headers: { Authorization: 'Bearer from-the-browser', 'X-Client-Version': '7', Accept: 'application/vnd.api+json' },
      },
    ]);
    const { headers } = world.upstream.log.at(-1);
    assert.equal(headers.authorization, `Bearer ${TOKEN}`);
    assert.equal(headers['x-client-version'], '7');
    assert.equal(headers.accept, 'application/vnd.api+json');
    assert.equal(readCommittedText('request-headers').includes('X-Client-Version'), false, 'request headers are not recorded');
  });
});

describe('the page that asks', () => {
  const ask = (holodeck, origin, path = '__relay', body = { method: 'GET', url: '/api/users/1', headers: {} }) =>
    fetch(`${holodeck.origin}/${path}?__xTestId=direct&__xTestRequestNumber=0`, {
      method: 'POST',
      headers: origin === undefined ? {} : { Origin: origin },
      body: JSON.stringify(body),
    });

  test('the relay refuses a page of another origin, and sends nothing to the upstream', async () => {
    const world = await startWorld();
    try {
      for (const origin of ['https://evil.example', 'https://localhost.evil.example', 'null']) {
        const response = await ask(world.holodeck, origin);
        assert.equal(response.status, 403, origin);
        const { errors } = await response.json();
        assert.equal(errors[0].code, 'RELAY_ORIGIN_REFUSED', origin);
        assert.match(errors[0].detail, /It answers a page on localhost, 127\.0\.0\.1, \[::1\], a name that ends in \.localhost, and the hostname of the holodeck server/);
      }
      assert.deepEqual(world.upstream.log, []);

      const capture = await ask(world.holodeck, 'https://evil.example', '__generate', {
        name: 'from-another-origin',
        capture: { seed: [], behaviors: [] },
      });
      assert.equal(capture.status, 403);
      assert.equal(fs.existsSync(new URL('../holodeck/generated/from-another-origin.json', import.meta.url)), false);
    } finally {
      await world.close();
    }
  });

  test('with no `relay.origins`, the relay answers a local page', async () => {
    const world = await startWorld();
    try {
      for (const origin of ['https://localhost:4200', 'http://127.0.0.1:7357', 'http://[::1]:7357', 'https://my-app.localhost', undefined]) {
        const response = await ask(world.holodeck, origin);
        assert.equal(response.status, 200, String(origin));
      }
      // the list of the RFC is exact: another loopback address is not in it
      for (const origin of ['http://127.0.0.2:4200', 'http://[::ffff:127.0.0.1]:4200', 'http://0.0.0.0:4200', 'https://localhost.']) {
        assert.equal((await ask(world.holodeck, origin)).status, 403, origin);
      }
    } finally {
      await world.close();
    }
  });

  test('with `relay.origins`, the relay answers only a page in the list', async () => {
    const world = await startWorld({ origins: ['https://app.test:4200', 'https://localhost:7357'] });
    try {
      for (const origin of ['https://app.test:4200', 'https://localhost:7357', undefined]) {
        assert.equal((await ask(world.holodeck, origin)).status, 200, String(origin));
      }
      const before = world.upstream.log.length;
      // the dev server of another project on this machine is refused
      for (const origin of ['https://localhost:3999', 'https://app.localhost:8443', 'https://app.test:4201', 'https://evil.example']) {
        const response = await ask(world.holodeck, origin);
        assert.equal(response.status, 403, origin);
        assert.match((await response.json()).errors[0].detail, /It answers only a page whose origin is in `relay\.origins`/);
      }
      assert.equal(world.upstream.log.length, before);
    } finally {
      await world.close();
    }
  });
});

describe('mutations', () => {
  const body = JSON.stringify({ data: { type: 'user', id: '2', attributes: { firstName: 'Wes' } } });
  const patch = { url: '/api/users/2', method: 'PATCH', body, headers: { 'Content-Type': 'application/vnd.api+json' } };

  test('a mutation is refused by default and does not reach the upstream', async () => {
    const world = await startWorld();
    try {
      await assert.rejects(record(world, 'mutation-refused', { router }, [patch]), {
        message:
          'Holodeck: The relay refused PATCH /api/users/2 because it is a mutation. Launch the server with `relay.allowMutations: true` to record mutations against the upstream.',
      });
      assert.deepEqual(world.upstream.log, []);
      assert.deepEqual(readFixtures('mutation-refused'), []);

      for (const method of ['POST', 'PUT', 'DELETE']) {
        const response = await postRelay(world.holodeck, { method, url: '/api/users/2', headers: {}, body });
        assert.equal(response.status, 405, method);
      }
      assert.deepEqual(world.upstream.log, []);
    } finally {
      await world.close();
    }
  });

  test('a POST that carries a QUERY method override is not a mutation', async () => {
    const world = await startWorld();
    try {
      const search = {
        url: '/api/users/search',
        method: 'POST',
        headers: { 'X-HTTP-Method-Override': 'QUERY' },
        body: JSON.stringify({ filter: { lastName: 'Thoburn' } }),
      };
      const [recorded] = await record(world, 'query-over-post', { router }, [search]);
      assert.equal(recorded.content.data.length, 2);

      const [replayed] = await replay(world, 'query-over-post', { router }, [search]);
      assert.deepEqual(replayed.content, recorded.content);
    } finally {
      await world.close();
    }
  });

  test('a method override header that names a write makes a GET a mutation', async () => {
    const world = await startWorld();
    try {
      for (const name of ['X-HTTP-Method-Override', 'Http-Method-Override']) {
        const response = await postRelay(world.holodeck, {
          method: 'GET',
          url: '/api/users/2',
          headers: { [name]: 'DELETE' },
        });
        assert.equal(response.status, 405, name);
        assert.equal((await response.json()).errors[0].code, 'RELAY_MUTATION_REFUSED');
      }
      assert.deepEqual(world.upstream.log, []);
    } finally {
      await world.close();
    }
  });

  test('with allowMutations, a PATCH is recorded with no request text and replays', async () => {
    const world = await startWorld({ allowMutations: true });
    try {
      const [recorded] = await record(world, 'mutation-allowed', { router }, [patch]);
      assert.equal(recorded.content.data.attributes.firstName, 'Wes');
      const [fixture] = readFixtures('mutation-allowed');
      assert.equal('requestBody' in fixture.meta, false, 'a relayed fixture does not store the request text');
      assert.equal(readCommittedText('mutation-allowed').includes('"firstName":"Wes"}'), false);

      await world.upstream.close();
      const [replayed] = await replay(world, 'mutation-allowed', { router }, [patch]);
      assert.deepEqual(replayed.content, recorded.content);
    } finally {
      await world.close();
    }
  });

  test('a request that fails its request schema does not reach the upstream', async () => {
    const world = await startWorld({ allowMutations: true });
    try {
      const bad = { ...patch, body: JSON.stringify({ data: { type: 'user', id: '2', attributes: { firstName: 7 } } }) };
      await assert.rejects(record(world, 'request-schema', { router }, [bad]), (e) => {
        assert.match(e.message, /the request PATCH \/api\/users\/2 failed its safety protocol and was not sent/);
        assert.match(e.message, /data\.attributes\.firstName: /);
        return true;
      });
      assert.deepEqual(world.upstream.log, []);
      assert.deepEqual(readFixtures('request-schema'), []);
    } finally {
      await world.close();
    }
  });
});

describe('guards', () => {
  let world;
  before(async () => (world = await startWorld()));
  after(() => world.close());

  test('a request with no route fails, and nothing reaches the upstream', async () => {
    await assert.rejects(record(world, 'unguarded', { router: new Router(() => {}) }, [{ url: '/api/users/1' }]), {
      message:
        'Holodeck: GET /api/users/1 has no route in this relay, so nothing was sent to the upstream. Add the route to the router with a handler that declares `protocols`, or pass `allowUnguarded: true` to startRelay.',
    });
    assert.deepEqual(world.upstream.log, []);
    assert.deepEqual(readFixtures('unguarded'), []);
  });

  test('a route whose handler has no response schema fails the same way', async () => {
    // a route handler of a program, with no protocols yet
    const bare = new Router((r) =>
      r.GET('/api/users/:id', () => ({ request: (ctx) => ({ body: { data: ctx.find('user', ctx.params.id) } }) }))
    );
    await assert.rejects(record(world, 'unguarded', { router: bare }, [{ url: '/api/users/1' }]), {
      message:
        'Holodeck: GET /api/users/1 has no safety protocol in this relay, so nothing was sent to the upstream. Add `protocols` with a `response` schema to the route handler for GET /api/users/:id, or pass `allowUnguarded: true` to startRelay.',
    });
    assert.deepEqual(world.upstream.log, []);
  });

  test('a response that fails its schema is not recorded', async () => {
    // the list route guarded with the single-user schema
    const wrong = new Router((r) => r.GET('/api/users', () => ({ protocols: { response: userDocument } })));
    await assert.rejects(record(world, 'response-schema', { router: wrong }, [{ url: '/api/users' }]), (e) => {
      assert.match(e.message, /the response to GET \/api\/users \(status 200\) failed its safety protocol and was not recorded/);
      assert.match(e.message, /\n {2}data\.type: /);
      return true;
    });
    assert.deepEqual(readFixtures('response-schema'), []);
  });

  test('named protocols guard one route with two shapes', async () => {
    const t = createTest(world.holodeck, 'named-protocols');
    removeFixtures('named-protocols');
    startRelay(t.context, { router });
    const found = await t.request({ url: '/api/users/2' });
    await assert.rejects(t.request({ url: '/api/users/404' }), { status: 404 });
    t.end();

    assert.equal(found.content.data.attributes.email, 'user-2@example.com');
    const [, missing] = readFixtures('named-protocols');
    assert.equal(missing.meta.status, 404);
    assert.equal(missing.body.errors[0].title, 'Not Found');
  });

  test('named protocols guard a request only if each of them has a response schema', async () => {
    const handler = {
      protocols: { found: { response: userDocument }, missing: {} },
      responseProtocol: (request, response) => (response.status === 404 ? 'missing' : 'found'),
    };
    const partial = new Router((r) => r.GET('/api/users/:id', () => handler));
    const before = world.upstream.log.length;
    await assert.rejects(
      record(world, 'named-protocols-partial', { router: partial }, [{ url: '/api/users/1' }]),
      /GET \/api\/users\/1 has no safety protocol in this relay, so nothing was sent to the upstream/
    );
    assert.equal(world.upstream.log.length, before);
    assert.deepEqual(readFixtures('named-protocols-partial'), []);
  });

  test('a handler with named protocols and no selector fails when it is first used', async () => {
    const handler = { protocols: { found: {}, missing: {} } };
    const broken = new Router((r) => r.GET('/api/users/:id', () => handler));
    await assert.rejects(
      record(world, 'named-protocols-broken', { router: broken }, [{ url: '/api/users/1' }]),
      /declares named protocols without `responseProtocol`/
    );
  });

  test('a protocol member with a wrong shape fails when the handler is first used', async () => {
    const cases = [
      [{ protocols: 1 }, /declares `protocols` that is not an object/],
      [{ protocols: {} }, /declares `protocols` with no member/],
      [{ protocols: { response: {} } }, /names a protocol "response"/],
      [{ protocols: { response: userDocument, sanitize: 'no' } }, /the `sanitize` of the protocol of the route handler for GET \/api\/users\/:id is not a function/],
      [{ protocols: { response: userDocument, request: { '~standard': {} } } }, /the `request` of the protocol of the route handler for GET \/api\/users\/:id is not a Standard Schema/],
      [{ protocols: { found: 1 }, responseProtocol: () => 'found' }, /the protocol "found" of the route handler for GET \/api\/users\/:id is not an object/],
      [{ protocols: { found: { response: 1 } }, responseProtocol: () => 'found' }, /the `response` of the protocol "found" of the route handler for GET \/api\/users\/:id is not a Standard Schema/],
      [{ protocols: { found: { response: userDocument } }, responseProtocol: 'found' }, /has a `responseProtocol` that is not a function/],
      [{ request: () => ({ body: null }), requestProtocol: () => 'found' }, /declares `requestProtocol` without named protocols/],
      [{ protocols: { response: userDocument }, responseProtocol: () => 'found' }, /declares `responseProtocol` with one protocol, so it never runs/],
    ];
    const before = world.upstream.log.length;
    for (const [handler, message] of cases) {
      const broken = new Router((r) => r.GET('/api/users/:id', () => handler));
      await assert.rejects(record(world, 'protocol-shapes', { router: broken }, [{ url: '/api/users/1' }]), message);
    }
    assert.equal(world.upstream.log.length, before, 'the upstream received no request');
    assert.deepEqual(readFixtures('protocol-shapes'), []);
  });

  test('a body that is not JSON is refused with its reason', async () => {
    await assert.rejects(
      record(world, 'not-json', { router }, [{ url: '/api/report.csv' }]),
      /answered GET \/api\/report\.csv with status 200 and the media type "text\/csv"\. Holodeck stores JSON bodies only, so nothing was recorded\./
    );
    await assert.rejects(record(world, 'not-json', { router }, [{ url: '/api/gateway-error' }]), /status 502 and the media type "text\/html"/);
    assert.deepEqual(readFixtures('not-json'), []);
  });
});

describe('overrides and counters', () => {
  let world;
  before(async () => (world = await startWorld()));
  after(() => world.close());

  const override = () => ({ data: { type: 'user', id: '1', attributes: { firstName: 'Mock', lastName: 'Mock', email: 'm@example.com' } } });

  async function run(recording) {
    const t = createTest(world.holodeck, 'override', { recording });
    startRelay(t.context, { router });
    await mock.GET(t.context, 'api/users/1', override);
    const first = await t.request({ url: '/api/users/1' });
    const second = await t.request({ url: '/api/users/1' });
    t.end(); // runs the unused-mock check
    return [first.content.data.attributes.firstName, second.content.data.attributes.firstName];
  }

  test('a mock answers its request, the relay answers the next, in record and in replay', async () => {
    removeFixtures('override');
    assert.deepEqual(await run(true), ['Mock', 'Chris']);
    assert.equal(world.upstream.log.length, 1, 'the relay forwarded the second request only');

    const [mocked, relayed] = readFixtures('override');
    assert.deepEqual(Object.keys(mocked.meta), ['url', 'status', 'statusText', 'headers', 'method', 'requestBody']);
    assert.equal('source' in mocked.meta, false, 'a mock fixture has the fields it has today');
    assert.equal(relayed.meta.source, 'relay');

    assert.deepEqual(await run(false), ['Mock', 'Chris']);
    assert.equal(world.upstream.log.length, 1, 'replay forwarded nothing');
  });

  test('a mock that no request reached still fails the test', () => {
    const t = createTest(world.holodeck, 'override-unused', { recording: false });
    startRelay(t.context, { router });
    return mock.GET(t.context, 'api/users/1', override).then(() => {
      assert.throws(() => t.end(), /this test declared mocks it never requested/);
    });
  });

  test('two tests that relay at the same time keep their own fixtures', async () => {
    const [a, b] = await Promise.all([
      record(world, 'concurrent-a', { router }, [{ url: '/api/users/1' }]),
      record(world, 'concurrent-b', { router }, [{ url: '/api/users/2' }]),
    ]);
    assert.equal(a[0].content.data.id, '1');
    assert.equal(b[0].content.data.id, '2');
    assert.equal(readFixtures('concurrent-a')[0].body.data.id, '1');
    assert.equal(readFixtures('concurrent-b')[0].body.data.id, '2');
  });
});

describe('misuse', () => {
  test('on a server launched without `relay`, a relay test reads its committed fixtures while the suite records', async () => {
    const requests = [{ url: '/api/users/1' }, { url: '/api/users/2' }];
    // a developer with the credentials records the test
    const online = await startWorld();
    let recorded;
    try {
      recorded = await record(online, 'no-relay-on-server', { router }, requests);
    } finally {
      await online.close();
    }
    const committed = readCommittedText('no-relay-on-server');

    // a developer without the credentials runs the suite, which records, as each local run does
    const world = await startWorld(null);
    const noted = [];
    const info = console.info;
    console.info = (...args) => noted.push(args.join(' '));
    try {
      const t = createTest(world.holodeck, 'no-relay-on-server');
      startRelay(t.context, { router });
      const results = [await t.request(requests[0]), await t.request(requests[1])];
      t.end();

      assert.deepEqual(
        results.map((result) => result.content),
        recorded.map((result) => result.content)
      );
      assert.equal(readCommittedText('no-relay-on-server'), committed, 'the fixtures are unchanged');
      assert.deepEqual(world.upstream.log, [], 'the upstream received nothing');
      assert.deepEqual(noted, [
        'Holodeck: the server was launched without `relay`, so each test that starts a relay reads its committed fixtures.',
      ]);

      // a test that was never recorded says what to do
      removeFixtures('no-relay-never-recorded');
      const missing = createTest(world.holodeck, 'no-relay-never-recorded');
      startRelay(missing.context, { router });
      await assert.rejects(
        missing.request(requests[0]),
        /This test started a relay\. A relay runs only while the suite records and the server has a `relay`\. Otherwise each request it answers needs a committed fixture\. Launch the server with `relay`, run the test locally to record it, then commit \.mock-cache\./
      );
      missing.end();
      assert.equal(noted.length, 1, 'the note is printed once for a server');
    } finally {
      console.info = info;
      await world.close();
    }
  });

  test('the upstream refuses the credentials of the relay: nothing is recorded, and the message names the header', async () => {
    const world = await startWorld({ headers: { Authorization: 'Bearer tok_expired_000000000000' } });
    try {
      // this handler has a protocol for an error document, so a 401 would pass its schema
      await assert.rejects(record(world, 'expired-credential', { router }, [{ url: '/api/users/1' }]), {
        message:
          'Holodeck: The upstream answered GET /api/users/1 with status 401, so the value of a relay header is wrong or expired (authorization). Nothing was recorded. Correct `relay.headers` and launch the server again.',
      });
      assert.deepEqual(readFixtures('expired-credential'), []);
    } finally {
      await world.close();
    }
  });

  test('updateProgram refuses a test that started a relay', async () => {
    const world = await startWorld();
    try {
      const t = createTest(world.holodeck, 'update-in-relay');
      startRelay(t.context, { router });
      await assert.rejects(
        program.updateProgram(t.context, () => []),
        /updateProgram\(\) needs a started program, and this test started a relay\. The upstream holds the data of a relay\./
      );
      t.end();
    } finally {
      await world.close();
    }
  });

  test('replay of a relay test with no fixture says how to record it', async () => {
    const world = await startWorld();
    try {
      removeFixtures('never-recorded');
      await assert.rejects(
        replay(world, 'never-recorded', { router }, [{ url: '/api/users/1' }]),
        /This test started a relay\. A relay runs only while the suite records and the server has a `relay`\./
      );
      assert.deepEqual(world.upstream.log, []);
    } finally {
      await world.close();
    }
  });

  test('startRelay throws for a test with no id, a second relay, and a late start', async () => {
    const world = await startWorld();
    try {
      assert.throws(() => startRelay({}, { router }), /cannot start a relay before the test has a testId/);
      assert.throws(() => startRelay({}, {}), /startRelay needs a router/);

      const t = createTest(world.holodeck, 'misuse');
      startRelay(t.context, { router });
      assert.throws(() => startRelay(t.context, { router }), /this test already started a relay/);
      t.end();

      const late = createTest(world.holodeck, 'misuse-late', { recording: false });
      await late.request({ url: '/api/users/1' }).catch(() => {});
      assert.throws(() => startRelay(late.context, { router }), /cannot start a relay after the test issued a request/);
      late.end();
    } finally {
      await world.close();
    }
  });
});

describe('launch options', () => {
  test('the relay option is checked when the server launches', async () => {
    const { launchHolodeck } = await import('../harness/holodeck.mjs');
    const launch = (relayOption) => launchHolodeck({ relay: relayOption });

    await assert.rejects(launch({ target: 'api.example.com' }), /`relay\.target` must be an absolute URL/);
    await assert.rejects(launch({ target: 'https://api.example.com/v2' }), /must be an origin only.*Use "https:\/\/api\.example\.com"/);
    await assert.rejects(
      launch({ target: 'https://api.example.com', headers: { Authorization: undefined } }),
      /`relay\.headers\["Authorization"\]` must be a string\. Is the environment variable set\?/
    );
  });

  test('`relay: undefined` launches a server with no relay, as the RFC sample writes it', async () => {
    const { launchHolodeck } = await import('../harness/holodeck.mjs');
    const token = undefined;
    const holodeck = await launchHolodeck({
      relay: token ? { target: 'https://api.example.com', headers: { Authorization: `Bearer ${token}` } } : undefined,
    });
    try {
      const response = await postRelay(holodeck, { method: 'GET', url: '/api/users/1' });
      assert.equal((await response.json()).errors[0].code, 'RELAY_NOT_CONFIGURED');
    } finally {
      holodeck.endProgram();
    }
  });

  test('`relay.origins` holds origins only', async () => {
    const { launchHolodeck } = await import('../harness/holodeck.mjs');
    await assert.rejects(
      launchHolodeck({ relay: { target: 'https://api.example.com', origins: ['https://app.test:4200/tests'] } }),
      /each value of `relay\.origins` must be an origin such as "https:\/\/app\.test:4200", with no path\. Value 0 is not\. This message does not print it/
    );
  });

  test('a function is not a relay option, because the options cross to the worker as data', async () => {
    const { launchHolodeck } = await import('../harness/holodeck.mjs');
    await assert.rejects(
      launchHolodeck({ relay: { target: 'https://api.example.com', isMutationRequest: () => false } }),
      /`relay\.isMutationRequest` is not a relay option\. The options are target, headers, allowMutations, origins\. They cross to the server worker as data/
    );
    // what the worker boundary does without that check
    assert.throws(() => structuredClone({ isMutationRequest: () => false }), { name: 'DataCloneError' });
  });
});

test('the whole fixture directory holds no credential, upstream header, or production data', () => {
  const needles = [TOKEN, ...Object.values(UPSTREAM_HEADERS), REAL.email, REAL.passwordHash, REAL.ssn];
  const hits = [];
  for (const entry of fs.readdirSync(CACHE_ROOT, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) {
      continue;
    }
    const file = path.join(entry.parentPath, entry.name);
    const raw = fs.readFileSync(file);
    for (const needle of needles) {
      if (file.includes(needle) || raw.includes(needle)) {
        hits.push(`${needle} in ${file}`);
      }
    }
  }
  for (const testId of fs.readdirSync(CACHE_ROOT)) {
    const text = readCommittedText(testId);
    for (const needle of needles) {
      if (text.includes(needle)) {
        hits.push(`${needle} in ${testId}`);
      }
    }
  }
  assert.deepEqual(hits, []);
});
