/**
 * @module
 * @summary HoloPrograms: `createProgram`, `startProgram`, `updateProgram` and `Router`, which answer the requests of a
 * Holodeck test from a per-test WarpDrive store while the suite records.
 */
import type { Store } from '@warp-drive/core';
import { recordIdentifierFor } from '@warp-drive/core';
import type { ResourceKey } from '@warp-drive/core/types/identifier';
import type { ObjectValue } from '@warp-drive/core/types/json/raw';

import { getIsRecording } from '.';
import { isMutation } from './-private/mutation';
import {
  checkProtocols,
  formatIssues,
  type ProtocolMembers,
  responseProtocols,
  validateRequest,
} from './-private/protocols';
import {
  type ProgramServed,
  type ProgramSlot,
  recordFixture,
  type StartedProgram,
  TEST_IDS,
  type TestEntry,
  usage,
} from './-private/state';
import { STATUS_TEXT_FOR } from './-private/status-text';

/**
 * @summary Identifies one resource in a seed or in a relationship of a seed resource.
 * @public
 */
export interface SeedIdentifier {
  type: string;
  id: string;
}

/**
 * @summary One relationship of a seed resource.
 * @public
 */
export interface SeedRelationship {
  data?: SeedIdentifier | SeedIdentifier[] | null;
  links?: ObjectValue;
  meta?: ObjectValue;
}

/**
 * @summary A JSON:API resource object with an id and no lid, as a seed holds it and as a route handler reads and
 * writes it.
 * @public
 */
export interface SeedResource {
  type: string;
  id: string;
  /**
   * Typed as the response of a mock helper is typed, so that an inline seed with resources of
   * several types compiles under TypeScript 7. That compiler gives each element of such an array
   * the keys of the others, as optional keys of type `undefined`, which a JSON value type rejects.
   */
  attributes?: Record<string, unknown>;
  /** `undefined` is allowed for a relationship, for the reason given on `attributes`. */
  relationships?: Record<string, SeedRelationship | undefined>;
  links?: ObjectValue;
  meta?: ObjectValue;
}

/**
 * @summary The starting server state of a program.
 * @public
 */
export type Seed = SeedResource[];

/**
 * @summary A JSON:API document of seed resources, which `updateProgram` accepts in place of a seed.
 * @public
 */
export interface SeedDocument {
  data: SeedResource | SeedResource[] | null;
  included?: SeedResource[];
}

/**
 * @summary The HTTP methods a router accepts.
 * @public
 */
export type ProgramMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'QUERY';

const PROGRAM_METHODS: ProgramMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'QUERY'];

/**
 * @summary What a route handler returns: the JSON body of the response, with an optional status and headers.
 * @public
 */
export interface HandlerResult {
  status?: number;
  statusText?: string;
  headers?: Record<string, string>;
  /**
   * The JSON body, typed as the response of a mock helper is typed. `ObjectValue` rejects
   * `{ data: ctx.find(...) }`, because an interface such as `SeedResource` has no index signature.
   */
  body: Record<string, unknown> | null;
}

/**
 * @summary The resource object in `data` of a request body. A create has no id yet.
 * @public
 */
export interface BodyResource {
  type: string;
  id?: string;
  attributes?: Record<string, unknown>;
  relationships?: Record<string, SeedRelationship | undefined>;
}

// prettier-ignore
type Letter = 'a' | 'b' | 'c' | 'd' | 'e' | 'f' | 'g' | 'h' | 'i' | 'j' | 'k' | 'l' | 'm' | 'n' | 'o' | 'p' | 'q' | 'r' | 's' | 't' | 'u' | 'v' | 'w' | 'x' | 'y' | 'z';
type Digit = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9';
type NameChar = Letter | Uppercase<Letter> | Digit | '_' | '$';
/** The name of a group ends at the first character that a `URLPattern` name cannot have. */
type TakeName<S extends string, Name extends string = ''> = S extends `${infer Char}${infer Rest}`
  ? Char extends NameChar
    ? TakeName<Rest, `${Name}${Char}`>
    : [Name, S]
  : [Name, ''];
type NamedGroups<P extends string> = P extends `${string}:${infer Rest}`
  ? TakeName<Rest> extends [infer Name extends string, infer Tail extends string]
    ? (Name extends '' ? never : Name) | NamedGroups<Tail>
    : never
  : never;

/**
 * `RouteParams<'/api/user/:id'>` is `{ readonly id: string }`. A pattern of type `string` gives a
 * record of strings.
 *
 * @summary The named groups of a route pattern, as the type of `ctx.params`.
 * @public
 */
export type RouteParams<P extends string = string> = string extends P
  ? Readonly<Record<string, string>>
  : Readonly<{ [K in NamedGroups<P> | (P extends `${string}*${string}` ? `${number}` : never)]: string }>;

/**
 * @summary What a route handler receives: the program store, the parts of the request, and helpers that read and
 * write the store in seed shape.
 * @public
 */
export interface ProgramContext<P extends string = string> {
  readonly store: Store;
  /** The named groups of the route pattern. A name that the pattern does not have throws. */
  readonly params: RouteParams<P>;
  readonly query: URLSearchParams;
  /** The parsed JSON of the request body, or `null`. */
  readonly body: unknown;
  readonly route: string;
  readonly routeRequestNumber: number;
  /** The resource object in `data` of the request body. Throws if the body has none. */
  bodyResource(): BodyResource;
  find(type: string, id: string): SeedResource | null;
  findAll(type: string): SeedResource[];
  /**
   * The resources that one relationship of a resource points to, in the order of the relationship. A to-one
   * relationship gives an array with one resource, or an empty array.
   */
  findRelated(type: string, id: string, relationship: string): SeedResource[];
  push(resources: SeedResource | Seed): void;
  remove(type: string, id: string): void;
  /** The id for a resource that the route handler creates: one more than the highest numeric id of the type. */
  mintId(type: string): string;
}

/**
 * A handler in its own module can name its route pattern, so that `ctx.params` is typed:
 * `export const GET: RouteHandler<'/api/user/:id'> = { ... }`.
 *
 * @summary Answers the requests that match one route of a router.
 * @public
 */
export interface RouteHandler<P extends string = string> extends ProtocolMembers {
  /**
   * Optional, because a static relay reads the protocols of a handler and never calls `request`.
   * A program and a dynamic relay need it.
   */
  request?(ctx: ProgramContext<P>, request: Request): HandlerResult | Promise<HandlerResult>;
}

/**
 * @summary A function that returns a route handler, called the first time a request matches the route.
 * @public
 */
export type LazyHandler<P extends string = string> = () => RouteHandler<P> | Promise<RouteHandler<P>>;

/**
 * Each method takes a URL pattern and a route handler, or a function that returns the handler.
 * `NoInfer` makes the pattern the only source of the param names, so that a handler typed for
 * another pattern does not compile.
 *
 * @summary The object a router's `define` callback receives, with one method per HTTP method.
 * @public
 */
export type RouteMap = {
  [M in ProgramMethod]: <P extends string>(pattern: P, handler: NoInfer<RouteHandler<P> | LazyHandler<P>>) => void;
};

/**
 * @summary A per-route adjustment that a program applies to the requests it serves.
 * @public
 */
