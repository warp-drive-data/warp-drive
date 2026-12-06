/**
 * Static relay, server side. Proof of concept for the RFC "Recording Holodeck
 * Mocks Against a Real API".
 *
 * The relay holds the upstream credentials. The browser never receives them:
 * it sends a description of the request to `/__relay`, and this module forwards
 * it to the one configured upstream and returns a reduced copy of the answer.
 */

import fs from 'node:fs';
import { STATUS_CODES } from 'node:http';
import path from 'node:path';

const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const CAPTURE_NAME = /^[a-z0-9][a-z0-9-]{0,99}$/;
const CAPTURE_FORMATS = { json: 'json', module: 'ts' };
const RELAY_METHODS = new Set(['GET', 'HEAD', 'QUERY', 'POST', 'PUT', 'PATCH', 'DELETE']);
/** The headers that an upstream can read the method from. The same list is in `src/-private/mutation.ts`. */
const METHOD_OVERRIDE_HEADERS = ['x-http-method-override', 'http-method-override', 'x-http-method', 'x-method-override'];
const MAX_REDIRECTS = 5;
const MIN_SECRET_LENGTH = 8;
const RELAY_OPTIONS = ['target', 'headers', 'allowMutations', 'origins'];
/**
 * Read by the experiments of the proof of concept only. It selects the option
 * that the design did not take, so it can turn a rule off. The launch accepts
 * it only with `HOLODECK_RELAY_EXPERIMENT=1` in the environment, which
 * `experiments/run.mjs` and the control tests set. The RFC has no such option.
 */
const EXPERIMENT_OPTION = '__experiment';
const experimentsAllowed = () => process.env.HOLODECK_RELAY_EXPERIMENT === '1';

/**
 * Headers the relay never copies from the browser's description. The first
 * group belongs to the connection. The second group would let a test replace
 * what the server is configured to send. The third group tells an upstream
 * behind a proxy which host and client it serves. The relay also drops each
 * header that `Connection` names, and each `X-Forwarded-*` header.
 */
const DROPPED_REQUEST_HEADERS = new Set([
  'connection',
  'content-length',
  'host',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'cookie',
  'origin',
  'referer',
  'forwarded',
]);

export class RelayError extends Error {
  constructor(status, code, title, detail) {
    super(detail);
    this.status = status;
    this.code = code;
    this.title = title;
  }

  toJSON() {
    return {
      errors: [{ status: String(this.status), code: this.code, title: this.title, detail: this.message }],
    };
  }
}

/**
 * Validates the `relay` launch option and returns the relay, or `null` when
 * the server was launched without one.
 *
 * The option crosses to the server worker by structured clone, so it holds
 * values only. Without the key check below, a function in it makes
 * `postMessage` throw `DataCloneError` inside an event listener of the
 * launching process: an uncaught exception, and a launch that never settles.
 */
