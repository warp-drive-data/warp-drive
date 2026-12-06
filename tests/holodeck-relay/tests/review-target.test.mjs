import assert from 'node:assert/strict';
import { test } from 'node:test';

import { launchHolodeck } from '../harness/holodeck.mjs';

// A key in the form <id>:<secret>, as Basic credentials and several API keys have it. The developer
// swaps two environment variables, so the key lands in `relay.target`.
const KEY = 'ACa1b2c3d4e5f6a7b8c9:9f8e7d6c5b4a39281706';

test('F6: a message about `relay.target` does not print the value', async () => {
  for (const target of [KEY, `${KEY}@api.example.com`]) {
    const message = await launchHolodeck({ relay: { target } }).then(
      () => assert.fail('launched'),
      (e) => e.message
    );
    console.log(message);
    assert.equal(message.toLowerCase().includes(KEY.split(':')[0].toLowerCase()), false, message);
  }
});
