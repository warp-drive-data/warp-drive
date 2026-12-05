import { launchHolodeck } from './holodeck.mjs';
import { startThief, startUpstream } from './upstream.mjs';

/** The credential the relay holds. It must never reach `.mock-cache`. */
export const TOKEN = 'tok_live_RELAYPOC_4f9d2c7a81b3e6d5';

/**
 * Starts an upstream API, a server that is not the upstream, and a holodeck
 * server that relays to the upstream. Pass `null` to launch holodeck without
 * a relay.
 */
export async function startWorld(relayOptions = {}) {
  const thief = await startThief();
  const upstream = await startUpstream({ token: TOKEN, thiefOrigin: thief.origin });
  const holodeck = await launchHolodeck(
    relayOptions === null
      ? {}
      : { relay: { target: upstream.origin, headers: { Authorization: `Bearer ${TOKEN}` }, ...relayOptions } }
  );
  return {
    thief,
    upstream,
    holodeck,
    async close() {
      holodeck.endProgram();
      await upstream.close();
      await thief.close();
    },
  };
}

/** Sends a described request straight to `/__relay`, as the client does. */
export function postRelay(holodeck, description) {
  return fetch(`${holodeck.origin}/__relay?__xTestId=direct&__xTestRequestNumber=0`, {
    method: 'POST',
    body: JSON.stringify(description),
  });
}