export interface Behavior {
  /** Milliseconds to wait before the route handler runs. */
  requestDelay?: number;
  /** Milliseconds to wait after the route handler runs, before the response. */
  responseDelay?: number;
  error?: { status: number; statusText?: string; headers?: Record<string, string>; body?: Record<string, unknown> };
  /**
   * Runs when the response reaches the application, while the suite records.
   * It receives the context that the route handler received.
   */
  after?: (ctx: ProgramContext, request: Request) => void | Promise<void>;
  /**
   * The ids that `ctx.mintId` returns for this request, in the order of its calls. One id or a
   * list applies to each type. A record gives the ids of each type: `{ user: '3', pet: ['7', '8'] }`.
   * A capture writes the record, with the ids that the upstream gave.
   */
  id?: string | string[] | Record<string, string | string[]>;
  /**
   * What the upstream answered for this request, as resources. For this request the patch wins
   * over the route handler: holodeck writes it to the program store after each write of the
   * handler, and when the handler returns.
   */
  patch?: Seed;
}

/**
 * @summary The object a program's `behaviors` callback receives, with one method per HTTP method.
 * @public
 */
export type BehaviorMap = { [M in ProgramMethod]: (pattern: string, behavior: Behavior | Behavior[]) => void };

export interface Route {
  method: ProgramMethod;
  pattern: string;
  matcher: URLPattern;
  load: LazyHandler | null;
  handler: RouteHandler | null;
}

const ROUTER_DEFINE = new WeakMap<Router, (r: RouteMap) => void>();
const ROUTER_ROUTES = new WeakMap<Router, Route[]>();

/**
 * Maps a method and a URL pattern to a route handler. Every program shares
 * its router with the other programs that use it.
 *
 * ```ts
 * export const router = new Router((r) => {
 *   r.GET('/api/user/:id', async () => (await import('./handlers/user')).GET);
 *   r.DELETE('/api/pet/:id', {
 *     request(ctx) {
 *       ctx.remove('pet', ctx.params.id);
 *       return { body: null };
 *     },
 *   });
 * });
 * ```
 *
 * @summary Maps a method and a URL pattern to a route handler, for the programs that share it.
 * @public
 */
// A class, so that `new Router()` reads as the vision wrote it and `createProgram` can check `instanceof`.
// oxlint-disable-next-line typescript/no-extraneous-class
export class Router {
  constructor(define: (r: RouteMap) => void) {
    if (typeof define !== 'function') {
      throw new Error(
        `Holodeck: new Router() needs a function that defines the routes. Use new Router((r) => { r.GET('/api/user/:id', () => handler); }).`
      );
    }
    ROUTER_DEFINE.set(this, define);
  }
}

function normalizePattern(pattern: string): string {
  return pattern.startsWith('/') ? pattern : `/${pattern}`;
}

export function routesOf(router: Router): Route[] {
  let routes = ROUTER_ROUTES.get(router);
  if (routes) {
    return routes;
  }

  const defined: Route[] = [];
  const map = {} as RouteMap;
  for (const method of PROGRAM_METHODS) {
    map[method] = (pattern: string, handler: RouteHandler | LazyHandler) => {
      const isHandler = Boolean(handler) && typeof handler === 'object';
      if (typeof pattern !== 'string' || (!isHandler && typeof handler !== 'function')) {
        throw new Error(
          `Holodeck: r.${method}() needs a URL pattern, and a route handler or a function that returns one. ` +
            `Use r.${method}('/api/user/:id', { request(ctx) { ... } }) or ` +
            `r.${method}('/api/user/:id', async () => (await import('./handlers/user')).${method}).`
        );
      }
      if (isHandler) {
        checkHandler(handler, `${method} ${normalizePattern(pattern)}`, method);
      }
      const normalized = normalizePattern(pattern);
      if (defined.some((route) => route.method === method && route.pattern === normalized)) {
        throw new Error(`Holodeck: the router defines ${method} ${normalized} twice. Remove one definition.`);
      }
      defined.push({
        method,
        pattern: normalized,
        matcher: new URLPattern({ pathname: normalized }),
        load: typeof handler === 'function' ? handler : null,
        handler: typeof handler === 'function' ? null : handler,
      });
    };
  }
  ROUTER_DEFINE.get(router)!(map);
  routes = defined;
  ROUTER_ROUTES.set(router, routes);
  return routes;
}

/**
 * @summary The parts of a program: a store factory, a seed, a router, and optional behaviors.
 * @public
 */
export interface ProgramDefinition {
  name?: string;
  store: () => Store;
  seed: () => Seed | Promise<Seed>;
  router: Router;
  behaviors?: (r: BehaviorMap) => void;
}

/**
 * @summary A reusable API scenario that `createProgram` returns and `startProgram` accepts.
 * @public
 */
export interface Program {
  readonly name: string | null;
}

const DEFINITIONS = new WeakMap<Program, ProgramDefinition>();

export function definitionOf(program: Program): ProgramDefinition {
  return DEFINITIONS.get(program)!;
}

/**
 * Creates a program. This function is synchronous and registers nothing. The
 * store factory, the seed and the router run only when a test boots the
 * program while the suite records.
 *
 * ```ts
 * export const usersAndPets = createProgram({
 *   name: 'users and pets',
 *   store: () => new TestStore(),
 *   seed: async () => (await import('./seeds/users-and-pets')).default,
 *   router,
 * });
 * ```
 *
 * @summary Creates a reusable API scenario from a store factory, a seed and a router.
 * @public
 */
export function createProgram(definition: ProgramDefinition): Program {
  const fix = `Use createProgram({ store: () => new Store(), seed: () => [...], router }).`;
  if (!definition || typeof definition !== 'object') {
    throw new Error(`Holodeck: createProgram() needs a definition object. ${fix}`);
  }
  if (typeof definition.store !== 'function') {
    throw new Error(
      `Holodeck: createProgram() needs "store" to be a function that returns a new Store with the application's schemas. ${fix}`
    );
  }
  if (typeof definition.seed !== 'function') {
    throw new Error(
      `Holodeck: createProgram() needs "seed" to be a function that returns an array of JSON:API resource objects. ${fix}`
    );
  }
  if (!(definition.router instanceof Router)) {
    throw new Error(`Holodeck: createProgram() needs "router" to be a Router. ${fix}`);
  }
  usage.programs = true;
  const program: Program = Object.freeze({ name: definition.name ?? null });
  DEFINITIONS.set(program, definition);
  return program;
}

/**
 * Checks a route handler when the router receives it, or when its function first returns it.
 */
function checkHandler(handler: unknown, routeKey: string, method: string): asserts handler is RouteHandler {
  if (
    !handler ||
    typeof handler !== 'object' ||
    // a handler with protocols and no `request` guards a static relay
    (typeof (handler as RouteHandler).request !== 'function' && (handler as RouteHandler).protocols === undefined)
  ) {
    throw new Error(
      `Holodeck: the route ${routeKey} has no route handler. A route handler is an object with a request(ctx, request) method. ` +
        `Use r.${method}('${routeKey.slice(method.length + 1)}', { request(ctx) { return { body: { data: null } }; } }), ` +
        `or a function that returns such an object.`
    );
  }
  checkProtocols(handler as RouteHandler, routeKey);
}

/**
 * Finds the route for a request. The first route that matches wins.
 */
