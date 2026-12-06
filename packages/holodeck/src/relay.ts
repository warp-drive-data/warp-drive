/**
 * @module
 * @summary Proof of concept for the RFC "Recording Holodeck Mocks Against a Real API": `startRelay`, safety
 * protocols on Standard Schema v1, and the capture of a scene as a program.
 */
import type { Store } from '@warp-drive/core';

import { isMutation } from './-private/mutation';
import type { ProtocolMembers, SafetyProtocols } from './-private/protocols';
import { canGuard, formatIssues, responseProtocols, validateRequest } from './-private/protocols';
import {
  config,
  type ProgramServed,
  type ProgramSlot,
  recordFixture,
  type StartedProgram,
  TEST_IDS,
  type TestEntry,
} from './-private/state';
import type { Behavior, BehaviorMap, FedRequest, ProgramMethod, Seed, SeedResource } from './program';
import {
  createProgram,
  definitionOf,
  fieldNamesOf,
  findResource,
  loadHandler,
  matchRoute,
  ProgramRun,
  pushResources,
  Router,
} from './program';

export type {
  InferOutput,
  ProtocolMembers,
  ProtocolResponse,
  SafetyProtocols,
  StandardIssue,
  StandardResult,
  StandardSchemaV1,
  StandardSchemaV1Props,
} from './-private/protocols';
export { protocol } from './-private/protocols';

/**
 * The switches the proof of concept uses to run both options of a decision.
 * They are not part of the proposed API.
 *
 * @internal
 */
export interface RelayExperiment {
  /**
   * What happens to the output value of a `response` schema.
   * - `relay`: it replaces the relayed body. (selected)
   * - `discard`: the schema validates only, and `sanitize` receives the upstream body.
   */
  schemaOutput?: 'relay' | 'discard';
  /**
   * What happens to a request whose route has no `response` schema.
   * - `fail`: the request fails, unless the test passed `allowUnguarded`. (selected)
   * - `relay`: the upstream body is recorded as it is.
   */
  unguarded?: 'fail' | 'relay';
  /**
   * Changes the request text before it is recorded, to measure what a
   * `sanitizeRequest` hook would do to replay.
   */
  sanitizeRequest?: (text: string) => string;
  /**
   * What a relay does while the suite records and the server has no `relay`.
   * - `replay`: the test reads its committed fixtures, as it does in replay. (selected)
   * - `fail`: each relayed request fails.
   */
  noRelay?: 'replay' | 'fail';
  /**
   * Which ids a capture takes from an answer that creates several resources.
   * - `all`: the id of each new resource, in the order of the answer. (selected)
   * - `single`: no id, as the vision wrote it. The patch holds the new resources.
   */
  captureIds?: 'all' | 'single';
  /**
   * What the patch of a mutation holds.
   * - `answer`: each member of the answer. (selected)
   * - `delta`: each member that differs from the store before the handler runs.
   */
  capturePatch?: 'answer' | 'delta';
  /**
   * Where a capture goes.
   * - `json`: one JSON file that `fromCapture` loads. (selected)
   * - `module`: one generated TypeScript module.
   * - `console`: the console, for the author to copy.
   */
  captureFormat?: 'json' | 'module' | 'console';
  /**
   * What a dynamic relay records for a request.
   * - `handler`: the response that the route handler builds from the capture store. (selected)
   * - `upstream`: the sanitized response of the upstream.
   */
  captureRecords?: 'handler' | 'upstream';
  /**
   * What a dynamic relay does with a member of an upstream resource that the
   * schema of the capture store does not have. The design fails the request.
   */
  captureFields?: 'fail' | 'drop';
}

/**
 * @public
 */
export interface CaptureOptions {
  /** The file name of the capture: lower-case letters, digits, and hyphens. */
  name: string;
  /** Returns a new store with the schemas of the application. The capture store of the test. */
  store: () => Store;
}

/**
 * @public
 */
export interface RelayOptions {
  router: Router;
  allowUnguarded?: boolean;
  /** Makes the relay dynamic: the scene is captured as a seed and behaviors. */
  capture?: CaptureOptions;
  /** @internal */
  __experiment?: RelayExperiment;
}

/**
 * @summary What a dynamic relay captures: the seed of a program and the behaviors of its routes.
 * @public
 */
export interface Capture {
  seed: Seed;
  behaviors: CapturedBehaviors[];
}

/**
 * @summary The behaviors that a capture holds for one route, one for each request to the route, in order.
 * @public
 */
