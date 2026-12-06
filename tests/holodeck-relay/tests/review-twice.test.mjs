/**
 * F1b: the same resource read twice, and the upstream value changes between the two reads (a counter,
 * a time stamp). The route handler answers exactly what the store holds.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, before, test } from 'node:test';

import * as v from 'valibot';

import { createTest, launchHolodeck, program, PROJECT_ROOT, relay, removeFixtures } from '../harness/holodeck.mjs';
import { createStore } from '../harness/store.mjs';

const { fromCapture, protocol, startRelay } = relay;
const { createProgram, Router, startProgram } = program;

let api;
let holodeck;
let offline;
before(async () => {
  let reads = 0;
  const server = http.createServer((req, res) => {
    reads++;
    res.writeHead(200, { 'Content-Type': 'application/vnd.api+json' });
    res.end(JSON.stringify({ data: { type: 'user', id: '1', attributes: { firstName: 'Jane', lastName: `seen-${reads}`, email: 'user-1@example.com' } } }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  api = { origin: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) };
  holodeck = await launchHolodeck({ relay: { target: api.origin, headers: { Authorization: 'Bearer tok_twice_0123456789' } } });
  offline = await launchHolodeck({});
});
after(async () => {
  holodeck.endProgram();
  offline.endProgram();
  await api.close();
});

test('F1b: the program answers the first read as the capture run did', async () => {
  const user = v.object({ data: v.object({ type: v.literal('user'), id: v.string(), attributes: v.object({ firstName: v.string(), lastName: v.string(), email: v.string() }) }) });
  const router = new Router((r) => r.GET('/api/users/:id', { request: (ctx) => ({ body: { data: ctx.find('user', ctx.params.id) } }), protocols: protocol({ response: user }) }));
  const name = 'adv2b-twice';
  const file = path.join(PROJECT_ROOT, 'holodeck', 'generated', `${name}.json`);
  const requests = [{ url: '/api/users/1' }, { url: '/api/users/1' }];
  const go = async (server, testId, start) => {
    removeFixtures(testId);
    const t = createTest(server, testId);
    start(t.context);
    const out = [];
    for (const request of requests) out.push((await t.request(request)).content.data.attributes.lastName);
    t.end();
    removeFixtures(testId);
    return out;
  };
  fs.rmSync(file, { force: true });
  const captured = await go(holodeck, 'adv2b-twice', (c) => startRelay(c, { router, capture: { name, store: createStore } }));
  const scene = createProgram({ name: 'twice', store: createStore, router, ...fromCapture(() => import(file, { with: { type: 'json' } })) });
  const replayed = await go(offline, 'adv2b-twice-program', (c) => startProgram(c, scene));
  console.log('capture run lastName per read:', captured, ' program:', replayed);
  fs.rmSync(file, { force: true });
  assert.deepEqual(replayed, captured);
});
