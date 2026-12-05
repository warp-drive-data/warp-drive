/**
 * @module
 * @summary HoloPrograms: `createProgram`, `startProgram`, `updateProgram` and `Router`, which answer the requests of a
 * Holodeck test from a per-test WarpDrive store while the suite records.
 */
import type { Store } from '@warp-drive/core';
import { recordIdentifierFor } from '@warp-drive/core';
import type { ObjectValue } from '@warp-drive/core/types/json/raw';

import { getIsRecording } from '.';
import { type ProgramSlot, recordFixture, type StartedProgram, TEST_IDS, type TestEntry } from './-private/state';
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
 * @summary What a route handler receives: the program store, the parts of the request, and helpers that read and
 * write the store in seed shape.
 * @public
 */
export interface ProgramContext {
  readonly store: Store;
  readonly params: Readonly<Record<string, string>>;
  readonly query: URLSearchParams;
  readonly body: unknown;
  readonly route: string;
  readonly routeRequestNumber: number;
  find(type: string, id: string): SeedResource | null;
  findAll(type: string): SeedResource[];
  push(resources: SeedResource | Seed): void;
  remove(type: string, id: string): void;
  desiredId(): string | null;
  desiredPatch(): Seed | null;
  commitDesiredPatch(): void;
}

/**
 * @summary Answers the requests that match one route of a router.
 * @public
 */
export interface RouteHandler {
  request(ctx: ProgramContext, request: Request): HandlerResult | Promise<HandlerResult>;
  protocols?: never;
  requestProtocol?: never;
  responseProtocol?: never;
}

/**
 * @summary A function that returns a route handler, called the first time a request matches the route.
 * @public
 */
export type LazyHandler = () => RouteHandler | Promise<RouteHandler>;

/**
 * @summary The object a router's `define` callback receives, with one method per HTTP method.
 * @public
 */
export type RouteMap = { [M in ProgramMethod]: (pattern: string, handler: LazyHandler) => void };

/**
 * @summary A per-route adjustment that a program applies to the requests it serves.
 * @public
 */
export interface Behavior {
  /** Milliseconds to wait before the route handler runs. */
  requestDelay?: number;
  /** Milliseconds to wait after the route handler runs, before the response. */
  responseDelay?: number;
  error?: { status: number; statusText?: string; headers?: Record<string, string>; body?: ObjectValue };
  /**
   * Runs when the response reaches the application, while the suite records.
   * It receives the context that the route handler received.
   */
  after?: (ctx: ProgramContext, request: Request) => void | Promise<void>;
  id?: string;
  patch?: Seed;
}

/**
 * @summary The object a program's `behaviors` callback receives, with one method per HTTP method.
 * @public
 */
export type BehaviorMap = { [M in ProgramMethod]: (pattern: string, behavior: Behavior | Behavior[]) => void };