export function matchRoute(
  router: Router,
  method: string,
  pathname: string
): { route: Route; params: Record<string, string> } | null {
  for (const route of routesOf(router)) {
    if (route.method !== method) {
      continue;
    }
    const match = route.matcher.exec({ pathname });
    if (match) {
      const params: Record<string, string> = {};
      for (const [name, value] of Object.entries(match.pathname.groups)) {
        // An optional group that the URL does not have keeps its name, with no value.
        params[name] = value === undefined ? (undefined as unknown as string) : decodeParam(value);
      }
      return { route, params };
    }
  }
  return null;
}

/**
 * Loads the handler of a route once, and checks it.
 */
export async function loadHandler(route: Route): Promise<RouteHandler> {
  if (route.handler) {
    return route.handler;
  }
  const handler: unknown = await route.load!();
  checkHandler(handler, `${route.method} ${route.pattern}`, route.method);
  route.handler = handler;
  return handler;
}

/**
 * What a feed receives for one request, after the route matched and the
 * request passed its `request` schema.
 */
export interface FedRequest {
  slot: ProgramSlot;
  /** `METHOD /pattern` */
  routeKey: string;
  routeRequestNumber: number;
  handler: RouteHandler;
  request: Request;
  text: string | null;
  store: Store;
}

/**
 * A dynamic relay is a program whose store is fed by the upstream. The feed
 * runs before the handler of each request. It puts what the upstream answered
 * into the store, or returns it as the behavior for this request.
 */
export type Feed = (fed: FedRequest) => Promise<Behavior>;

/**
 * When holodeck writes a `patch` behavior to the store. The proof of concept
 * runs each option, to measure the decision. `write` is the selected option.
 */
export type PatchTiming = 'split' | 'write' | 'before' | 'after';
let PATCH_TIMING: PatchTiming = 'split';

/** @internal */
export function __setPatchTiming(timing: PatchTiming): void {
  PATCH_TIMING = timing;
}