export interface CapturedBehaviors {
  method: ProgramMethod;
  route: string;
  each: Behavior[];
}

const CAPTURE_NAME = /^[a-z0-9][a-z0-9-]{0,99}$/;

/**
 * Each test writes the whole file of its capture, so one test owns a capture
 * name. The map lives as long as the page.
 */
const CAPTURE_OWNERS = new Map<string, string>();

/**
 * The experiments capture one scene in each option, under one name.
 * @internal
 */
export function __forgetCaptureOwners(): void {
  CAPTURE_OWNERS.clear();
}

function entryFor(context: object): TestEntry {
  const test = TEST_IDS.get(context);
  if (!test) {
    throw new Error(
      `Holodeck: cannot start a relay before the test has a testId. Call setTestId in the beforeEach hook of the suite.`
    );
  }
  return test;
}

/**
 * Marks a test as relayed. While the suite records, each request of the test
 * that no mock owns goes to the upstream that the holodeck server was launched
 * with, and its validated and sanitized answer becomes a fixture. In replay
 * nothing runs.
 *
 * With `capture`, the relay is dynamic. Each answer goes into a capture store,
 * the route handlers build the recorded responses from that store, and the
 * scene is written as a capture file that `fromCapture` turns into a program.
 *
 * @public
 */
export function startRelay(context: object, options: RelayOptions): void {
  // The experiments of the proof of concept select the options that the design did not take, so one
  // of them can turn a rule off. `experiments/run.mjs` and the control tests set the flag.
  if (
    options?.__experiment !== undefined &&
    (globalThis as { __HOLODECK_RELAY_EXPERIMENT__?: boolean }).__HOLODECK_RELAY_EXPERIMENT__ !== true
  ) {
    throw new Error(
      'Holodeck: `__experiment` is not a relay option. The options are router, allowUnguarded, and capture.'
    );
  }
  if (!(options?.router instanceof Router)) {
    throw new Error('Holodeck: startRelay needs a router. Call startRelay(this, { router }).');
  }
  const { capture } = options;
  if (capture !== undefined) {
    if (!capture || typeof capture.name !== 'string' || !CAPTURE_NAME.test(capture.name)) {
      throw new Error(
        `Holodeck: \`capture.name\` is the file name of the capture. Use lower-case letters, digits, and hyphens, 100 characters at most, such as "users-scene". Received ${JSON.stringify(capture?.name)}.`
      );
    }
    if (typeof capture.store !== 'function') {
      throw new Error(
        `Holodeck: \`capture.store\` must be a function that returns a new Store with the application's schemas, such as store: () => new Store().`
      );
    }
  }
  const test = entryFor(context);
  if (test.program) {
    throw new Error(
      `Holodeck: this test already started ${test.program.label ?? 'a program'}. A test starts one program or one relay.`
    );
  }
  for (const counts of Object.values(test.request)) {
    if (Object.keys(counts).length) {
      throw new Error(`Holodeck: cannot start a relay after the test issued a request. Start the relay first.`);
    }
  }
  if (capture) {
    const owner = CAPTURE_OWNERS.get(capture.name);
    if (owner !== undefined && owner !== test.id) {
      throw new Error(
        `Holodeck: another test of this run already uses the capture name "${capture.name}". Each test writes the whole file of its capture, so one test owns a capture name. Use another name.`
      );
    }
    CAPTURE_OWNERS.set(capture.name, test.id);
  }
  test.program = capture ? startCapture(test, options, capture) : new StaticRelay(test, options);
}

// ---------------------------------------------------------------------------
// The upstream
// ---------------------------------------------------------------------------

interface UpstreamAnswer {
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body: unknown;
}

interface RelayedRequest {
  test: TestEntry;
  options: RelayOptions;
  number: number;
  /** `METHOD /path?query` */
  label: string;
  /** `METHOD /pattern`, or `null` when no route matched */
  routeKey: string | null;
  handler: ProtocolMembers | null;
  request: Request;
  url: URL;
  text: string | null;
}

function unguardedMessage(label: string, routeKey: string | null): string {
  return routeKey
    ? `Holodeck: ${label} has no safety protocol in this relay, so nothing was sent to the upstream. Add \`protocols\` with a \`response\` schema to the route handler for ${routeKey}, or pass \`allowUnguarded: true\` to startRelay.`
    : `Holodeck: ${label} has no route in this relay, so nothing was sent to the upstream. Add the route to the router with a handler that declares \`protocols\`, or pass \`allowUnguarded: true\` to startRelay.`;
}

