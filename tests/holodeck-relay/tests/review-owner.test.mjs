/**
 * F7: "One test owns a capture name" holds in one page only. A suite that runs in two pages (a
 * parallel partition) has one map per page, and the server writes whatever comes.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';

import { createTest, PROJECT_ROOT, relay as pageOne, removeFixtures } from '../harness/holodeck.mjs';
import { router } from '../harness/program-routes.mjs';
import { createStore } from '../harness/store.mjs';
import { startWorld } from '../harness/world.mjs';

// a second page: its own instance of the relay module, as a second browser page has
const pageTwo = await import('../../../packages/holodeck/dist/relay.js?page=2');

let world;
before(async () => (world = await startWorld()));
after(() => world.close());

test('F7: a second test that uses the same capture name fails', async () => {
  const name = 'adv2b-owner';
  const file = path.join(PROJECT_ROOT, 'holodeck', 'generated', `${name}.json`);
  fs.rmSync(file, { force: true });

  const a = createTest(world.holodeck, 'adv2b-owner-a');
  pageOne.startRelay(a.context, { router, capture: { name, store: createStore } });
  await a.request({ url: '/api/users/1' });
  a.end();
  const first = fs.readFileSync(file, 'utf8');

  const b = createTest(world.holodeck, 'adv2b-owner-b');
  let refused = null;
  try {
    pageTwo.startRelay(b.context, { router, capture: { name, store: createStore } });
    await b.request({ url: '/api/users/2' });
  } catch (e) {
    refused = e.message;
  } finally {
    b.end();
  }
  const second = fs.readFileSync(file, 'utf8');
  console.log('test a wrote seed ids', JSON.parse(first).seed.map((r) => r.id), '; after test b:', JSON.parse(second).seed.map((r) => r.id), '; refused:', refused);
  removeFixtures('adv2b-owner-a');
  removeFixtures('adv2b-owner-b');
  fs.rmSync(file, { force: true });
  assert.ok(refused, 'test b was not refused');
  assert.equal(second, first, 'test b overwrote the capture of test a');
});