function describe(name: string | null): string {
  return name === null ? 'program (unnamed)' : `program ${JSON.stringify(name)}`;
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

interface CachedResource {
  type: string;
  id: string | null;
  lid?: string;
  attributes?: ObjectValue;
  relationships?: Record<string, { data?: unknown; links?: unknown; meta?: unknown }>;
}

function toIdentifier(value: { type: string; id: string | null }): SeedIdentifier {
  return { type: value.type, id: value.id as string };
}

/**
 * The cache reports a resource with its lid, and each relationship with the
 * lids of its members. A seed and a fixture hold neither.
 */
function toSeedResource(cached: CachedResource, store?: Store): SeedResource {
  const resource: SeedResource = { type: cached.type, id: cached.id as string };
  const extras = store ? RESOURCE_EXTRAS.get(store)?.get(lidFor(cached.type, cached.id as string)) : undefined;
  if (cached.attributes && Object.keys(cached.attributes).length) {
    resource.attributes = cached.attributes;
  }
  const names = cached.relationships ? Object.keys(cached.relationships) : [];
  if (names.length) {
    resource.relationships = {};
    for (const name of names) {
      const { data, links, meta } = cached.relationships![name];
      const relationship: SeedRelationship = {};
      if (links) {
        relationship.links = links as ObjectValue;
      }
      if (data !== undefined) {
        relationship.data = Array.isArray(data)
          ? data.map(toIdentifier)
          : data === null
            ? null
            : toIdentifier(data as SeedIdentifier);
      }
      if (meta) {
        relationship.meta = meta as ObjectValue;
      }
      resource.relationships[name] = relationship;
    }
  }
  if (extras?.links) {
    resource.links = extras.links;
  }
  if (extras?.meta) {
    resource.meta = extras.meta;
  }
  return resource;
}

interface RouteBehaviors {
  every: Behavior | null;
  each: Behavior[] | null;
}

/** The methods that `@warp-drive/holodeck/mock` has a helper for. */
const MOCK_HELPERS = new Set<string>(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD']);
const BEHAVIOR_FIELDS = new Set(['requestDelay', 'responseDelay', 'error', 'after', 'id', 'patch']);

/** A request that reached the program: its route, its counter, and its behavior are fixed. */
interface Arrival {
  slot: ProgramSlot;
  store: Store;
  url: URL;
  route: Route;
  params: Record<string, string>;
  text: string | null;
  routeRequestNumber: number;
  behavior: Behavior;
}

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export class ProgramRun implements StartedProgram {
  declare readonly name: string | null;
  declare readonly label: string | undefined;
  declare private feed: Feed | null;
  declare private definition: ProgramDefinition;
  declare private test: TestEntry;
  declare private store: Store | null;
  declare private booting: Promise<Store> | null;
  declare private queue: Promise<unknown>;
  declare private arrivals: Promise<unknown>;
  declare private behaviors: Map<string, RouteBehaviors>;
  declare private routeCounts: Map<string, number>;
  /** Per type: the highest id that `ctx.mintId` returned in this test. */
  declare private minted: Map<string, bigint>;

  constructor(program: Program, definition: ProgramDefinition, test: TestEntry, feed: Feed | null = null) {
    this.name = program.name;
    this.feed = feed;
    this.label = feed ? 'a relay' : undefined;
    this.definition = definition;
    this.test = test;
    this.store = null;
    this.booting = null;
    this.queue = Promise.resolve();
    this.arrivals = Promise.resolve();
    this.behaviors = new Map();
    this.routeCounts = new Map();
    this.minted = new Map();
  }

  /**
   * Handlers run one at a time, in the order the test issued the requests,
   * so that store mutations and fixtures are the same in each recording.
   */
  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task);
    this.queue = run.catch(() => {});
    return run;
  }

  /**
   * Each request and each update arrives in the order the test issued it. An
   * arrival fixes the route, the per-route counter, and the behavior. Then it
   * puts the work in the queue: at once, or when its `requestDelay` ends. The
   * next arrival does not wait for that work. The work is in an object, so
   * that the arrival promise does not adopt it.
   */
  private arrive<T>(schedule: () => Promise<{ work: Promise<T> }>): Promise<T> {
    const arrived = this.arrivals.then(schedule);
    this.arrivals = arrived.catch(() => {});
    return arrived.then(({ work }) => work);
  }

  serve(slot: ProgramSlot): Promise<ProgramServed> {
    return this.arrive(async () => {
      const arrival = await this.receive(slot);
      // The browser waits for `requestDelay` here. It tells the mock server, so
      // that the server does not wait for that part of the fixture delay again.
      const waited = arrival.behavior.requestDelay ?? 0;
      const respond = (): Promise<ProgramServed> =>
        this.enqueue(() => this.respond(arrival)).then((after) => ({ after: after ?? undefined, waited }));
      const work = waited > 0 ? sleep(waited).then(respond) : respond();
      // the caller reads a failure from the promise that `arrive` returns
      work.catch(() => {});
      return { work };
    });
  }

  update(update: () => Seed | SeedDocument): Promise<void> {
    return this.arrive(() => {
      const work = this.applyUpdate(update);
      work.catch(() => {});
      return Promise.resolve({ work });
    });
  }

  private applyUpdate(update: () => Seed | SeedDocument): Promise<void> {
    return this.enqueue(async () => {
      const store = await this.boot();
      const value = update();
      const resources = Array.isArray(value)
        ? value
        : value && typeof value === 'object' && 'data' in value
          ? [...(Array.isArray(value.data) ? value.data : value.data ? [value.data] : []), ...(value.included ?? [])]
          : null;
      if (!resources) {
        throw new Error(
          `Holodeck: the updateProgram() callback must return an array of resource objects or a document with "data". ` +
            `Use updateProgram(this, () => [{ type: 'user', id: '1', attributes: { ... } }]).`
        );
      }
      try {
        pushResources(store, resources);
      } catch (e) {
        const message = (e as Error).message;
        if (message.startsWith('Holodeck:')) {
          throw e;
        }
        throw new Error(`Holodeck: updateProgram() did not write the resources. ${message}`, { cause: e });
      }
    });
  }

  private boot(): Promise<Store> {
    if (!this.booting) {
      this.booting = this.bootOnce();
    }
    return this.booting;
  }

  private async bootOnce(): Promise<Store> {
    const { definition } = this;
    const store = definition.store();
    if (!store || typeof store.push !== 'function') {
      throw new Error(
        `Holodeck: the "store" function of ${describe(this.name)} did not return a Store. ` +
          `Return a new Store with the application's schemas, such as store: () => new Store().`
      );
    }
    const seed = await definition.seed();
    if (!Array.isArray(seed)) {
      throw new Error(
        `Holodeck: the "seed" function of ${describe(this.name)} did not return an array. ` +
          `Return an array of JSON:API resource objects, such as seed: () => [{ type: 'user', id: '1', attributes: { ... } }].`
      );
    }
    try {
      pushResources(store, seed);
    } catch (e) {
      throw new Error(`Holodeck: the seed of ${describe(this.name)} did not load. ${(e as Error).message}`, {
        cause: e,
      });
    }
    const routes = routesOf(definition.router);
    if (definition.behaviors) {
      this.defineBehaviors(definition.behaviors, routes);
    }
    this.store = store;
    return store;
  }

  private defineBehaviors(define: (r: BehaviorMap) => void, routes: Route[]): void {
    const map = {} as BehaviorMap;
    for (const method of PROGRAM_METHODS) {
      map[method] = (pattern: string, behavior: Behavior | Behavior[]) => {
        const normalized = normalizePattern(pattern);
        if (!routes.some((route) => route.method === method && route.pattern === normalized)) {
          const known = routes.filter((route) => route.method === method).map((route) => route.pattern);
          throw new Error(
            `Holodeck: ${describe(this.name)} sets a behavior for ${method} ${normalized}, and the router defines no such route. ` +
              `A behavior uses the exact pattern of a route. ` +
              (known.length
                ? `The ${method} routes are: ${known.join(', ')}.`
                : `The router defines no ${method} route.`)
          );
        }
        const entries: unknown[] = Array.isArray(behavior) ? Array.from(behavior) : [behavior];
        for (const [index, item] of entries.entries()) {
          if (!item || typeof item !== 'object' || Array.isArray(item)) {
            throw new Error(
              `Holodeck: ${describe(this.name)} sets a behavior for ${method} ${normalized}, and entry ${index} is ${JSON.stringify(item) ?? 'undefined'}. ` +
                `A behavior is an object. Use {} for a request with no behavior.`
            );
          }
          const entry = item as Behavior;
          for (const field of Object.keys(entry)) {
            if (!BEHAVIOR_FIELDS.has(field)) {
              throw new Error(
                `Holodeck: ${describe(this.name)} sets the behavior "${field}" for ${method} ${normalized}, and no such behavior exists. ` +
                  `The behaviors are: ${[...BEHAVIOR_FIELDS].join(', ')}.`
              );
            }
          }
          for (const field of ['requestDelay', 'responseDelay'] as const) {
            const value = entry[field];
            if (value !== undefined && !(Number.isFinite(value) && value >= 0)) {
              throw new Error(
                `Holodeck: ${describe(this.name)} sets ${field} to ${String(value)} for ${method} ${normalized}. ` +
                  `A delay is a number of milliseconds, 0 or more.`
              );
            }
          }
          if (entry.id !== undefined) {
            const value: unknown = entry.id;
            const lists: unknown[] =
              typeof value === 'object' && value !== null && !Array.isArray(value) ? Object.values(value) : [value];
            const ids = lists.flatMap((list) => (Array.isArray(list) ? (list as unknown[]) : [list]));
            if (!lists.length || !ids.every((id) => typeof id === 'string' && id !== '')) {
              throw new Error(
                `Holodeck: ${describe(this.name)} sets the behavior "id" to ${JSON.stringify(entry.id)} for ${method} ${normalized}. ` +
                  `An id behavior is one id, a list of ids, or a record of them for each type, and each id is a string that is not empty.`
              );
            }
          }
          if (entry.patch !== undefined) {
            const patch: unknown = entry.patch;
            if (
              !Array.isArray(patch) ||
              !patch.every(
                (resource: SeedResource | null) =>
                  resource && typeof resource === 'object' && typeof resource.type === 'string' && typeof resource.id === 'string'
              )
            ) {
              throw new Error(
                `Holodeck: ${describe(this.name)} sets the behavior "patch" to ${JSON.stringify(patch)} for ${method} ${normalized}. ` +
                  `A patch behavior is an array of resource objects, and each one has a "type" and an "id".`
              );
            }
          }
          if (entry.error && !(entry.error.status >= 400)) {
            throw new Error(
              `Holodeck: ${describe(this.name)} sets an error behavior with status ${entry.error.status} for ${method} ${normalized}. ` +
                `An error status is 400 or higher. For another response, return it from the route handler.`
            );
          }
        }
        if (this.behaviors.has(`${method} ${normalized}`)) {
          throw new Error(
            `Holodeck: ${describe(this.name)} sets a behavior for ${method} ${normalized} two times. ` +
              `Set one behavior for a route. Use an array to give each request its own behavior.`
          );
        }
        this.behaviors.set(
          `${method} ${normalized}`,
          Array.isArray(behavior) ? { every: null, each: behavior } : { every: behavior, each: null }
        );
      };
    }
    define(map);
  }

  private async receive(slot: ProgramSlot): Promise<Arrival> {
    const { method, key, number, request } = slot;
    const store = await this.boot();
    const url = new URL(request.url!, window.location.href);
    const routes = routesOf(this.definition.router);

    const matched = matchRoute(this.definition.router, method, url.pathname);
    const route = matched?.route ?? null;
    const params = matched?.params ?? {};

    if (!route) {
      const known = routes.map((candidate) => `${candidate.method} ${candidate.pattern}`);
      throw new Error(
        `Holodeck: ${this.who()} has no route for ${method} ${key} (request #${number}). ` +
          (MOCK_HELPERS.has(method)
            ? `Add the route to ${this.feed ? 'the Router' : "the program's Router"}, or declare an override for this request with ` +
              `${method}(this, '${key}', ...). `
            : `Add the route to ${this.feed ? 'the Router' : "the program's Router"}. Holodeck has no mock helper for ${method}, so an override is not possible. `) +
          (known.length ? `The router defines: ${known.join(', ')}.` : `The router defines no route.`)
      );
    }

    const text = request.body ?? null;
    if (text !== null && typeof text !== 'string') {
      throw new Error(
        `Holodeck: ${this.who()} cannot record ${method} ${key} (request #${number}), because the request body is not a string. ` +
          `Replay matches a fixture on the request text. Pass the body as a string, such as body: JSON.stringify(data).`
      );
    }

    const routeKey = `${method} ${route.pattern}`;
    const routeRequestNumber = this.routeCounts.get(routeKey) ?? 0;
    this.routeCounts.set(routeKey, routeRequestNumber + 1);
    const behaviors = this.behaviors.get(routeKey);
    const behavior: Behavior = behaviors?.every ?? behaviors?.each?.[routeRequestNumber] ?? {};
    return { slot, store, url, route, params, text, routeRequestNumber, behavior };
  }

  private async respond(arrival: Arrival): Promise<(() => Promise<void>) | void> {
    const { slot, store, url, route, params, text, routeRequestNumber } = arrival;
    const { method, key, number, request } = slot;
    const routeKey = `${method} ${route.pattern}`;
    const label = `${method} ${url.pathname}${url.search}`;
    const init: RequestInit = { method, headers: new Headers(request.headers) };
    if (text !== null && method !== 'GET' && method !== 'HEAD') {
      init.body = text;
    }

    const handler = await loadHandler(route);
    const sent = new Request(url, init);
    await validateRequest(
      handler,
      routeKey,
      sent,
      text,
      `Holodeck: the request ${label} failed its safety protocol${this.feed ? ' and was not sent to the upstream' : ', so nothing was recorded'}.`
    );

    // A dynamic relay sends the request to the upstream next. A handler that
    // cannot answer fails before that, so that no mutation reaches the upstream.
    if (this.feed && typeof handler.request !== 'function') {
      throw new Error(
        `Holodeck: the route handler for ${routeKey} has no "request" function, so ${this.who()} cannot answer ${label}. Nothing was sent to the upstream. ` +
          `Add request(ctx, request) and return the response, such as request(ctx) { return { body: { data: ctx.find('user', ctx.params.id) } }; }.`
      );
    }

    // the upstream of a dynamic relay decides the behavior of the request
    const behavior: Behavior = this.feed
      ? await this.feed({ slot, routeKey, routeRequestNumber, handler, request: sent, text, store })
      : arrival.behavior;

    const ctx = this.contextFor(store, route, params, url, text, routeRequestNumber, behavior);

    let result: HandlerResult;
    if (behavior.error) {
      result = {
        status: behavior.error.status,
        statusText: behavior.error.statusText,
        headers: behavior.error.headers,
        body: behavior.error.body ?? null,
      };
    } else {
      if (typeof handler.request !== 'function') {
        throw new Error(
          `Holodeck: the route handler for ${routeKey} has no "request" function, so ${this.who()} cannot answer ${label}. ` +
            `Add request(ctx, request) and return the response, such as request(ctx) { return { body: { data: ctx.find('user', ctx.params.id) } }; }.`
        );
      }
      // A read does not write, so its patch is in the store before the handler reads.
      const { patch } = behavior;
      if (patch && (PATCH_TIMING === 'before' || (PATCH_TIMING === 'split' && !isMutation(sent)))) {
        pushResources(store, patch);
      }
      try {
        result = await handler.request(ctx, new Request(url, init));
      } catch (e) {
        // The error keeps its own stack, so that the report shows the line of the handler.
        const prefix = `Holodeck: the route handler for ${routeKey} in ${this.who()} threw while recording request #${number}. `;
        if (e instanceof Error) {
          e.message = `${prefix}${e.message}`;
          throw e;
        }
        throw new Error(`${prefix}${String(e)}`, { cause: e });
      }
      if (
        !result ||
        typeof result !== 'object' ||
        result instanceof Response ||
        !('body' in result) ||
        (result.body !== null && typeof result.body !== 'object')
      ) {
        throw new Error(
          `Holodeck: the route handler for ${routeKey} in ${this.who()} must return an object with a "body", ` +
            `such as return { body: { data: resource } }. Use body: null for a response with no content. ` +
            `Holodeck then records status 204 for a POST, PUT, PATCH, or DELETE.`
        );
      }
    }

    // The store holds what the upstream answered, whatever the handler wrote.
    if (behavior.patch && !behavior.error && PATCH_TIMING !== 'before') {
      pushResources(store, behavior.patch);
    }

    const hasBody = result.body !== null;
    const status =
      result.status ??
      (method === 'GET' || method === 'HEAD' || method === 'QUERY'
        ? 200
        : method === 'POST' && hasBody
          ? 201
          : hasBody
            ? 200
            : 204);

    if (!Number.isInteger(status) || status < 200 || status > 599) {
      throw new Error(
        `Holodeck: the route handler for ${routeKey} in ${this.who()} returned the status ${JSON.stringify(status)}. ` +
          `A status is an integer from 200 to 599.`
      );
    }

    // The schema checks what the handler built. Its output value is not used:
    // the handler body is recorded as the handler returned it. An `error`
    // behavior is data that the author declared, and no schema checks it.
    if (!behavior.error) {
      const protocols = responseProtocols(handler, routeKey, sent, {
        status,
        headers: new Headers(result.headers),
        body: result.body,
      });
      if (protocols?.response) {
        const checked = await protocols.response['~standard'].validate(result.body);
        if (checked.issues) {
          throw new Error(
            `Holodeck: the response of the route handler for ${routeKey} to ${label} (status ${status}) failed its safety protocol and was not recorded.\n${formatIssues(checked.issues, result.body)}`
          );
        }
      }
    }

    // The fixture holds the sum, and replay waits for it in the mock server.
    // While recording, the browser waits for `requestDelay`, because that
    // wait decides what the route handler sees, and the server waits for the rest.
    const delay = (behavior.requestDelay ?? 0) + (behavior.responseDelay ?? 0);

    await recordFixture(this.test, number, {
      status,
      statusText: result.statusText ?? STATUS_TEXT_FOR.get(status) ?? '',
      headers: result.headers ?? {},
      body: text,
      method,
      url: key,
      response: result.body,
      ...(this.feed ? { source: 'relay' as const } : this.name === null ? {} : { program: this.name }),
      ...(delay > 0 ? { delay } : {}),
    });

    const { after } = behavior;
    if (after) {
      return () =>
        this.enqueue(async () => {
          try {
            await after(ctx, new Request(url, init));
          } catch (e) {
            throw new Error(
              `Holodeck: the "after" behavior for ${routeKey} in ${describe(this.name)} threw after request #${number}. ${(e as Error).message}`,
              { cause: e }
            );
          }
        });
    }
  }

  private who(): string {
    return this.feed ? 'this relay' : describe(this.name);
  }

  private contextFor(
    store: Store,
    route: Route,
    params: Record<string, string>,
    url: URL,
    text: string | null,
    routeRequestNumber: number,
    behavior: Behavior
  ): ProgramContext {
    let body: unknown = null;
    if (text !== null) {
      try {
        body = JSON.parse(text);
      } catch {
        body = null;
      }
    }
    const routeKey = `${route.method} ${route.pattern}`;
    // the ids that a capture took from the upstream, in the order of the `mintId` calls
    const scriptedIds = scriptOf(behavior.id);
    return {
      store,
      // A wrong name gives `undefined`, and a handler that reads it records a wrong fixture with no error.
      params: new Proxy(Object.freeze(params), {
        get(target, name, receiver) {
          // `JSON.stringify` reads `toJSON`, and `await` reads `then`.
          if (typeof name === 'string' && !(name in target) && name !== 'toJSON' && name !== 'then') {
            const names = Object.keys(target);
            throw new Error(
              `Holodeck: the route ${routeKey} has no param "${name}". ` +
                (names.length ? `Its params are: ${names.join(', ')}.` : `Its pattern has no params.`)
            );
          }
          return Reflect.get(target, name, receiver) as unknown;
        },
      }),
      query: url.searchParams,
      body,
      route: route.pattern,
      routeRequestNumber,
      bodyResource: () => {
        const data = body && typeof body === 'object' && 'data' in body ? body.data : undefined;
        if (
          !data ||
          typeof data !== 'object' ||
          Array.isArray(data) ||
          typeof (data as BodyResource).type !== 'string'
        ) {
          throw new Error(
            `Holodeck: ctx.bodyResource() needs a request body with one resource object in "data". ` +
              `The body of this ${route.method} request is ${text === null ? 'empty' : text}. ` +
              `Send a body such as {"data":{"type":"user","attributes":{}}}, or read ctx.body for another shape.`
          );
        }
        return clone(data as BodyResource);
      },
      find: (type, id) => findResource(store, type, id),
      findAll: (type) => findAllResources(store, type),
      findRelated: (type, id, relationship) => findRelatedResources(store, type, id, relationship),
      push: (resources) => {
        pushResources(store, Array.isArray(resources) ? resources : [resources]);
        if (behavior.patch && (PATCH_TIMING === 'write' || PATCH_TIMING === 'split')) {
          pushResources(store, behavior.patch);
        }
      },
      remove: (type, id) => removeResource(store, type, id),
      mintId: (type) => {
        const scripted = (scriptedIds.get(type) ?? scriptedIds.get(null))?.shift();
        if (scripted !== undefined) {
          return scripted;
        }
        checkType(store, type, 'ctx.mintId()');
        // A BigInt, because an id can have more digits than a number holds.
        let highest = this.minted.get(type) ?? 0n;
        for (const resource of findAllResources(store, type)) {
          if (/^\d+$/.test(resource.id)) {
            const value = BigInt(resource.id);
            if (value > highest) {
              highest = value;
            }
          }
        }
        this.minted.set(type, highest + 1n);
        return String(highest + 1n);
      },
    };
  }
}

