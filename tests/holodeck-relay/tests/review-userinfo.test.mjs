/**
 * A same-origin redirect to a URL with user info is refused with its own code, and the message does
 * not print the URL.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';

import { createRelay, forward, redactSecrets } from '../../../packages/holodeck/server/relay.js';

test('a redirect to a URL with user info is refused, and the message does not print it', async () => {
  const server = http.createServer((req, res) => {
    if (req.url === '/start') {
      res.writeHead(302, { Location: `http://jane.doe:hunter2-real-password@127.0.0.1:${server.address().port}/next` });
      return res.end();
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{}');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const relay = createRelay({
      target: `http://127.0.0.1:${server.address().port}`,
      headers: { Authorization: 'Bearer tok_userinfo_0123456789' },
    });
    await assert.rejects(forward(relay, { method: 'GET', url: '/start', headers: {} }), (e) => {
      const text = redactSecrets(relay, JSON.stringify(e));
      assert.equal(e.code, 'RELAY_REDIRECT_REFUSED');
      assert.equal(/jane\.doe|hunter2/.test(text), false, text);
      return true;
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
