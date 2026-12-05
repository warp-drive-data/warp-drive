/**
 * Shape 3, "fetch-style": a route handler is a plain function `(request, ctx) => Response`, and a test starts a
 * program by the name it was registered under.
 */
import type { Store } from '@warp-drive/core';
import type {
  Program,
  ProgramContext,
  ProgramMethod,
  RouteHandler as BaseRouteHandler,
  Seed,
} from '@warp-drive/holodeck/program';
import { createProgram, Router as BaseRouter, startProgram as startBaseProgram } from '@warp-drive/holodeck/program';

import type { ParamsOf } from '../params';

export type { Seed, SeedResource } from '@warp-drive/holodeck/program';

export interface FetchContext<P extends string = string> {
  readonly store: Store;
  readonly params: ParamsOf<P>;
  readonly query: URLSearchParams;
  find: ProgramContext['find'];
  findAll: ProgramContext['findAll'];
  push: ProgramContext['push'];
  remove: ProgramContext['remove'];
}

export type FetchHandler<P extends string = string> = (
  request: Request,
  ctx: FetchContext<P>
) => Response | Promise<Response>;

export type RouteMap = {
  [M in ProgramMethod]: <P extends string>(pattern: P, handler: NoInfer<FetchHandler<P>>) => void;
};

const METHODS: ProgramMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'QUERY'];

function adapt(handler: FetchHandler, method: ProgramMethod, pattern: string): BaseRouteHandler {
  return {
    async request(ctx, request) {
      const { store, params, query, find, findAll, push, remove } = ctx;
      const response = await handler(request, { store, params, query, find, findAll, push, remove });
      if (!(response instanceof Response)) {
        throw new Error(
          `Holodeck: the handler for ${method} ${pattern} must return a Response, such as ` +
            `Response.json({ data: ctx.find('user', ctx.params.id) }). Received ${JSON.stringify(response)}.`
        );
      }
      const text = await response.text();
      return {
        status: response.status,
        statusText: response.statusText || undefined,
        headers: Object.fromEntries(response.headers),
        body: text ? (JSON.parse(text) as Record<string, unknown>) : null,
      };
    },
  };
}

/** A router whose routes take a function from a request to a web Response. */
export class Router extends BaseRouter {
  constructor(define: (r: RouteMap) => void) {
    super((base) => {
      const map = {} as RouteMap;
      for (const method of METHODS) {
        map[method] = (pattern, handler) => {
          const adapted = adapt(handler as FetchHandler, method, pattern);
          base[method](pattern, () => adapted);
        };
      }
      define(map);
    });
  }
}

/**
 * The names a test may start. An app adds its names by declaration merging:
 * `declare module './api' { interface ProgramRegistry { 'users-and-pets': true } }`.
 */
// oxlint-disable-next-line typescript/no-empty-object-type
export interface ProgramRegistry {}

export type ProgramName = keyof ProgramRegistry & string;

export interface ProgramDefinition {
  store: () => Store;
  seed: () => Seed | Promise<Seed>;
  router: Router;
}

const REGISTRY = new Map<string, Program>();

export function registerProgram(name: ProgramName, definition: ProgramDefinition): void {
  if (REGISTRY.has(name)) {
    throw new Error(`Holodeck: registerProgram() already registered a program named ${JSON.stringify(name)}.`);
  }
  REGISTRY.set(name, createProgram({ name, ...definition }));
}

export function startProgram(context: object, name: ProgramName): void {
  const program = REGISTRY.get(name);
  if (!program) {
    const known = [...REGISTRY.keys()].map((key) => JSON.stringify(key));
    throw new Error(
      `Holodeck: startProgram() found no program registered as ${JSON.stringify(name)}. ` +
        `Import the module that calls registerProgram() before the test runs. ` +
        (known.length ? `Registered: ${known.join(', ')}.` : `No program is registered.`)
    );
  }
  startBaseProgram(context, program);
}