/**
 * Core keeps one page-wide map from a type and id to the lid of a record that
 * the client created and then saved. A lookup by type and id in any other
 * store on the page reads that map. The program store shares the page with
 * the store under test, so holodeck names each program resource by an
 * explicit lid, which core uses as given.
 */
/**
 * The JSON:API cache keeps the attributes and the relationships of a resource,
 * and not its own `links` and `meta`. The program keeps them here, by lid, so
 * that a read gives back what a seed or a write stated.
 */
const RESOURCE_EXTRAS = new WeakMap<Store, Map<string, { links?: ObjectValue; meta?: ObjectValue }>>();

/**
 * A URL can carry a percent escape that is not valid, such as `%E0%A4%A`. The
 * param then keeps the text of the URL.
 */
/**
 * The scripted ids of one request, for each type. The key `null` holds the
 * ids of one id or a list, which apply to each type.
 */
function scriptOf(id: Behavior['id']): Map<string | null, string[]> {
  const script = new Map<string | null, string[]>();
  if (id === undefined) {
    return script;
  }
  if (typeof id === 'string' || Array.isArray(id)) {
    script.set(null, Array.isArray(id) ? [...id] : [id]);
    return script;
  }
  for (const [type, ids] of Object.entries(id)) {
    script.set(type, Array.isArray(ids) ? [...ids] : [ids]);
  }
  return script;
}

