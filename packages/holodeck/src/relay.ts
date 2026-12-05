/**
 * @module
 * @summary Proof of concept for the RFC "Recording Holodeck Mocks Against a Real API": `startRelay`, safety
 * protocols on Standard Schema v1, and a stand-in for the HoloPrograms `Router`.
 */
import type { ObjectValue, Value } from '@warp-drive/core/types/json/raw';

import type { InterceptedRequest } from './index';
import { fetchFromHolodeck, getHost, recordInterceptedFixture, setRequestIntercept } from './index';

// ---------------------------------------------------------------------------
// Standard Schema v1, copied from https://standardschema.dev as the spec
// invites. Holodeck adds no dependency.
// ---------------------------------------------------------------------------

/**
 * @public
 */
export interface StandardSchemaV1<Input = unknown, Output = Input> {
  readonly '~standard': StandardSchemaV1Props<Input, Output>;
}

/**
 * @public
 */
export interface StandardSchemaV1Props<Input = unknown, Output = Input> {
  readonly version: 1;
  readonly vendor: string;
  readonly validate: (value: unknown) => StandardResult<Output> | Promise<StandardResult<Output>>;
  readonly types?: { readonly input: Input; readonly output: Output } | undefined;
}

/**
 * @public
 */
export type StandardResult<Output> =
  | { readonly value: Output; readonly issues?: undefined }
  | { readonly issues: ReadonlyArray<StandardIssue> };

/**
 * @public
 */
export interface StandardIssue {
  readonly message: string;
  readonly path?: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }> | undefined;
}

/**
 * The output type of a schema.
 *
 * @public
 */
export type InferOutput<Schema extends StandardSchemaV1> = NonNullable<Schema['~standard']['types']>['output'];

// ---------------------------------------------------------------------------
// Safety protocols
// ---------------------------------------------------------------------------

/**
 * @public
 */
export interface SafetyProtocols<Body = unknown> {
  request?: StandardSchemaV1;
  response?: StandardSchemaV1<unknown, Body>;
  sanitize?: (body: Body, request: Request) => ObjectValue | Promise<ObjectValue>;
}

/**
 * Returns its argument. It exists so that TypeScript infers the type of the
 * `sanitize` parameter from the `response` schema.
 *
 * @public
 */
export function protocol<Body>(protocols: SafetyProtocols<Body>): SafetyProtocols<Body> {
  return protocols;
}

/**
 * What `responseProtocol` receives.
 *
 * @public
 */
export interface RelayedResponse {
  status: number;
  headers: Headers;
  body: unknown;
}

/**
 * Stands in for the `ProgramContext` of the HoloPrograms RFC.
 *
 * @public
 */
export type ProgramContext = unknown;

/**
 * Stands in for the `HandlerResult` of the HoloPrograms RFC.
 *
 * @public
 */
export interface HandlerResult {
  status?: number;
  statusText?: string;
  headers?: Record<string, string>;
  body: ObjectValue | null;
}

/**
 * The `RouteHandler` of the HoloPrograms RFC, with the three members that RFC
 * reserves filled in. `request` is optional here: a relay never calls it.
 *
 * @public
 */
export interface RouteHandler {
  request?(ctx: ProgramContext, request: Request): HandlerResult | Promise<HandlerResult>;
  // `any` lets a handler hold protocols with different body types
  // oxlint-disable-next-line no-explicit-any
  protocols?: SafetyProtocols<any> | Record<string, SafetyProtocols<any>>;
  requestProtocol?: (request: Request) => string;
  responseProtocol?: (request: Request, response: RelayedResponse) => string;
}

// ---------------------------------------------------------------------------
// Router. A stand-in with the surface of the HoloPrograms RFC.
// ---------------------------------------------------------------------------

/**
 * @public
 */
export type ProgramMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'QUERY';

/**
 * @public
 */
export type LazyHandler = () => RouteHandler | Promise<RouteHandler>;

/**
 * @public
 */
export type RouteMap = { [M in ProgramMethod]: (pattern: string, handler: LazyHandler) => void };

const METHODS: ProgramMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'QUERY'];

interface Route {
  method: ProgramMethod;
  source: string;
  pattern: URLPattern;
  load: LazyHandler;
  handler: Promise<RouteHandler> | null;
}

const ROUTES = new WeakMap<Router, { define: ((r: RouteMap) => void) | null; routes: Route[] }>();

/**
 * @public
 */
export class Router {
  constructor(define: (r: RouteMap) => void) {
    ROUTES.set(this, { define, routes: [] });
  }
}

