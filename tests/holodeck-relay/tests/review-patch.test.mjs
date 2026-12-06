/**
 * F4: the patch of a mutation is the difference to the store before the handler ran. A member that
 * the handler writes and that the upstream keeps at its old value gets no patch, so the program
 * answers what the handler wrote, and not what the upstream answered.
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
  // an API where `email` is read-only: a PATCH keeps the stored value, as many APIs do
  const users = { 1: { firstName: 'Jane', lastName: 'Doe', email: 'user-1@example.com' } };
  const server = http.createServer(async (req, res) => {
    let text = '';
    for await (const chunk of req) text += chunk;
    const send = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/vnd.api+json' });
      res.end(JSON.stringify(body));
    };
    if (req.method === 'GET') return send(200, { data: { type: 'user', id: '1', attributes: users[1] } });
    if (req.method === 'PATCH') {
      const { firstName } = JSON.parse(text).data.attributes;
      if (firstName) users[1].firstName = firstName;
      return send(200, { data: { type: 'user', id: '1', attributes: users[1] } });
    }
    send(404, { errors: [] });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  api = { origin: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) };
  holodeck = await launchHolodeck({ relay: { target: api.origin, headers: { Authorization: 'Bearer tok_patch_0123456789' }, allowMutations: true } });
  offline = await launchHolodeck({});
});
after(async () => {
  holodeck.endProgram();
  offline.endProgram();
  await api.close();
});

test('F4: the response to a mutation is what the upstream answered', async () => {
  const user = v.object({
    data: v.object({ type: v.literal('user'), id: v.string(), attributes: v.object({ firstName: v.string(), lastName: v.string(), email: v.string() }) }),
  });
  const router = new Router((r) => {
    r.GET('/api/users/:id', { request: (ctx) => ({ body: { data: ctx.find('user', ctx.params.id) } }), protocols: protocol({ response: user }) });
    r.PATCH('/api/users/:id', {
      request(ctx) {
        ctx.push({ type: 'user', id: ctx.params.id, attributes: ctx.bodyResource().attributes });
        return { body: { data: ctx.find('user', ctx.params.id) } };
      },
      protocols: protocol({ response: user }),
    });
  });
  const name = 'adv2b-readonly';
  const file = path.join(PROJECT_ROOT, 'holodeck', 'generated', `${name}.json`);
  const requests = [
    { url: '/api/users/1' },
    {
      url: '/api/users/1',
      method: 'PATCH',
      body: JSON.stringify({ data: { type: 'user', id: '1', attributes: { firstName: 'Janet', email: 'attacker@example.com' } } }),
    },
  ];
  const go = async (server, testId, start) => {
    removeFixtures(testId);
    const t = createTest(server, testId);
    start(t.context);
    const out = [];
    for (const request of requests) out.push((await t.request(request)).content);
    t.end();
    removeFixtures(testId);
    return out;
  };
  // what the upstream answers to the PATCH
  const upstream = await (await fetch(`${api.origin}/api/users/1`)).json();
  fs.rmSync(file, { force: true });
  const captured = await go(holodeck, 'adv2b-readonly', (c) => startRelay(c, { router, capture: { name, store: createStore } }));
  const fromFile = createProgram({ name: 'readonly', store: createStore, router, ...fromCapture(() => import(file, { with: { type: 'json' } })) });
  const replayed = await go(offline, 'adv2b-readonly-program', (c) => startProgram(c, fromFile));
  console.log('upstream state after PATCH:', JSON.stringify((await (await fetch(`${api.origin}/api/users/1`)).json()).data.attributes));
  console.log('capture run, PATCH answer: ', JSON.stringify(captured[1].data.attributes));
  console.log('program,     PATCH answer: ', JSON.stringify(replayed[1].data.attributes));
  console.log('capture behaviors:', JSON.stringify(JSON.parse(fs.readFileSync(file, 'utf8')).behaviors));
  fs.rmSync(file, { force: true });
  void upstream;
  assert.equal(captured[1].data.attributes.email, 'user-1@example.com', 'the capture run answers what the upstream answered');
  assert.equal(replayed[1].data.attributes.email, 'user-1@example.com', 'the program answers what the upstream answered');
});