export function createRelay(options) {
  if (options === undefined || options === null) {
    return null;
  }
  if (typeof options !== 'object') {
    throw new Error('Holodeck: `relay` must be an object like `{ target, headers }`.');
  }
  for (const key of Object.keys(options)) {
    if (!RELAY_OPTIONS.includes(key) && !(key === EXPERIMENT_OPTION && experimentsAllowed())) {
      throw new Error(
        `Holodeck: \`relay.${key}\` is not a relay option. The options are ${RELAY_OPTIONS.join(', ')}. They cross to the server worker as data, so a function cannot be one of them.`
      );
    }
  }

  // No message below prints the value of the target or of a header: a
  // developer can put a credential in either one.
  let target;
  try {
    target = new URL(options.target);
  } catch {
    throw new Error(
      `Holodeck: \`relay.target\` must be an absolute URL such as "https://api.example.com". Received a ${typeof options.target} that is not a URL. This message does not print it, because it can hold a credential.`
    );
  }
  if (target.protocol !== 'https:' && target.protocol !== 'http:') {
    throw new Error(`Holodeck: \`relay.target\` must use http or https. This message does not print the value, because it can hold a credential.`);
  }
  const extra = [
    target.username || target.password ? 'credentials' : null,
    target.pathname !== '/' ? 'a path' : null,
    target.search ? 'a query' : null,
    target.hash ? 'a fragment' : null,
  ].filter(Boolean);
  if (extra.length) {
    throw new Error(
      `Holodeck: \`relay.target\` must be an origin only. The value has ${extra.join(', ')}. Use "${target.origin}", and put a credential in \`relay.headers\`.`
    );
  }

  const headers = {};
  for (let [name, value] of Object.entries(options.headers ?? {})) {
    if (typeof value !== 'string') {
      throw new Error(`Holodeck: \`relay.headers["${name}"]\` must be a string. Is the environment variable set?`);
    }
    try {
      // `fetch` sends a value without the white space around it, and an upstream echoes it in that form
      value = value.replace(/^[\t\n\r ]+|[\t\n\r ]+$/g, '');
      new Headers().append(name, value);
    } catch {
      throw new Error(
        `Holodeck: \`relay.headers["${name}"]\` is not a valid HTTP header. A header value has no line break and no NUL character. Does the environment variable end with a line break?`
      );
    }
    headers[name.toLowerCase()] = value;
  }

  const origins = [];
  if (options.origins !== undefined && !Array.isArray(options.origins)) {
    throw new Error('Holodeck: `relay.origins` must be a list of origins such as ["https://app.test:4200"].');
  }
  for (const [index, value] of (options.origins ?? []).entries()) {
    let origin = null;
    try {
      origin = new URL(value).origin;
    } catch {
      // reported below
    }
    if (origin === null || origin !== value) {
      throw new Error(
        `Holodeck: each value of \`relay.origins\` must be an origin such as "https://app.test:4200", with no path. Value ${index} is not. This message does not print it, because it can hold a credential.`
      );
    }
    origins.push(origin);
  }

  return {
    origin: target.origin,
    headers,
    allowMutations: options.allowMutations === true,
    origins,
    secrets: collectSecrets(headers),
    experiment: options[EXPERIMENT_OPTION] ?? {},
  };
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * The relay is a proxy that adds credentials, and the CORS policy of the mock
 * server lets each origin read a response. Without this check, any web page
 * that the developer opens while the server runs can read the upstream
 * through `/__relay`.
 *
 * A browser sends `Origin` with each POST, and both routes accept POST only.
 * A request with no `Origin` comes from a process on this machine, which can
 * read the environment of the developer by other means.
 */
export function checkOrigin(relay, origin, serverHostname) {
  if (origin === undefined || origin === null || relay.experiment.originCheck === 'off') {
    return;
  }
  let hostname = null;
  try {
    hostname = new URL(origin).hostname;
  } catch {
    // an opaque origin, "null"
  }
  // With `relay.origins`, the list is the whole rule: a page of another local
  // server, such as the dev server of another project, is refused too.
  if (relay.origins.length) {
    if (relay.origins.includes(origin)) {
      return;
    }
    throw new RelayError(
      403,
      'RELAY_ORIGIN_REFUSED',
      'Relay refused the origin of the page',
      `The relay refused a request from the origin "${origin}". It answers only a page whose origin is in \`relay.origins\`: ${relay.origins.join(', ')}.`
    );
  }
  if (
    hostname !== null &&
    (LOOPBACK_HOSTS.has(hostname) || hostname.endsWith('.localhost') || hostname === serverHostname)
  ) {
    return;
  }
  throw new RelayError(
    403,
    'RELAY_ORIGIN_REFUSED',
    'Relay refused the origin of the page',
    `The relay refused a request from the origin "${origin}". It answers a page on localhost, 127.0.0.1, [::1], a name that ends in .localhost, and the hostname of the holodeck server. To name the pages, set \`relay.origins\`.`
  );
}

/**
 * Every configured header value is a credential by definition: the browser's
 * own headers already carry everything else. A value in the form
 * `<scheme> <token>` also yields its token, because an API that echoes a
 * credential usually echoes the token alone. A value with parameters, such as
 * `Token token="abc", realm="x"`, also yields the value of each parameter.
 */
function collectSecrets(headers) {
  const secrets = [];
  const add = (name, value) => {
    if (value && value.length >= MIN_SECRET_LENGTH && !secrets.some((secret) => secret.value === value)) {
      secrets.push({ name, value });
    }
  };
  for (const [name, value] of Object.entries(headers)) {
    add(name, value);
    add(name, /^\S+\s+(\S.*)$/.exec(value)?.[1]);
    for (const parameter of value.matchAll(/=\s*(?:"([^"]*)"|([^\s,;"]+))/g)) {
      add(name, parameter[1] ?? parameter[2]);
    }
  }
  // the longest value first, so that a redaction removes a whole value before a part of it
  return secrets.sort((a, b) => b.value.length - a.value.length);
}