/**
 * Thrown for a request that the relay does not answer, because the server has
 * no `relay`. The request then reads its committed fixture.
 */
class RelayOff extends Error {}

/** A relay has no `after` behavior of its own, and the browser did not wait. */
const NOT_SERVED: ProgramServed = { waited: 0 };

/**
 * The hosts whose server answered that it has no `relay`. The set prints the
 * note once. It does not stop a later request: the server can launch again
 * with a relay while the page stays open.
 */
const HOSTS_WITH_NO_RELAY = new Set<string>();

async function getRelayFailure(response: Response, label: string, options?: RelayOptions): Promise<string> {
  try {
    const { errors } = (await response.json()) as { errors?: { code?: string; detail?: string }[] };
    if (options && errors?.[0]?.code === 'RELAY_NOT_CONFIGURED' && options.__experiment?.noRelay !== 'fail') {
      if (!HOSTS_WITH_NO_RELAY.has(config.host)) {
        HOSTS_WITH_NO_RELAY.add(config.host);
        // oxlint-disable-next-line no-console
        console.info(
          'Holodeck: the server was launched without `relay`, so each test that starts a relay reads its committed fixtures.'
        );
      }
      throw new RelayOff();
    }
    if (errors?.[0]?.detail) {
      return errors[0].detail;
    }
  } catch (e) {
    if (e instanceof RelayOff) {
      throw e;
    }
    // fall through
  }
  return `the server did not relay ${label} (${response.status}). Does this version of the holodeck server support \`relay\`?`;
}

function postToHolodeck(test: TestEntry, endpoint: string, number: number, body: string): Promise<Response> {
  return fetch(`${config.host}${endpoint}?__xTestId=${test.id}&__xTestRequestNumber=${number}`, {
    method: 'POST',
    body,
    mode: 'cors',
    credentials: 'omit',
    referrerPolicy: '',
  });
}

/**
 * Sends one request to the upstream through the server, and returns the
 * validated and sanitized answer. The request already passed its `request`
 * schema.
 */
async function askUpstream(relayed: RelayedRequest): Promise<UpstreamAnswer> {
  const { test, options, number, label, routeKey, handler, request, url, text } = relayed;
  const experiment = options.__experiment ?? {};
  const allowUnguarded = options.allowUnguarded === true || experiment.unguarded === 'relay';

  // 1. an unguarded request never reaches the upstream
  if (!canGuard(handler) && !allowUnguarded) {
    throw new Error(unguardedMessage(label, routeKey));
  }

  // 2. the server forwards the request. The credentials are there, not here.
  const response = await postToHolodeck(
    test,
    '__relay',
    number,
    JSON.stringify({
      method: request.method,
      url: url.pathname + url.search,
      headers: Object.fromEntries(request.headers.entries()),
      body: text,
    })
  );
  if (!response.ok) {
    throw new Error(`Holodeck: ${await getRelayFailure(response, label, options)}`);
  }
  const upstream = (await response.json()) as {
    status: number;
    statusText: string;
    headers: Record<string, string>;
    body: string | null;
  };

  let body: unknown;
  try {
    body = upstream.body === null ? null : JSON.parse(upstream.body);
  } catch {
    throw new Error(
      `Holodeck: the upstream answered ${label} with status ${upstream.status} and a body that is not valid JSON. Nothing was recorded.`
    );
  }

  // 3. validate, then sanitize
  const protocols: SafetyProtocols | null = responseProtocols(handler, routeKey ?? label, request, {
    status: upstream.status,
    headers: new Headers(upstream.headers),
    body,
  });

  if (!protocols?.response && !allowUnguarded) {
    throw new Error(unguardedMessage(label, routeKey));
  }

  if (protocols?.response) {
    const result = await protocols.response['~standard'].validate(body);
    if (result.issues) {
      throw new Error(
        `Holodeck: the response to ${label} (status ${upstream.status}) failed its safety protocol and was not recorded.\n${formatIssues(result.issues, body)}`
      );
    }
    // The output of the schema replaces the body of a real response, so a
    // schema that lists the allowed members removes each other member.
    if (experiment.schemaOutput !== 'discard') {
      body = result.value;
    }
  }
  if (protocols?.sanitize) {
    body = await protocols.sanitize(body, request);
    // A fixture holds a JSON object. A sanitizer with no `return` gives `undefined`.
    let json: string | undefined;
    try {
      json = JSON.stringify(body);
    } catch {
      // reported below
    }
    if (body !== null && (typeof body !== 'object' || json === undefined)) {
      throw new Error(
        `Holodeck: \`sanitize\` of the route handler for ${routeKey ?? label} returned ${body === undefined ? 'undefined' : 'a value that is not a JSON object'} for ${label}. Nothing was recorded. Return the body from \`sanitize\`.`
      );
    }
    body = json === undefined ? null : (JSON.parse(json) as unknown);
  }

  return { status: upstream.status, statusText: upstream.statusText, headers: upstream.headers, body };
}

