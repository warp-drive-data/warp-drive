// The built holodeck client reads its record flag through `@embroider/macros`,
// which an application build replaces. In Node, resolve it to a stub so that
// the client runs as built. Tests then switch modes with `setIsRecording`.
import { registerHooks } from 'node:module';

const STUB = new URL('./macros-stub.mjs', import.meta.url).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@embroider/macros') {
      return { url: STUB, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