/**
 * Replaces each relay credential in a text. Each error that the server sends
 * for a relay route goes through it, so a refusal never prints what it refused.
 */
export function redactSecrets(relay, text) {
  if (!relay) {
    return text;
  }
  // an error document is JSON, so a credential with a quote or a backslash is there in its escaped form
  for (const { value } of relay.secrets) {
    text = text.split(value).join('[redacted]').split(JSON.stringify(value).slice(1, -1)).join('[redacted]');
  }
  return text;
}

/**
 * The launch banner prints the settings. Print the relay without its header
 * values.
 */
export function redactRelayOptions(config) {
  if (!config || typeof config.relay !== 'object' || config.relay === null) {
    return config;
  }
  const headers = {};
  for (const name of Object.keys(config.relay.headers ?? {})) {
    headers[name] = '[redacted]';
  }
  return { ...config, relay: { ...config.relay, headers } };
}

/**
 * Returns the name of the configured header whose value appears in `text`, or
 * `null`. The record endpoint calls it for every fixture while a relay is
 * configured, so a credential cannot reach `.mock-cache` through a response
 * body, a request body, a url, or a header, whatever the browser sent.
 */
export function findSecret(relay, text) {
  for (const secret of relay.secrets) {
    // the text is JSON, so a value with a quote or a backslash is there in its escaped form
    if (text.includes(secret.value) || text.includes(JSON.stringify(secret.value).slice(1, -1))) {
      return secret.name;
    }
  }
  return null;
}

/**
 * The media type of a `Content-Type` value, without its parameters. A
 * parameter is free text of the upstream that no safety protocol sees.
 */
export function mediaType(contentType) {
  const type = typeof contentType === 'string' ? contentType.split(';')[0].trim().toLowerCase() : '';
  return /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(type) ? type : null;
}

function isMutation(method, headers, relay) {
  const overrides = [];
  for (const name of METHOD_OVERRIDE_HEADERS) {
    if (typeof headers[name] === 'string') {
      overrides.push(headers[name].trim().toUpperCase());
    }
  }
  // An override header can turn a GET into a DELETE at the upstream. Each
  // override is a mutation, except the one form that WarpDrive teaches. The
  // upstream decides which header it reads, so each header counts.
  if (overrides.some((override) => override !== 'QUERY' && override !== method)) {
    return true;
  }
  if (relay.experiment.override === 'mutation' && method === 'POST') {
    return true;
  }
  if (!MUTATION_METHODS.has(method)) {
    return false;
  }
  return !(method === 'POST' && overrides.length > 0 && overrides.every((override) => override === 'QUERY'));
}

function isJSONContentType(contentType) {
  return /^application\/([a-z0-9.+-]*\+)?json\b/i.test(contentType ?? '');
}

/**
 * Forwards one described request to the upstream and returns
 * `{ status, statusText, headers, body }`.
 *
 * `headers` holds `Content-Type` and nothing else. The upstream's other
 * headers stop here, so a `Set-Cookie` or a rate-limit header reaches neither
 * the browser nor a fixture.
 */