function matchRoute(router: Router, method: string, pathname: string): Route | null {
  const state = ROUTES.get(router)!;
  if (state.define) {
    const map = {} as RouteMap;
    for (const m of METHODS) {
      map[m] = (source, load) => {
        state.routes.push({ method: m, source, pattern: new URLPattern({ pathname: source }), load, handler: null });
      };
    }
    state.define(map);
    state.define = null;
  }
  return state.routes.find((route) => route.method === method && route.pattern.test({ pathname })) ?? null;
}

// ---------------------------------------------------------------------------
// startRelay
// ---------------------------------------------------------------------------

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
}

/**
 * @public
 */
export interface RelayOptions {
  router: Router;
  allowUnguarded?: boolean;
  /** @internal */
  __experiment?: RelayExperiment;
}

/**
 * Marks a test as relayed. While the suite records, each request of the test
 * that no mock owns goes to the upstream that the holodeck server was launched
 * with, and its validated and sanitized answer becomes a fixture. In replay
 * nothing runs.
 *
 * @public
 */
export function startRelay(context: object, options: RelayOptions): void {
  if (!(options?.router instanceof Router)) {
    throw new Error('Holodeck: startRelay needs a router. Call startRelay(this, { router }).');
  }
  setRequestIntercept(context, 'relay', (info) => relay(context, options, info));
}

function formatIssues(issues: ReadonlyArray<StandardIssue>): string {
  return issues
    .map((issue) => {
      const path = (issue.path ?? [])
        .map((segment) => String(typeof segment === 'object' ? segment.key : segment))
        .join('.');
      return `  ${path ? `${path}: ` : ''}${issue.message}`;
    })
    .join('\n');
}

const PROTOCOL_MEMBERS = ['request', 'response', 'sanitize'];

function isSingleProtocol(protocols: NonNullable<RouteHandler['protocols']>): protocols is SafetyProtocols {
  return PROTOCOL_MEMBERS.some((member) => {
    const value = (protocols as Record<string, unknown>)[member];
    return typeof value === 'function' || (typeof value === 'object' && value !== null && '~standard' in value);
  });
}

/**
 * Checks a handler once, when a request first matches its route.
 */
function checkHandler(handler: RouteHandler, routeLabel: string): void {
  const { protocols } = handler;
  if (!protocols || isSingleProtocol(protocols)) {
    return;
  }
  const named = Object.values(protocols);
  for (const name of Object.keys(protocols)) {
    if (PROTOCOL_MEMBERS.includes(name)) {
      throw new Error(
        `Holodeck: the route handler for ${routeLabel} names a protocol "${name}". The names request, response, and sanitize belong to a protocol. Use another name.`
      );
    }
  }
  if (!handler.responseProtocol) {
    throw new Error(
      `Holodeck: the route handler for ${routeLabel} declares named protocols without \`responseProtocol\`. Add \`responseProtocol(request, response)\` and return the name of the protocol for that response.`
    );
  }
  if (!handler.requestProtocol && named.some((p) => p.request)) {
    throw new Error(
      `Holodeck: the route handler for ${routeLabel} declares named protocols with a \`request\` schema, but no \`requestProtocol\`. Add \`requestProtocol(request)\` and return the name of the protocol for that request.`
    );
  }
}

function pickProtocol(
  handler: RouteHandler | null,
  routeLabel: string,
  selector: 'requestProtocol' | 'responseProtocol',
  pick: () => string | undefined
): SafetyProtocols | null {
  const protocols = handler?.protocols;
  if (!protocols) {
    return null;
  }
  if (isSingleProtocol(protocols)) {
    return protocols;
  }
  const name = pick();
  if (name === undefined) {
    return null;
  }
  const picked = protocols[name];
  if (!picked) {
    throw new Error(
      `Holodeck: \`${selector}\` of the route handler for ${routeLabel} returned "${name}", which is not one of its protocols: ${Object.keys(protocols).join(', ')}.`
    );
  }
  return picked;
}

