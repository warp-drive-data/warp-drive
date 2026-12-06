// The built WarpDrive packages read their build flags through
// `@embroider/macros`, and core imports two functions from `@ember/debug`. An
// application build supplies both. In Node, resolve them to stubs so that the
// packages run as built. Tests switch modes with `setIsRecording`.
import { registerHooks } from 'node:module';

const STUBS = {
  '@embroider/macros': new URL('./macros-stub.mjs', import.meta.url).href,
  '@ember/debug': new URL('./ember-debug-stub.mjs', import.meta.url).href,
};

// The harness measures both options of each decision, so it allows the experiment options of the
// proof of concept, in the client and in the server. Two tests remove the flags to prove the refusal.
globalThis.__HOLODECK_RELAY_EXPERIMENT__ = true;
process.env.HOLODECK_RELAY_EXPERIMENT = '1';

// core reads `window` without a guard
globalThis.window ??= globalThis;
// the client resolves a request url against the page, as a browser does
globalThis.location ??= { href: "https://app.invalid/" };

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier in STUBS) {
      return { url: STUBS[specifier], shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