function decodeParam(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function lidFor(type: string, id: string): string {
  // The separator cannot be in an encoded part, so a type and an id that join
  // to the same text, such as `blog` + `post-1` and `blog-post` + `1`, get two lids.
  return `@lid:${encodeURIComponent(type)}/${encodeURIComponent(id)}`;
}

function keyFor(store: Store, type: string, id: string): ReturnType<Store['cacheKeyManager']['peekResourceKey']> {
  return store.cacheKeyManager.peekResourceKey({ type, id, lid: lidFor(type, id) });
}

function withLid(identifier: SeedIdentifier): SeedIdentifier & { lid: string } {
  return { type: identifier.type, id: identifier.id, lid: lidFor(identifier.type, identifier.id) };
}

/**
 * A write merges into the stored resource. An attribute or a relationship
 * that the write does not name keeps its value. A relationship that the write
 * names takes the new `data`, and keeps its `links` and `meta` unless the
 * write gives new ones. The merge happens here, before the cache sees the
 * document, because the cache validates each document as a complete response
 * and a request body rarely is one.
 */
/**
 * Gives the resource to write: the stored resource with the write on top.
 *
 * `relationshipsOfBase` is true when the base is an earlier write of the same call. For a stored
 * base, only a relationship that the write names goes to the store again. If each stored
 * relationship went too, a write of an attribute of a pet would state its stored `owner` again,
 * and so undo a write to the `pets` of a user in the same call.
 */
function mergeResource(
  existing: SeedResource | null,
  incoming: SeedResource,
  relationshipsOfBase = false
): SeedResource {
  if (!existing) {
    return clone(incoming);
  }
  const merged: SeedResource = { type: incoming.type, id: incoming.id };
  // A value of `undefined` is not JSON. Such an attribute keeps its stored value, as an absent one does.
  const attributes = { ...existing.attributes };
  for (const [name, value] of Object.entries(incoming.attributes ?? {})) {
    if (value !== undefined) {
      attributes[name] = value;
    }
  }
  if (Object.keys(attributes).length) {
    merged.attributes = attributes;
  }
  const names = new Set([
    ...(relationshipsOfBase ? Object.keys(existing.relationships ?? {}) : []),
    ...Object.keys(incoming.relationships ?? {}),
  ]);
  if (names.size) {
    merged.relationships = {};
    for (const name of names) {
      merged.relationships[name] = { ...existing.relationships?.[name], ...incoming.relationships?.[name] };
    }
  }
  const links = incoming.links ?? existing.links;
  if (links) {
    merged.links = links;
  }
  const meta = incoming.meta ?? existing.meta;
  if (meta) {
    merged.meta = meta;
  }
  return clone(merged);
}

export function pushResources(store: Store, resources: SeedResource[]): void {
  // What this call names for each resource. Two writes to one resource in one call become one.
  const writes = new Map<string, SeedResource>();
  for (const resource of resources) {
    if (!resource || typeof resource.type !== 'string' || typeof resource.id !== 'string' || resource.id === '') {
      throw new Error(
        `Holodeck: a program resource needs a string "type" and a string "id" that is not empty. Received ${JSON.stringify(resource)}. ` +
          `Use the shape { type: 'user', id: '1', attributes: { ... } }.`
      );
    }
    checkType(store, resource.type, 'a program resource');
    checkFieldNames(store, resource);
    const key = `${resource.type}:${resource.id}`;
    writes.set(key, mergeResource(writes.get(key) ?? null, resource, true));
  }
  const merged = [...writes.values()].map((write) => mergeResource(findResource(store, write.type, write.id), write));

  const data = merged.map((resource) => {
    const relationships: Record<string, object> = {};
    for (const [name, relationship] of Object.entries(resource.relationships ?? {})) {
      if (!relationship) {
        continue;
      }
      const { data: related } = relationship;
      relationships[name] =
        related === undefined || related === null
          ? relationship
          : { ...relationship, data: Array.isArray(related) ? related.map(withLid) : withLid(related) };
    }
    const lid = lidFor(resource.type, resource.id);
    if (resource.links || resource.meta) {
      let extras = RESOURCE_EXTRAS.get(store);
      if (!extras) {
        extras = new Map();
        RESOURCE_EXTRAS.set(store, extras);
      }
      extras.set(lid, {
        ...(resource.links ? { links: resource.links } : {}),
        ...(resource.meta ? { meta: resource.meta } : {}),
      });
    }
    return {
      ...resource,
      lid,
      ...(resource.relationships ? { relationships } : {}),
    };
  });

  // `store.push` writes remote state, which is what a server holds. The resources go in `included`,
  // because the cache checks each primary resource of a response for full linkage, so that the
  // client can fetch each `linksMode` relationship later. A server holds each related resource, and
  // fetches nothing.
  (store.push as (document: { data: object[]; included: object[] }) => unknown)({ data: [], included: data });
}

/**
 * A type that the program store has no schema for is a typing error, such as 'users' for 'user'.
 * Without this check a read gives `null`, and the route handler records a response with no data.
 */
function checkType(store: Store, type: unknown, caller: string): void {
  if (typeof type !== 'string' || !store.schema.hasResource({ type })) {
    throw new Error(
      `Holodeck: ${caller} names the resource type ${JSON.stringify(type)}, and the program store has no schema for it. ` +
        `The types are: ${[...store.schema.resourceTypes()].join(', ')}.`
    );
  }
}

/** The kinds of field that a resource object does not carry as an attribute. */
const NOT_STORED_KINDS = new Set<string>(['@id', '@local', '@hash', 'derived']);

/**
 * The cache takes an attribute or a relationship that the schema does not have, and a later read
 * does not give it back. So a wrong name, such as `firstname` for `firstName`, fails here.
 */
function checkFieldNames(store: Store, resource: SeedResource): void {
  const fields = store.schema.fields({ type: resource.type });
  const attributes: string[] = [];
  const relationships: string[] = [];
  for (const [name, field] of fields) {
    if (RELATIONSHIP_KINDS.has(field.kind)) {
      relationships.push(name);
    } else if (!NOT_STORED_KINDS.has(field.kind)) {
      attributes.push(name);
    }
  }
  for (const [member, known] of [
    ['attributes', attributes],
    ['relationships', relationships],
  ] as const) {
    for (const name of Object.keys(resource[member] ?? {})) {
      if (!known.includes(name)) {
        const what = member === 'attributes' ? 'attribute' : 'relationship';
        throw new Error(
          `Holodeck: a program resource of the type "${resource.type}" has the ${what} ${JSON.stringify(name)}, and the schema has no such ${what}. ` +
            `The ${member} are: ${known.join(', ')}.`
        );
      }
    }
  }
}

/**
 * The names of the attributes and the relationships that the schema of a type has, as a resource
 * object carries them. A relay reads them to check what the upstream sent.
 */
export function fieldNamesOf(store: Store, type: string): { attributes: string[]; relationships: string[] } {
  const attributes: string[] = [];
  const relationships: string[] = [];
  for (const [name, field] of store.schema.fields({ type })) {
    if (RELATIONSHIP_KINDS.has(field.kind)) {
      relationships.push(name);
    } else if (!NOT_STORED_KINDS.has(field.kind)) {
      attributes.push(name);
    }
  }
  return { attributes, relationships };
}

function checkId(id: unknown, caller: string): void {
  if (typeof id !== 'string' || id === '') {
    throw new Error(`Holodeck: ${caller} needs the id as a string. Received ${JSON.stringify(id)}.`);
  }
}

export function findResource(store: Store, type: string, id: string): SeedResource | null {
  checkType(store, type, 'ctx.find()');
  checkId(id, 'ctx.find()');
  const key = keyFor(store, type, id);
  if (!key) {
    return null;
  }
  const cached: CachedResource | null = store.cache.peekRemoteState(key);
  return cached && cached.id !== null ? toSeedResource(cached, store) : null;
}

function findAllResources(store: Store, type: string): SeedResource[] {
  checkType(store, type, 'ctx.findAll()');
  const resources: SeedResource[] = [];
  for (const record of store.peekAll(type)) {
    const cached: CachedResource | null = store.cache.peekRemoteState(recordIdentifierFor(record));
    if (cached && cached.id !== null) {
      resources.push(toSeedResource(cached, store));
    }
  }
  return resources;
}

const RELATIONSHIP_KINDS = new Set<string>(['belongsTo', 'hasMany', 'resource', 'collection']);

function findRelatedResources(store: Store, type: string, id: string, name: string): SeedResource[] {
  checkType(store, type, 'ctx.findRelated()');
  checkId(id, 'ctx.findRelated()');
  const names: string[] = [];
  for (const [field, schema] of store.schema.fields({ type })) {
    if (RELATIONSHIP_KINDS.has(schema.kind)) {
      names.push(field);
    }
  }
  if (!names.includes(name)) {
    throw new Error(
      `Holodeck: ctx.findRelated() names the relationship ${JSON.stringify(name)}, and the schema of "${type}" has no such relationship. ` +
        (names.length ? `Its relationships are: ${names.join(', ')}.` : `It has no relationships.`)
    );
  }
  const data = findResource(store, type, id)?.relationships?.[name]?.data;
  const identifiers = Array.isArray(data) ? data : data ? [data] : [];
  const related: SeedResource[] = [];
  for (const identifier of identifiers) {
    const resource = findResource(store, identifier.type, identifier.id);
    if (resource) {
      related.push(resource);
    }
  }
  return related;
}

function removeResource(store: Store, type: string, id: string): void {
  checkType(store, type, 'ctx.remove()');
  checkId(id, 'ctx.remove()');
  const key = keyFor(store, type, id);
  if (key) {
    RESOURCE_EXTRAS.get(store)?.delete(lidFor(type, id));
    // A remote deletion: the cache also removes each reference to the resource.
    store.cache.patch({ op: 'remove', record: key } as Parameters<Store['cache']['patch']>[0]);
  }
}

/**
 * PROOF OF CONCEPT ONLY. This reads a private member of the store.
 *
 * The store has no public API that lists each resource of its cache. `store.peekAll(type)` does not list a record
 * that `store.createRecord` made, if the schema of the type is not a legacy schema. `JSONAPICache.dump()` throws
 * "Not Implemented". The RFC asks for `dump()` in core before `serializeCache` ships.
 */
function resourceKeysOf(store: Store, type: string): ResourceKey[] {
  const { _cache } = store.cacheKeyManager as unknown as {
    _cache: { resourcesByType: Record<string, { lid: Map<string, ResourceKey> } | undefined> };
  };
  return Array.from(_cache.resourcesByType[type]?.lid.values() ?? []);
}

/**
 * @summary The options of `serializeCache`.
 * @public
 */
export interface SerializeCacheOptions {
  /**
   * Gives the id for a resource that has none. `ordinal` counts the resources of the type that have no id, from 1,
   * in the order the store lists them. It must return an id that no resource of the type has. The default gives
   * `<type>-<ordinal>`, and skips an ordinal whose id a resource of the type already has.
   */
  mintId?: (type: string, ordinal: number) => string;
}

/**
 * Turns the content of a store into a seed. A seed can then come from `store.createRecord` calls, with records
 * that have no id and relationships between them.
 *
 * ```ts
 * export async function loadUsersAndPets(): Promise<Seed> {
 *   const store = createStore();
 *   const rey = store.createRecord('pet', { id: '1', name: 'Rey' });
 *   const pixel = store.createRecord('pet', { name: 'Pixel' });
 *   store.createRecord('user', { id: '1', firstName: 'Chris', pets: [rey, pixel] });
 *   return serializeCache(store);
 * }
 * ```
 *
 * @summary Turns the content of a store into a seed, and gives an id to each resource that has none.
 * @public
 */
export function serializeCache(store: Store, options: SerializeCacheOptions = {}): Promise<Seed> {
  const ids = new Map<string, string>();
  const found: { id: string; cached: CachedResource }[] = [];
  // The lids of deleted records. A relationship of another record can still name one.
  const deleted = new Set<string>();

  // Pass one: list each resource, and give an id to each one that has none.
  for (const type of store.schema.resourceTypes()) {
    const listed: { key: ResourceKey; cached: CachedResource }[] = [];
    for (const key of resourceKeysOf(store, type)) {
      // A record that `createRecord` made with no field is empty, and it is still a resource of the seed.
      if (store.cache.isDeleted(key)) {
        deleted.add(key.lid);
        continue;
      }
      if (store.cache.isEmpty(key) && !store.cache.isNew(key)) {
        continue;
      }
      const cached: CachedResource | null = store.cache.peek(key);
      if (cached) {
        listed.push({ key, cached });
      }
    }
    const used = new Set(listed.map(({ key }) => key.id).filter((id) => id !== null));
    let ordinal = 0;
    for (const { key, cached } of listed) {
      let id = key.id;
      if (id === null) {
        ordinal++;
        if (options.mintId) {
          id = options.mintId(type, ordinal);
          if (typeof id !== 'string' || id === '') {
            throw new Error(
              `Holodeck: the mintId option of serializeCache() must return a string id. For ${type} #${ordinal} it returned ${JSON.stringify(id)}.`
            );
          }
          if (used.has(id)) {
            throw new Error(
              `Holodeck: the mintId option of serializeCache() returned ${JSON.stringify(id)} for ${type} #${ordinal}, and another ${type} already has that id. ` +
                `Return an id that no resource of the type has.`
            );
          }
        } else {
          // The default id skips an id that a resource of the type already has.
          while (used.has(`${type}-${ordinal}`)) {
            ordinal++;
          }
          id = `${type}-${ordinal}`;
        }
        used.add(id);
      }
      ids.set(key.lid, id);
      found.push({ id, cached });
    }
  }

  // Pass two: a record with no id is known to its relationships by lid only, so name each reference by id.
  type Reference = { type: string; id: string | null; lid?: string };
  const identify = (reference: Reference): SeedIdentifier => {
    const id = reference.id ?? (reference.lid ? ids.get(reference.lid) : undefined);
    if (!id) {
      throw new Error(
        `Holodeck: serializeCache() found a relationship that points to a ${reference.type} with no id, and the store does not hold that resource.`
      );
    }
    return { type: reference.type, id };
  };
  const seed: Seed = found.map(({ id, cached }) => {
    const resource = toSeedResource({ ...cached, id });
    for (const [name, relationship] of Object.entries(cached.relationships ?? {})) {
      const { data } = relationship as { data?: unknown };
      if (data !== undefined && data !== null) {
        const kept = (reference: Reference): boolean => !(reference.lid && deleted.has(reference.lid));
        resource.relationships![name]!.data = Array.isArray(data)
          ? (data as Reference[]).filter(kept).map(identify)
          : kept(data as Reference)
            ? identify(data as Reference)
            : null;
      }
    }
    return resource;
  });
  return Promise.resolve(seed);
}

function entryFor(context: object, caller: string): TestEntry {
  const test = TEST_IDS.get(context);
  if (!test) {
    throw new Error(
      `Holodeck: ${caller}() needs a test context that has a test id. Call setTestId(this, id) in beforeEach, ` +
        `and pass the same object, such as ${caller}(this, ...).`
    );
  }
  return test;
}

/**
 * Starts a program for one test. Each later request that no mock owns is
 * answered by the program while the suite records. In replay the program does
 * not run, and each request reads its committed fixture.
 *
 * ```ts
 * test('transfers a pet', async function (assert) {
 *   startProgram(this, usersAndPets);
 *   // each request below is answered by the program
 * });
 * ```
 *
 * @summary Starts a program for one test, so that the program answers each request that no mock owns.
 * @public
 */
export function startProgram(context: object, program: Program): void {
  const test = entryFor(context, 'startProgram');
  const definition = DEFINITIONS.get(program);
  if (!definition) {
    throw new Error(
      `Holodeck: startProgram() needs the object that createProgram() returned` +
        (typeof program === 'string' ? `, not the name ${JSON.stringify(program)}` : '') +
        `. Import that object and pass it: startProgram(this, program).`
    );
  }
  if (test.program) {
    throw new Error(
      `Holodeck: this test already started ${describe(test.program.name)}. A test starts one program. ` +
        `To change the data, use updateProgram(this, () => [...]).`
    );
  }
  for (const method of Object.keys(test.request)) {
    if (Object.keys(test.request[method]).length) {
      throw new Error(
        `Holodeck: startProgram() ran after this test issued a request. Call startProgram(this, program) first, ` +
          `before the first request.`
      );
    }
  }
  test.program = new ProgramRun(program, definition, test);
}

/**
 * Upserts resources into the program store of one test. The callback runs
 * only while the suite records.
 *
 * ```ts
 * await updateProgram(this, () => [{ type: 'pet', id: '3', attributes: { name: 'Muffin' } }]);
 * ```
 *
 * @summary Upserts resources into the program store of one test while the suite records.
 * @public
 */
export function updateProgram(context: object, update: () => Seed | SeedDocument): Promise<void> {
  let test: TestEntry;
  try {
    test = entryFor(context, 'updateProgram');
  } catch (e) {
    return Promise.reject(e instanceof Error ? e : new Error(String(e)));
  }
  if (!test.program) {
    return Promise.reject(
      new Error(
        `Holodeck: updateProgram() needs a started program. Call startProgram(this, program) first, at the start of the test.`
      )
    );
  }
  if (typeof update !== 'function') {
    return Promise.reject(
      new Error(
        `Holodeck: updateProgram() needs a function that returns the resources, so that replay does not build them. ` +
          `Use updateProgram(this, () => [{ type: 'user', id: '1', attributes: { ... } }]).`
      )
    );
  }
  if (!getIsRecording()) {
    return Promise.resolve();
  }
  if (!(test.program instanceof ProgramRun) || test.program.label) {
    return Promise.reject(
      new Error(
        `Holodeck: updateProgram() needs a started program, and this test started a relay. The upstream holds the data of a relay. ` +
          `To change it, change the upstream, or record the scene with \`capture\` and start the program from the capture.`
      )
    );
  }
  return test.program.update(update);
}