interface Route {
  method: ProgramMethod;
  pattern: string;
  matcher: URLPattern;
  load: LazyHandler;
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

function routesOf(router: Router): Route[] {
  let routes = ROUTER_ROUTES.get(router);
  if (routes) {
    return routes;
  }

  const defined: Route[] = [];
  const map = {} as RouteMap;
  for (const method of PROGRAM_METHODS) {
    map[method] = (pattern: string, handler: LazyHandler) => {
      if (typeof pattern !== 'string' || typeof handler !== 'function') {
        throw new Error(
          `Holodeck: r.${method}() needs a URL pattern and a function that returns the route handler. ` +
            `Use r.${method}('/api/user/:id', () => handler).`
        );
      }
      const normalized = normalizePattern(pattern);
      if (defined.some((route) => route.method === method && route.pattern === normalized)) {
        throw new Error(`Holodeck: the router defines ${method} ${normalized} twice. Remove one definition.`);
      }
      defined.push({
        method,
        pattern: normalized,
        matcher: new URLPattern({ pathname: normalized }),
        load: handler,
        handler: null,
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
  const program: Program = Object.freeze({ name: definition.name ?? null });
  DEFINITIONS.set(program, definition);
  return program;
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
function toSeedResource(cached: CachedResource): SeedResource {
  const resource: SeedResource = { type: cached.type, id: cached.id as string };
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
  return resource;
}

interface RouteBehaviors {
  every: Behavior | null;
  each: Behavior[] | null;
}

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

class ProgramRun implements StartedProgram {
  declare readonly name: string | null;
  declare private definition: ProgramDefinition;
  declare private test: TestEntry;
  declare private store: Store | null;
  declare private booting: Promise<Store> | null;
  declare private queue: Promise<unknown>;
  declare private arrivals: Promise<unknown>;
  declare private behaviors: Map<string, RouteBehaviors>;
  declare private routeCounts: Map<string, number>;

  constructor(program: Program, definition: ProgramDefinition, test: TestEntry) {
    this.name = program.name;
    this.definition = definition;
    this.test = test;
    this.store = null;
    this.booting = null;
    this.queue = Promise.resolve();
    this.arrivals = Promise.resolve();
    this.behaviors = new Map();
    this.routeCounts = new Map();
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

  serve(slot: ProgramSlot): Promise<(() => Promise<void>) | void> {
    return this.arrive(async () => {
      const arrival = await this.receive(slot);
      const delay = arrival.behavior.requestDelay ?? 0;
      const work =
        delay > 0
          ? sleep(delay).then(() => this.enqueue(() => this.respond(arrival)))
          : this.enqueue(() => this.respond(arrival));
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
      pushResources(store, resources);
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
        for (const entry of Array.isArray(behavior) ? behavior : [behavior]) {
          for (const field of Object.keys(entry)) {
            if (!BEHAVIOR_FIELDS.has(field)) {
              throw new Error(
                `Holodeck: ${describe(this.name)} sets the behavior "${field}" for ${method} ${normalized}. ` +
                  `This proof of concept supports: ${[...BEHAVIOR_FIELDS].join(', ')}.`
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
          if (entry.error && !(entry.error.status >= 400)) {
            throw new Error(
              `Holodeck: ${describe(this.name)} sets an error behavior with status ${entry.error.status} for ${method} ${normalized}. ` +
                `An error status is 400 or higher. For another response, return it from the route handler.`
            );
          }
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

    let route: Route | null = null;
    let params: Record<string, string> = {};
    for (const candidate of routes) {
      if (candidate.method !== method) {
        continue;
      }
      const match = candidate.matcher.exec({ pathname: url.pathname });
      if (match) {
        route = candidate;
        params = {};
        for (const [name, value] of Object.entries(match.pathname.groups)) {
          if (value !== undefined) {
            params[name] = decodeURIComponent(value);
          }
        }
        break;
      }
    }

    if (!route) {
      const known = routes.map((candidate) => `${candidate.method} ${candidate.pattern}`);
      throw new Error(
        `Holodeck: ${describe(this.name)} has no route for ${method} ${key} (request #${number}). ` +
          `Add the route to the program's Router, or declare an override for this request with ` +
          `${method}(this, '${key}', ...). ` +
          (known.length ? `The router defines: ${known.join(', ')}.` : `The router defines no route.`)
      );
    }

    const text = request.body ?? null;
    if (text !== null && typeof text !== 'string') {
      throw new Error(
        `Holodeck: ${describe(this.name)} cannot record ${method} ${key} (request #${number}), because the request body is not a string. ` +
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
    const { slot, store, url, route, params, text, routeRequestNumber, behavior } = arrival;
    const { method, key, number, request } = slot;
    const routeKey = `${method} ${route.pattern}`;
    const init: RequestInit = { method, headers: new Headers(request.headers) };
    if (text !== null) {
      init.body = text;
    }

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
      const handler = await this.load(route);
      try {
        result = await handler.request(ctx, new Request(url, init));
      } catch (e) {
        throw new Error(
          `Holodeck: the route handler for ${routeKey} in ${describe(this.name)} threw while recording request #${number}. ${(e as Error).message}`,
          { cause: e }
        );
      }
      if (
        !result ||
        typeof result !== 'object' ||
        result instanceof Response ||
        !('body' in result) ||
        (result.body !== null && typeof result.body !== 'object')
      ) {
        throw new Error(
          `Holodeck: the route handler for ${routeKey} in ${describe(this.name)} must return an object with a "body", ` +
            `such as return { body: { data: ctx.find('user', ctx.params.id) } }. Use body: null for a response with no content.`
        );
      }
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

    // The mock server waits for the sum when it sends the fixture, in both
    // modes. The browser waits only for `requestDelay`, and only while
    // recording, because that wait decides what the route handler sees.
    const delay = (behavior.requestDelay ?? 0) + (behavior.responseDelay ?? 0);

    await recordFixture(this.test, number, {
      status,
      statusText: result.statusText ?? STATUS_TEXT_FOR.get(status) ?? '',
      headers: result.headers ?? {},
      body: text,
      method,
      url: key,
      response: result.body,
      ...(this.name === null ? {} : { program: this.name }),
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

  private async load(route: Route): Promise<RouteHandler> {
    if (route.handler) {
      return route.handler;
    }
    const routeKey = `${route.method} ${route.pattern}`;
    const handler = await route.load();
    if (!handler || typeof handler.request !== 'function') {
      throw new Error(
        `Holodeck: the route ${routeKey} did not load a route handler. The function given to r.${route.method}() must return ` +
          `an object with a request(ctx, request) method, such as r.${route.method}('${route.pattern}', () => ({ request(ctx) { return { body: { data: null } }; } })).`
      );
    }
    for (const reserved of ['protocols', 'requestProtocol', 'responseProtocol']) {
      if (reserved in handler) {
        throw new Error(
          `Holodeck: the route handler for ${routeKey} declares "${reserved}". The members protocols, requestProtocol, and ` +
            `responseProtocol are reserved for safety protocols, which this version of holodeck does not run. Remove them.`
        );
      }
    }
    route.handler = handler;
    return handler;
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
    return {
      store,
      params: Object.freeze(params),
      query: url.searchParams,
      body,
      route: route.pattern,
      routeRequestNumber,
      find: (type, id) => findResource(store, type, id),
      findAll: (type) => findAllResources(store, type),
      push: (resources) => pushResources(store, Array.isArray(resources) ? resources : [resources]),
      remove: (type, id) => removeResource(store, type, id),
      desiredId: () => behavior.id ?? null,
      desiredPatch: () => (behavior.patch ? clone(behavior.patch) : null),
      commitDesiredPatch: () => {
        if (behavior.patch) {
          pushResources(store, behavior.patch);
        }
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
function lidFor(type: string, id: string): string {
  return `@lid:${type}-${id}`;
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
function mergeResource(existing: SeedResource | null, incoming: SeedResource): SeedResource {
  if (!existing) {
    return clone(incoming);
  }
  const merged: SeedResource = { type: incoming.type, id: incoming.id };
  const attributes = { ...existing.attributes, ...incoming.attributes };
  if (Object.keys(attributes).length) {
    merged.attributes = attributes;
  }
  const names = new Set([...Object.keys(existing.relationships ?? {}), ...Object.keys(incoming.relationships ?? {})]);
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

function pushResources(store: Store, resources: SeedResource[]): void {
  const merged = new Map<string, SeedResource>();
  for (const resource of resources) {
    if (!resource || typeof resource.type !== 'string' || typeof resource.id !== 'string') {
      throw new Error(
        `Holodeck: a program resource needs a string "type" and a string "id". Received ${JSON.stringify(resource)}. ` +
          `Use the shape { type: 'user', id: '1', attributes: { ... } }.`
      );
    }
    const key = `${resource.type}:${resource.id}`;
    merged.set(key, mergeResource(merged.get(key) ?? findResource(store, resource.type, resource.id), resource));
  }

  const data = [...merged.values()].map((resource) => {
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
    return {
      ...resource,
      lid: lidFor(resource.type, resource.id),
      ...(resource.relationships ? { relationships } : {}),
    };
  });

  // `store.push` writes remote state, which is what a server holds. The resources go in `included`,
  // because the cache checks each primary resource of a response for full linkage, so that the
  // client can fetch each `linksMode` relationship later. A server holds each related resource, and
  // fetches nothing.
  (store.push as (document: { data: object[]; included: object[] }) => unknown)({ data: [], included: data });
}

function findResource(store: Store, type: string, id: string): SeedResource | null {
  const key = keyFor(store, type, id);
  if (!key) {
    return null;
  }
  const cached: CachedResource | null = store.cache.peekRemoteState(key);
  return cached && cached.id !== null ? toSeedResource(cached) : null;
}

function findAllResources(store: Store, type: string): SeedResource[] {
  const resources: SeedResource[] = [];
  for (const record of store.peekAll(type)) {
    const cached: CachedResource | null = store.cache.peekRemoteState(recordIdentifierFor(record));
    if (cached && cached.id !== null) {
      resources.push(toSeedResource(cached));
    }
  }
  return resources;
}

function removeResource(store: Store, type: string, id: string): void {
  const key = keyFor(store, type, id);
  if (key) {
    // A remote deletion: the cache also removes each reference to the resource.
    store.cache.patch({ op: 'remove', record: key } as Parameters<Store['cache']['patch']>[0]);
  }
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
        `. Import the program and pass it, such as startProgram(this, usersAndPets).`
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
  const test = entryFor(context, 'updateProgram');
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
  return (test.program as ProgramRun).update(update);
}
