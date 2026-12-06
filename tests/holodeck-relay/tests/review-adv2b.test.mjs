/**
 * Repros of the second run of seat 2. Each test asserts the behavior that the intent requires,
 * so a failing test is a finding.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';

import * as v from 'valibot';

import { createTest, launchHolodeck, program, PROJECT_ROOT, readFixtures, relay, removeFixtures } from '../harness/holodeck.mjs';
import { createStore } from '../harness/store.mjs';

const { fromCapture, protocol, startRelay } = relay;
const { createProgram, Router, startProgram } = program;

const TOKEN = 'tok_live_ADV2B_5d1c9e7a30b4f826';
const EMAIL = 'jane.doe@real-company.example';
const SSN = '078-05-1120';
const JSON_API = 'application/vnd.api+json';
const GENERATED = path.join(PROJECT_ROOT, 'holodeck', 'generated');

async function startApi() {
  const log = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    log.push({ method: req.method, url: req.url, headers: req.headers });
    const { pathname } = new URL(req.url, 'http://x.invalid');
    const send = (status, body, headers = { 'Content-Type': JSON_API }) => {
      res.writeHead(status, headers);
      res.end(body === null ? undefined : JSON.stringify(body));
    };
    const full = { type: 'user', id: '1', attributes: { firstName: 'Jane', lastName: 'Doe', email: 'user-1@example.com' } };
    switch (pathname) {
      // a list with a sparse fieldset, as many APIs answer a collection
      case '/api/users':
        return send(200, { data: [{ type: 'user', id: '1', attributes: { firstName: 'Jane', lastName: 'Doe' } }] });
      case '/api/users/1':
        return send(200, { data: full });
      case '/owners':
        return send(200, { data: { type: 'user', id: '1', attributes: { name: 'x', owners: { [EMAIL]: 'admin' } } } });
      case '/csv':
        res.writeHead(200, { 'Content-Type': `text/csv; header=present; owner=${EMAIL}; ssn=${SSN}` });
        return res.end(`ssn\n${SSN}\n`);
      case '/search':
        // a POST query answered with 303 See Other, to a path that names the person
        return send(303, null, { Location: `/people/${EMAIL}/ssn/${SSN}` });
      default:
        return send(404, { errors: [{ status: '404', title: 'Not Found' }] });
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { origin: `http://127.0.0.1:${server.address().port}`, log, close: () => new Promise((r) => server.close(r)) };
}

const failure = (promise) =>
  promise.then(
    () => assert.fail('the request passed'),
    (e) => e.message
  );

async function run(holodeck, testId, start, requests) {
  removeFixtures(testId);
  const t = createTest(holodeck, testId);
  start(t.context);
  const out = [];
  try {
    for (const request of requests) {
      try {
        out.push({ status: 200, content: (await t.request(request)).content });
      } catch (e) {
        if (e.status === undefined) throw e;
        out.push({ status: e.status, content: e.content });
      }
    }
    return out;
  } finally {
    t.end();
  }
}

describe('adv-2b', () => {
  let api;
  let holodeck;
  let offline;
  before(async () => {
    api = await startApi();
    holodeck = await launchHolodeck({ relay: { target: api.origin, headers: { Authorization: `Bearer ${TOKEN}` } } });
    offline = await launchHolodeck({});
  });
  after(async () => {
    holodeck.endProgram();
    offline.endProgram();
    await api.close();
  });

  test('F1: a program from a capture answers each read as the capture run did (no mutation)', async () => {
    const resource = v.object({
      type: v.literal('user'),
      id: v.string(),
      attributes: v.object({ firstName: v.string(), lastName: v.string(), email: v.optional(v.string()) }),
    });
    const router = new Router((r) => {
      r.GET('/api/users', {
        request: (ctx) => ({ body: { data: ctx.findAll('user') } }),
        protocols: protocol({ response: v.object({ data: v.array(resource) }) }),
      });
      r.GET('/api/users/:id', {
        request: (ctx) => ({ body: { data: ctx.find('user', ctx.params.id) } }),
        protocols: protocol({ response: v.object({ data: resource }) }),
      });
    });
    const requests = [{ url: '/api/users' }, { url: '/api/users/1' }];
    const name = 'adv2b-sparse';
    const file = path.join(GENERATED, `${name}.json`);
    fs.rmSync(file, { force: true });
    const recorded = await run(holodeck, 'adv2b-sparse', (c) => startRelay(c, { router, capture: { name, store: createStore } }), requests);
    const scene = createProgram({
      name: 'adv2b sparse',
      store: createStore,
      router,
      ...fromCapture(() => import(file, { with: { type: 'json' } })),
    });
    const replayed = await run(offline, 'adv2b-sparse-program', (c) => startProgram(c, scene), requests);
    console.log('capture run, list:', JSON.stringify(recorded[0].content));
    console.log('program,     list:', JSON.stringify(replayed[0].content));
    console.log('capture file:', fs.readFileSync(file, 'utf8').replace(/\s+/g, ' '));
    try {
      assert.deepEqual(replayed, recorded);
    } finally {
      removeFixtures('adv2b-sparse');
      removeFixtures('adv2b-sparse-program');
      fs.rmSync(file, { force: true });
    }
  });

  test('F2: a record key of the upstream body does not reach the error message', async () => {
    const router = new Router((r) =>
      r.GET('/owners', {
        protocols: protocol({
          response: v.object({
            data: v.object({
              type: v.literal('user'),
              id: v.string(),
              attributes: v.object({ name: v.string(), owners: v.record(v.string(), v.number()) }),
            }),
          }),
        }),
      })
    );
    const message = await failure(run(holodeck, 'adv2b-owners', (c) => startRelay(c, { router }), [{ url: '/owners' }]).then((r) => {
      throw new Error(JSON.stringify(r));
    }).catch((e) => Promise.reject(e)));
    console.log(message);
    assert.equal(message.includes(EMAIL), false, 'the email of the upstream is in the message');
  });

  test('F3: a refusal does not print upstream header text (Content-Type parameters, Location)', async () => {
    const router = new Router((r) => {
      r.GET('/csv', { protocols: protocol({ response: v.any() }) });
      r.POST('/search', { protocols: protocol({ response: v.any() }) });
    });
    const csv = await failure(run(holodeck, 'adv2b-csv', (c) => startRelay(c, { router }), [{ url: '/csv' }]).then((r) => {
      throw new Error(JSON.stringify(r));
    }));
    console.log(csv);
    const search = await failure(
      run(holodeck, 'adv2b-search', (c) => startRelay(c, { router }), [
        { url: '/search', method: 'POST', headers: { 'X-HTTP-Method-Override': 'QUERY' }, body: '{"q":"jane"}' },
      ]).then((r) => {
        throw new Error(JSON.stringify(r));
      })
    );
    console.log(search);
    assert.equal(csv.includes(EMAIL) || csv.includes(SSN), false, 'Content-Type parameters in the message');
    assert.equal(search.includes(EMAIL) || search.includes(SSN), false, 'Location in the message');
  });
});
