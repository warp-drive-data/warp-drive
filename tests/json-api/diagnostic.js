import { launch } from '@warp-drive/diagnostic/server';
import holodeck from '@warp-drive/holodeck';

// Proof of concept for the relay RFC. A local run records, so it starts the
// upstream API and gives holodeck its origin and its credential. A CI run
// replays, so it starts no upstream and holodeck gets no relay.
const isRecording = !process.env.CI;
let upstream = null;

await launch({
  async setup(options) {
    let relay;
    if (isRecording) {
      const { startUpstream } = await import('../holodeck-relay/harness/upstream.mjs');
      const token = process.env.RELAY_TOKEN ?? 'tok_live_BROWSERPOC_91c2e4a7d0b6';
      upstream = await startUpstream({ token });
      relay = { target: upstream.origin, headers: { Authorization: `Bearer ${token}` }, allowMutations: true };
    }
    await holodeck.launchProgram({
      port: options.port + 1,
      ...(relay ? { relay } : {}),
    });
  },
  async cleanup() {
    await holodeck.endProgram();
    await upstream?.close();
  },
  entry: './dist-test/index.html',
});