// ---------------------------------------------------------------------------
// Static relay
// ---------------------------------------------------------------------------

class StaticRelay implements StartedProgram {
  declare readonly name: null;
  declare readonly label: string;
  declare private test: TestEntry;
  declare private options: RelayOptions;

  constructor(test: TestEntry, options: RelayOptions) {
    this.name = null;
    this.label = 'a relay';
    this.test = test;
    this.options = options;
  }

  async serve(slot: ProgramSlot): Promise<ProgramServed> {
    try {
      await this.relay(slot);
    } catch (e) {
      if (!(e instanceof RelayOff)) {
        throw e;
      }
    }
    return NOT_SERVED;
  }

  private async relay(slot: ProgramSlot): Promise<void> {
    const { method, key, number } = slot;
    const { options, test } = this;
    const url = new URL(slot.request.url!, window.location?.href ?? config.host);
    const label = `${method} ${url.pathname}${url.search}`;

    const text = slot.request.body ?? null;
    if (text !== null && typeof text !== 'string') {
      throw new Error(
        `Holodeck: ${label} has a body that is not a string. A fixture matches on the request text, so the relay needs the body as a string. Pass JSON.stringify(body).`
      );
    }
    const request = new Request(url, {
      method,
      headers: new Headers(slot.request.headers),
      body: method === 'GET' || method === 'HEAD' ? null : text,
    });

    const matched = matchRoute(options.router, method, url.pathname);
    const routeKey = matched ? `${matched.route.method} ${matched.route.pattern}` : null;
    // A static relay reads the protocols of the handler. It does not call `request`.
    const handler = matched ? await loadHandler(matched.route) : null;

    await validateRequest(
      handler,
      routeKey ?? label,
      request,
      text,
      `Holodeck: the request ${label} failed its safety protocol and was not sent to the upstream.`
    );

    const answer = await askUpstream({ test, options, number, label, routeKey, handler, request, url, text });

    const sanitizeRequest = options.__experiment?.sanitizeRequest;
    await recordFixture(test, number, {
      status: answer.status,
      statusText: answer.statusText,
      headers: answer.headers,
      body: text === null ? null : sanitizeRequest ? sanitizeRequest(text) : text,
      method,
      url: key,
      response: answer.body,
      source: 'relay',
    });
  }
}

// ---------------------------------------------------------------------------
// Dynamic relay
// ---------------------------------------------------------------------------

function isResource(value: unknown): value is SeedResource {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as SeedResource).type === 'string' &&
    typeof (value as SeedResource).id === 'string'
  );
}

/**
 * The resources of a JSON:API document: its primary data and its included resources.
 */