export async function forward(relay, description) {
  const method = typeof description?.method === 'string' ? description.method.toUpperCase() : '';
  if (!RELAY_METHODS.has(method)) {
    throw new RelayError(
      400,
      'RELAY_BAD_REQUEST',
      'Relay request is malformed',
      `The relay does not forward the method ${JSON.stringify(description?.method)}.`
    );
  }
  if (typeof description.url !== 'string') {
    throw new RelayError(400, 'RELAY_BAD_REQUEST', 'Relay request is malformed', 'The relay request has no `url`.');
  }

  // Resolve with the parser `fetch` uses, then compare origins. This one check
  // refuses `//other.example/x`, `https://other.example/x`, `/\other.example`,
  // and `https://api.example.com@other.example/`.
  let url;
  try {
    url = new URL(description.url, relay.origin);
  } catch {
    url = null;
  }
  if (!url || url.origin !== relay.origin) {
    throw new RelayError(
      400,
      'RELAY_TARGET_REFUSED',
      'Relay refused a request outside its target',
      `The relay forwards to ${relay.origin} only. It refused ${JSON.stringify(description.url)}.`
    );
  }

  const described = Object.entries(description.headers ?? {}).filter(([, value]) => typeof value === 'string');
  // `Connection` names more headers that belong to one connection
  const named = new Set(
    described
      .filter(([name]) => name.toLowerCase() === 'connection')
      .flatMap(([, value]) => value.split(',').map((token) => token.trim().toLowerCase()))
  );
  const headers = {};
  for (const [name, value] of described) {
    const lower = name.toLowerCase();
    if (!DROPPED_REQUEST_HEADERS.has(lower) && !named.has(lower) && !lower.startsWith('x-forwarded-')) {
      headers[lower] = value;
    }
  }

  if (isMutation(method, headers, relay) && !relay.allowMutations) {
    throw new RelayError(
      405,
      'RELAY_MUTATION_REFUSED',
      'Relay refused a mutation',
      `The relay refused ${method} ${url.pathname}${url.search} because it is a mutation. Launch the server with \`relay.allowMutations: true\` to record mutations against the upstream.`
    );
  }

  // configured headers win over anything the browser described
  Object.assign(headers, relay.headers);

  const body = typeof description.body === 'string' && method !== 'GET' && method !== 'HEAD' ? description.body : null;

  let response;
  let current = url;
  for (let hop = 0; ; hop++) {
    try {
      response = await fetch(current, { method, headers, body, redirect: 'manual' });
    } catch (e) {
      throw new RelayError(
        502,
        'RELAY_UPSTREAM_UNREACHABLE',
        'Relay could not reach the upstream',
        // the message of `fetch` can quote a header value or a URL with user info, so only its code is printed
        `The relay could not reach ${relay.origin} for ${method} ${url.pathname}${url.search}: ${e?.cause?.code ?? e?.name ?? 'Error'}.`
      );
    }

    const location = response.status >= 300 && response.status < 400 ? response.headers.get('location') : null;
    if (!location) {
      break;
    }

    // `fetch` would follow this redirect and take the configured headers with
    // it. Follow it only where it cannot leave the target.
    await response.body?.cancel();
    let next;
    try {
      next = new URL(location, current);
    } catch {
      throw new RelayError(
        502,
        'RELAY_REDIRECT_REFUSED',
        'Relay refused a redirect',
        `The upstream answered ${method} ${url.pathname}${url.search} with a redirect to a location that is not a URL. The relay did not follow it.`
      );
    }
    if (next.username || next.password) {
      throw new RelayError(
        502,
        'RELAY_REDIRECT_REFUSED',
        'Relay refused a redirect',
        `The upstream answered ${method} ${url.pathname}${url.search} with a redirect to a URL with credentials. The relay did not follow it.`
      );
    }
    if (next.origin !== relay.origin) {
      throw new RelayError(
        502,
        'RELAY_REDIRECT_REFUSED',
        'Relay refused a redirect outside its target',
        `The upstream answered ${method} ${url.pathname}${url.search} with a redirect to ${next.origin}. The relay forwards to ${relay.origin} only, so it did not follow the redirect.`
      );
    }
    if ((method !== 'GET' && method !== 'HEAD') || hop >= MAX_REDIRECTS) {
      throw new RelayError(
        502,
        'RELAY_REDIRECT_REFUSED',
        'Relay refused a redirect',
        `The upstream answered ${method} ${url.pathname}${url.search} with a redirect inside the target. The relay follows a redirect only for GET and HEAD, and at most ${MAX_REDIRECTS} times.`
      );
    }
    current = next;
  }

  const contentType = response.headers.get('content-type');
  const text = await response.text();

  // The relay sent its credentials and the upstream refused them. A 401 that
  // is recorded here replaces a good fixture with a refusal, so nothing is recorded.
  const configured = Object.keys(relay.headers);
  if (response.status === 401 && configured.length) {
    throw new RelayError(
      502,
      'RELAY_UPSTREAM_UNAUTHORIZED',
      'Upstream refused the relay credentials',
      `The upstream answered ${method} ${url.pathname}${url.search} with status 401, so the value of a relay header is wrong or expired (${configured.join(', ')}). Nothing was recorded. Correct \`relay.headers\` and launch the server again.`
    );
  }

  if (text.length > 0 && !isJSONContentType(contentType)) {
    throw new RelayError(
      502,
      'RELAY_BODY_NOT_JSON',
      'Relay received a body that is not JSON',
      `The upstream answered ${method} ${url.pathname}${url.search} with status ${response.status} and the media type ${JSON.stringify(mediaType(contentType) ?? 'none')}. Holodeck stores JSON bodies only, so nothing was recorded.`
    );
  }

  return {
    status: response.status,
    // The reason phrase of the upstream is free text that no safety protocol
    // sees. The answer holds the standard text of the status in its place.
    statusText: STATUS_CODES[response.status] ?? '',
    headers: mediaType(contentType) ? { 'Content-Type': mediaType(contentType) } : {},
    body: text.length > 0 ? text : null,
  };
}

