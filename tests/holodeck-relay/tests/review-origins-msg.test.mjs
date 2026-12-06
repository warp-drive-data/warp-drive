import assert from 'node:assert/strict';
import { test } from 'node:test';

import { launchHolodeck } from '../harness/holodeck.mjs';

const TOKEN = 'tok_live_ORIGINS_0123456789abcdef';

test('a message about `relay.origins` does not print the value', async () => {
  const message = await launchHolodeck({ relay: { target: 'https://api.example.com', origins: [TOKEN] } }).then(
    () => 'launched',
    (e) => e.message
  );
  assert.match(message, /Value 0 is not/);
  assert.equal(message.includes(TOKEN), false, message);
});