function resourcesOf(body: unknown): SeedResource[] {
  if (!body || typeof body !== 'object') {
    return [];
  }
  const { data, included } = body as { data?: unknown; included?: unknown };
  return [...(Array.isArray(data) ? data : [data]), ...(Array.isArray(included) ? included : [])].filter(isResource);
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * The part of a resource that the stored resource does not have yet.
 */
function deltaOf(existing: SeedResource | null, incoming: SeedResource): SeedResource | null {
  if (!existing) {
    return incoming;
  }
  const delta: SeedResource = { type: incoming.type, id: incoming.id };
  for (const member of ['attributes', 'relationships'] as const) {
    const changed: Record<string, unknown> = {};
    for (const [name, value] of Object.entries(incoming[member] ?? {})) {
      if (!same(existing[member]?.[name], value)) {
        changed[name] = value;
      }
    }
    if (Object.keys(changed).length) {
      (delta as unknown as Record<string, unknown>)[member] = changed;
    }
  }
  return delta.attributes || delta.relationships ? delta : null;
}

/**
 * A capture store holds what the schemas of the application have. A member
 * that they do not have is a member that the safety protocol let through and
 * that no route handler can give back, so the request fails and names it.
 */
function knownMembers(store: Store, resource: SeedResource, label: string, routeKey: string, drop: boolean): SeedResource {
  let names: ReturnType<typeof fieldNamesOf>;
  try {
    names = fieldNamesOf(store, resource.type);
  } catch {
    throw new Error(
      `Holodeck: the upstream answered ${label} with a resource of the type "${resource.type}", and the capture store has no schema for that type. ` +
        `Add the schema to the store of \`capture\`, or remove the resource in \`sanitize\` of the route handler for ${routeKey}.`
    );
  }
  const result: SeedResource = { ...resource };
  for (const member of ['attributes', 'relationships'] as const) {
    const values = resource[member];
    if (!values) {
      continue;
    }
    const kept: Record<string, unknown> = {};
    for (const [name, value] of Object.entries(values)) {
      if (names[member].includes(name)) {
        kept[name] = value;
      } else if (!drop) {
        const what = member === 'attributes' ? 'attribute' : 'relationship';
        throw new Error(
          `Holodeck: the upstream answered ${label} with the ${what} "${name}" on a resource of the type "${resource.type}", and the schema of the capture store has no such ${what}. ` +
            `Nothing was recorded. Remove it in the \`response\` schema or in \`sanitize\` of the route handler for ${routeKey}, or add it to the schema. ` +
            `The ${member} are: ${names[member].join(', ')}.`
        );
      }
    }
    (result as unknown as Record<string, unknown>)[member] = kept;
  }
  return result;
}

function startCapture(test: TestEntry, options: RelayOptions, capture: CaptureOptions): StartedProgram {
  const experiment = options.__experiment ?? {};
  // The capture store starts empty. The upstream fills it.
  const program = createProgram({ name: capture.name, store: capture.store, seed: () => [], router: options.router });

  // Each resource as the test first saw it. A later answer for it is a patch of its request, so a
  // program from the capture answers each read with the state of that moment.
  const firstSeen = new Map<string, SeedResource>();
  const behaviors = new Map<string, CapturedBehaviors>();
  let seed: Seed | null = null;
  const seedOf = (): Seed => [...firstSeen.values()];

  function remember(routeKey: string, routeRequestNumber: number, behavior: Behavior): void {
    if (!Object.keys(behavior).length) {
      return;
    }
    let entry = behaviors.get(routeKey);
    if (!entry) {
      const [method, route] = routeKey.split(' ') as [ProgramMethod, string];
      entry = { method, route, each: [] };
      behaviors.set(routeKey, entry);
    }
    // one behavior for each request to the route, so that the list follows the request order
    while (entry.each.length < routeRequestNumber) {
      entry.each.push({});
    }
    entry.each[routeRequestNumber] = behavior;
  }

  async function feed(fed: FedRequest): Promise<Behavior> {
    const { slot, routeKey, routeRequestNumber, handler, request, text, store } = fed;
    const url = new URL(request.url);
    const label = `${request.method} ${url.pathname}${url.search}`;
    const answer = await askUpstream({
      test,
      options,
      number: slot.number,
      label,
      routeKey,
      handler,
      request,
      url,
      text,
    });

    let behavior: Behavior = {};
    if (answer.status >= 400) {
      // The upstream refused the request. The program repeats the refusal.
      behavior = {
        error: {
          status: answer.status,
          statusText: answer.statusText,
          headers: answer.headers,
          ...(answer.body === null ? {} : { body: answer.body as NonNullable<Behavior['error']>['body'] }),
        },
      };
    } else {
      const resources = resourcesOf(answer.body).map((resource) =>
        knownMembers(store, resource, label, routeKey, experiment.captureFields === 'drop')
      );
      const mutation = isMutation(request);
      const created: SeedResource[] = [];
      const patch: Seed = [];
      if (seed === null && !mutation) {
        // A read before the first mutation extends the seed with each resource that is new. A
        // resource that the store has and that the answer changes is a patch of this read.
        for (const resource of resources) {
          const existing = findResource(store, resource.type, resource.id);
          if (!existing) {
            pushResources(store, [resource]);
            firstSeen.set(`${resource.type}:${resource.id}`, JSON.parse(JSON.stringify(findResource(store, resource.type, resource.id))) as SeedResource);
            continue;
          }
          const delta = deltaOf(existing, resource);
          if (delta) {
            patch.push(delta);
            pushResources(store, [delta]);
          }
        }
      } else {
        // The first mutation closes the seed, before the mutation applies.
        seed ??= seedOf();
        // From here on, the upstream changes the program through behaviors. For a mutation, the
        // patch holds each resource of the answer as the answer gives it: the handler writes
        // first, and the patch then sets each member that the upstream answered, also a member
        // that the upstream kept and the handler changed. For a read, the patch holds what changed.
        for (const resource of resources) {
          const existing = findResource(store, resource.type, resource.id);
          const delta = mutation && experiment.capturePatch !== 'delta' ? resource : deltaOf(existing, resource);
          if (delta) {
            patch.push(delta);
          }
          if (!existing) {
            created.push(resource);
          }
        }
        // The ids that the upstream gave, for the `mintId` calls of the handler,
        // for each type: a handler can mint the id of another type first. A read
        // creates no resource, so it gets no id.
        if (mutation && created.length && !(created.length > 1 && experiment.captureIds === 'single')) {
          const ids: Record<string, string | string[]> = {};
          for (const { type, id } of created) {
            const known = ids[type];
            ids[type] = known === undefined ? id : [...(Array.isArray(known) ? known : [known]), id];
          }
          behavior.id = ids;
        }
      }
      if (patch.length) {
        behavior.patch = patch;
      }
    }

    remember(routeKey, routeRequestNumber, behavior);
    await writeCapture(test, slot.number, capture.name, experiment.captureFormat ?? 'json', {
      seed: seed ?? seedOf(),
      behaviors: [...behaviors.values()],
    });

    if (experiment.captureRecords === 'upstream') {
      // records the answer of the upstream in place of the answer of the handler
      return {
        error: {
          status: answer.status,
          statusText: answer.statusText,
          headers: answer.headers,
          body: answer.body as NonNullable<Behavior['error']>['body'],
        },
        ...behavior,
      };
    }
    return behavior;
  }

  const run = new ProgramRun(program, definitionOf(program), test, feed);
  return {
    name: run.name,
    label: run.label,
    async serve(slot) {
      try {
        return await run.serve(slot);
      } catch (e) {
        if (!(e instanceof RelayOff)) {
          throw e;
        }
        return NOT_SERVED;
      }
    },
  };
}

/**
 * Writes the capture. The relay writes it after each request, so the file
 * holds the scene up to the last request and no hook waits for the end of the
 * test.
 */
async function writeCapture(
  test: TestEntry,
  number: number,
  name: string,
  format: 'json' | 'module' | 'console',
  capture: Capture
): Promise<void> {
  if (format === 'console') {
    // oxlint-disable-next-line no-console
    console.log(`Holodeck capture "${name}":\n${JSON.stringify(capture, null, 2)}`);
    return;
  }
  const response = await postToHolodeck(test, '__generate', number, JSON.stringify({ name, capture }));
  if (!response.ok) {
    throw new Error(`Holodeck: ${await getRelayFailure(response, `the capture "${name}"`)}`);
  }
}

/**
 * Turns a capture file into the `seed` and the `behaviors` of a program.
 *
 * ```ts
 * export const usersScene = createProgram({
 *   name: 'users scene',
 *   store: () => new TestStore(),
 *   router,
 *   ...fromCapture(() => import('../holodeck/generated/users-scene.json')),
 * });
 * ```
 *
 * The file loads only when a test boots the program while the suite records.
 *
 * @summary Turns a capture file into the seed and the behaviors of a program.
 * @public
 */
export function fromCapture(load: () => unknown): {
  seed: () => Promise<Seed>;
  behaviors: (r: BehaviorMap) => void;
} {
  if (typeof load !== 'function') {
    throw new Error(
      `Holodeck: fromCapture() needs a function that loads the capture file, so that replay does not load it. Use fromCapture(() => import('./generated/users-scene.json')).`
    );
  }
  let capture: Capture | null = null;
  return {
    async seed() {
      const loaded = (await load()) as { default?: unknown } | null;
      const value = (loaded && typeof loaded === 'object' && 'default' in loaded ? loaded.default : loaded) as Capture;
      if (!value || !Array.isArray(value.seed) || !Array.isArray(value.behaviors)) {
        throw new Error(
          `Holodeck: fromCapture() did not load a capture. A capture file holds { "seed": [...], "behaviors": [...] }, as a dynamic relay writes it.`
        );
      }
      capture = value;
      return value.seed;
    },
    // A program loads its seed before it defines its behaviors.
    behaviors(r) {
      for (const { method, route, each } of capture!.behaviors) {
        r[method](route, each);
      }
    },
  };
}