/**
 * Writes the capture of a dynamic relay under `<projectRoot>/holodeck/generated`
 * and returns the path of the file, relative to the project root.
 *
 * A capture is source that the test application imports, so it is not a
 * fixture and the record endpoint does not write it. The same rule holds for
 * both: no file may contain a configured header value.
 */
export function writeCapture(projectRoot, relay, payload, testId, owners) {
  if (!relay) {
    throw new RelayError(
      400,
      'RELAY_NOT_CONFIGURED',
      'Relay is not configured',
      'This test started a relay, but the server was launched without `relay`. Add `relay: { target, headers }` to launchProgram.'
    );
  }
  const { name, capture } = payload ?? {};
  // The page does not select the format. The `module` format is the option
  // that the design did not take, and only an experiment of the launch selects it.
  const format = relay.experiment.captureFormat ?? 'json';
  // the name becomes a file name, so it holds no separator and no dot
  if (typeof name !== 'string' || !CAPTURE_NAME.test(name)) {
    throw new RelayError(
      400,
      'RELAY_BAD_CAPTURE',
      'Capture is malformed',
      `The name of a capture is its file name. Use lower-case letters, digits, and hyphens, 100 characters at most. Received ${JSON.stringify(typeof name === 'string' ? name.slice(0, 120) : name)}.`
    );
  }
  if (!Object.hasOwn(CAPTURE_FORMATS, format)) {
    throw new RelayError(400, 'RELAY_BAD_CAPTURE', 'Capture is malformed', `Unknown capture format ${JSON.stringify(format)}.`);
  }
  if (!capture || !Array.isArray(capture.seed) || !Array.isArray(capture.behaviors)) {
    throw new RelayError(
      400,
      'RELAY_BAD_CAPTURE',
      'Capture is malformed',
      'A capture holds `seed` and `behaviors`, and each is an array.'
    );
  }
  for (const entry of capture.behaviors) {
    if (!entry || !RELAY_METHODS.has(entry.method) || typeof entry.route !== 'string' || !Array.isArray(entry.each)) {
      throw new RelayError(
        400,
        'RELAY_BAD_CAPTURE',
        'Capture is malformed',
        'Each entry of `behaviors` holds a `method` that a program has, a `route`, and an array `each`.'
      );
    }
  }

  // One test owns a capture name for the life of the server, also when the tests run in more than one page.
  const owner = owners.get(name);
  if (owner !== undefined && owner !== testId) {
    throw new RelayError(
      409,
      'RELAY_CAPTURE_OWNED',
      'Capture name belongs to another test',
      `Another test of this run already wrote the capture "${name}". Each test writes the whole file of its capture, so one test owns a capture name. Use another name.`
    );
  }

  const json = JSON.stringify({ seed: capture.seed, behaviors: capture.behaviors }, null, 2);
  const leaked = findSecret(relay, json);
  if (leaked) {
    throw new RelayError(
      422,
      'RELAY_SECRET_IN_FIXTURE',
      'Capture contains a relay credential',
      `The capture "${name}" contains the value of the relay header "${leaked}", so it was not written. Remove the value in \`sanitize\`.`
    );
  }

  const directory = path.join(projectRoot, 'holodeck', 'generated');
  const file = path.join(directory, `${name}.${CAPTURE_FORMATS[format]}`);
  owners.set(name, testId);
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(file, format === 'json' ? `${json}\n` : captureModule(name, capture));
  return path.relative(projectRoot, file);
}

/**
 * The `module` format of the decision about the generated program: a
 * TypeScript module that exports the seed and a `behaviors` function.
 */
function captureModule(name, capture) {
  const lines = [
    `// Generated by holodeck from the capture "${name}". Do not edit. Record again to change it.`,
    `import type { BehaviorMap, Seed } from '@warp-drive/holodeck/program';`,
    '',
    `export const seed: Seed = ${JSON.stringify(capture.seed, null, 2)};`,
    '',
    'export function behaviors(r: BehaviorMap): void {',
    ...capture.behaviors.map(
      ({ method, route, each }) =>
        `  r.${method}(${JSON.stringify(route)}, ${JSON.stringify(each, null, 2).split('\n').join('\n  ')});`
    ),
    '}',
    '',
  ];
  return lines.join('\n');
}