async function relay(context: object, options: RelayOptions, info: InterceptedRequest): Promise<void> {
  const experiment = options.__experiment ?? {};
  const { method, requestNumber } = info;

  const base = typeof location === 'object' && location?.href ? location.href : getHost();
  const absolute = new URL(info.url, base);
  // the key the server builds for this request when it replays it
  const searchParams = absolute.searchParams.toString();
  const fixtureUrl = (absolute.pathname + (searchParams ? `?${searchParams}` : '')).slice(1);
  const label = `${method} ${absolute.pathname}${absolute.search}`;

  const text = info.request.body ?? null;
  if (text !== null && typeof text !== 'string') {
    throw new Error(
      `Holodeck: ${label} has a body that is not a string. A fixture matches on the request text, so the relay needs the body as a string. Pass JSON.stringify(body).`
    );
  }
  const headers = new Headers(info.request.headers);
  const request = new Request(absolute, {
    method,
    headers,
    body: method === 'GET' || method === 'HEAD' ? null : text,
  });

  // 1. find the guard
  const route = matchRoute(options.router, method, absolute.pathname);
  let handler: RouteHandler | null = null;
  let routeLabel = label;
  if (route) {
    routeLabel = `${route.method} ${route.source}`;
    route.handler ??= Promise.resolve(route.load()).then((loaded) => {
      checkHandler(loaded, routeLabel);
      return loaded;
    });
    handler = await route.handler;
  }

  const requestProtocols = pickProtocol(handler, routeLabel, 'requestProtocol', () =>
    handler?.requestProtocol?.(request)
  );

  // 2. a bad request never reaches the upstream. The schema checks the request.
  // It does not change it: the text the test sent is what the relay forwards
  // and what the fixture matches on.
  if (requestProtocols?.request) {
    const result = await requestProtocols.request['~standard'].validate(text === null ? null : JSON.parse(text));
    if (result.issues) {
      throw new Error(
        `Holodeck: the request ${label} failed its safety protocol and was not sent to the upstream.\n${formatIssues(result.issues)}`
      );
    }
  }

  const allowUnguarded = options.allowUnguarded === true || experiment.unguarded === 'relay';
  const mayBeGuarded = handler?.protocols
    ? !isSingleProtocol(handler.protocols) || Boolean(handler.protocols.response)
    : false;
  if (!mayBeGuarded && !allowUnguarded) {
    throw new Error(unguardedMessage(label, route ? routeLabel : null));
  }

  // 3. the server forwards the request. The credentials are there, not here.
  const relayed = await fetchFromHolodeck(
    context,
    '__relay',
    requestNumber,
    JSON.stringify({
      method,
      url: absolute.pathname + absolute.search,
      headers: Object.fromEntries(headers.entries()),
      body: text,
    })
  );
  if (!relayed.ok) {
    throw new Error(`Holodeck: ${await getRelayFailure(relayed, label)}`);
  }
  const upstream = (await relayed.json()) as {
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

  // 4. validate, then sanitize
  const responseProtocols = pickProtocol(handler, routeLabel, 'responseProtocol', () =>
    handler?.responseProtocol?.(request, { status: upstream.status, headers: new Headers(upstream.headers), body })
  );

  if (!responseProtocols?.response && !allowUnguarded) {
    throw new Error(unguardedMessage(label, route ? routeLabel : null));
  }

  if (responseProtocols?.response) {
    const result = await responseProtocols.response['~standard'].validate(body);
    if (result.issues) {
      throw new Error(
        `Holodeck: the response to ${label} (status ${upstream.status}) failed its safety protocol and was not recorded.\n${formatIssues(result.issues)}`
      );
    }
    if (experiment.schemaOutput !== 'discard') {
      body = result.value;
    }
  }
  if (responseProtocols?.sanitize) {
    body = await responseProtocols.sanitize(body, request);
  }

  // 5. the record endpoint writes the fixture, as it writes every fixture
  await recordInterceptedFixture(context, requestNumber, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: upstream.headers,
    body: text === null ? null : experiment.sanitizeRequest ? experiment.sanitizeRequest(text) : text,
    method,
    url: fixtureUrl,
    response: body as Record<string, Value> | null,
    source: 'relay',
  });
}

function unguardedMessage(label: string, routeLabel: string | null): string {
  return routeLabel
    ? `Holodeck: ${label} has no safety protocol in this relay, so nothing was sent to the upstream. Add \`protocols\` with a \`response\` schema to the route handler for ${routeLabel}, or pass \`allowUnguarded: true\` to startRelay.`
    : `Holodeck: ${label} has no route in this relay, so nothing was sent to the upstream. Add the route to the router with a handler that declares \`protocols\`, or pass \`allowUnguarded: true\` to startRelay.`;
}

async function getRelayFailure(response: Response, label: string): Promise<string> {
  try {
    const { errors } = (await response.json()) as { errors?: { detail?: string }[] };
    if (errors?.[0]?.detail) {
      return errors[0].detail;
    }
  } catch {
    // fall through
  }
  return `the server did not relay ${label} (${response.status}). Does this version of the holodeck server support \`relay\`?`;
}
