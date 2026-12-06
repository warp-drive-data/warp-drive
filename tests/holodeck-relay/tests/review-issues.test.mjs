/**
 * F5: the value removal of `formatIssues` looks up the value at the issue path in the raw body.
 * A schema that transforms before it checks reports the transformed value, which the lookup does
 * not find, so the message keeps it.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, test } from 'node:test';

import * as v from 'valibot';

import { createTest, launchHolodeck, program, relay, removeFixtures } from '../harness/holodeck.mjs';

const { protocol, startRelay } = relay;
const { Router } = program;
const SSN = '078-05-1120';
const EMAIL = 'jane.doe@real-company.example';

let api;
let holodeck;
before(async () => {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/vnd.api+json' });
    const attributes =
      req.url === '/trim'
        ? { ssn: ` ${SSN} ` }
        : req.url === '/plain'
          ? { email: EMAIL }
          : { profile: JSON.stringify({ email: EMAIL, ssn: SSN }) };
    res.end(JSON.stringify({ data: { type: 'user', id: '1', attributes } }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  api = { origin: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) };
  holodeck = await launchHolodeck({ relay: { target: api.origin, headers: { Authorization: 'Bearer tok_issue_0123456789' } } });
});
after(async () => {
  holodeck.endProgram();
  await api.close();
});

const doc = (attributes) => v.object({ data: v.object({ type: v.literal('user'), id: v.string(), attributes: v.object(attributes) }) });

test('F5: a schema message does not print a value of the upstream after a transform', async () => {
  const router = new Router((r) => {
    r.GET('/trim', { protocols: protocol({ response: doc({ ssn: v.pipe(v.string(), v.trim(), v.regex(/^\d{9}$/)) }) }) });
    r.GET('/plain', { protocols: protocol({ response: doc({ email: v.pipe(v.string(), v.endsWith('@example.com')) }) }) });
    r.GET('/embedded', {
      protocols: protocol({
        response: doc({
          profile: v.pipe(v.string(), v.parseJson(), v.object({ email: v.pipe(v.string(), v.endsWith('@example.com')), ssn: v.number() })),
        }),
      }),
    });
  });
  const messages = [];
  for (const url of ['/trim', '/embedded', '/plain']) {
    removeFixtures('adv2b-issues');
    const t = createTest(holodeck, 'adv2b-issues');
    startRelay(t.context, { router });
    try {
      await t.request({ url });
      assert.fail('passed');
    } catch (e) {
      messages.push(e.message);
    } finally {
      t.end();
    }
  }
  console.log(messages.join('\n---\n'));
  for (const message of messages) {
    assert.equal(message.includes(SSN) || message.includes(EMAIL) || message.includes('pany.example'), false, message);
  }
});
