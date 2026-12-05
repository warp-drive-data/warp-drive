// The values an application build gives the `@embroider/macros` calls in the
// built WarpDrive packages. Enough to run the holodeck client and a `Store`
// in Node.
const off = new Proxy({}, { get: () => false });

const config = {
  WarpDrive: {
    env: { DEBUG: true, TESTING: true, PRODUCTION: false, IS_CI: false, IS_RECORDING: false, SHOULD_RECORD: true },
    debug: off,
    activeLogging: off,
    deprecations: new Proxy({}, { get: () => true }),
    features: off,
    polyfillUUID: false,
    includeDataAdapter: false,
    compatWith: null,
  },
};

export function macroCondition(value) {
  return value;
}

export function getGlobalConfig() {
  return config;
}

export function dependencySatisfies() {
  return false;
}

export function importSync(specifier) {
  throw new Error(`importSync("${specifier}") is not available in the Node harness`);
}
