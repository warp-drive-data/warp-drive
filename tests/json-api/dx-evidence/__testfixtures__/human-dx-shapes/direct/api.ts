/**
 * Shape 2, "direct": a router takes a handler object or a lazy thunk, `ctx.body` is a JSON:API document, `ctx.params`
 * is typed from the pattern, and a handler mints server-assigned ids itself.
 */
import type { ObjectValue } from '@warp-drive/core/types/json/raw';
import type {
  HandlerResult,
  ProgramContext,
  ProgramMethod,
  RouteHandler as BaseRouteHandler,
  SeedRelationship,
} from '@warp-drive/holodeck/program';
import { Router as BaseRouter } from '@warp-drive/holodeck/program';

import type { ParamsOf } from '../params';

export { createProgram, startProgram } from '@warp-drive/holodeck/program';
export type { HandlerResult, Seed, SeedResource } from '@warp-drive/holodeck/program';

/** A resource in a request body. A create has no id yet. */
export interface IncomingResource {
  type: string;
  id?: string;
  attributes?: ObjectValue;
  relationships?: Record<string, SeedRelationship>;
}

/** The JSON:API document of a request body. */
export interface RequestDocument {
  data: IncomingResource | IncomingResource[] | null;
  included?: IncomingResource[];
}

export interface DirectContext<P extends string = string> extends Omit<
  ProgramContext,
  'params' | 'body' | 'desiredId' | 'desiredPatch' | 'commitDesiredPatch'
> {
  readonly params: ParamsOf<P>;
  /** The request body as a JSON:API document. Reading it on a request with no such body throws. */
  readonly body: RequestDocument;
  /** The next free numeric id of a type: one more than the highest numeric id in the store. */
  mintId(type: string): string;
}

export interface RouteHandler<P extends string = string> {
  request(ctx: DirectContext<P>, request: Request): HandlerResult | Promise<HandlerResult>;
}

type Registration<P extends string> = RouteHandler<P> | (() => RouteHandler<P> | Promise<RouteHandler<P>>);

export type RouteMap = {
  [M in ProgramMethod]: <P extends string>(pattern: P, handler: NoInfer<Registration<P>>) => void;
};

const METHODS: ProgramMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'QUERY'];

function isRequestDocument(value: unknown): value is RequestDocument {
  if (!value || typeof value !== 'object' || !('data' in value)) {
    return false;
  }
  const { data } = value;
  return data === null || typeof data === 'object';
}

function directContext<P extends string>(ctx: ProgramContext, method: ProgramMethod): DirectContext<P> {
  const { store, query, route, routeRequestNumber, find, findAll, push, remove, body } = ctx;
  return {
    store,
    query,
    route,
    routeRequestNumber,
    find,
    findAll,
    push,
    remove,
    params: ctx.params as ParamsOf<P>,
    get body(): RequestDocument {
      if (!isRequestDocument(body)) {
        throw new Error(
          `Holodeck: the handler for ${method} ${ctx.route} read ctx.body, and the request has no JSON:API document ` +
            `body. Received ${JSON.stringify(body)}. Send a body such as { "data": { "type": "user", ... } }.`
        );
      }
      return body;
    },
    mintId(type: string): string {
      let highest = 0;
      for (const resource of ctx.findAll(type)) {
        const value = Number(resource.id);
        if (Number.isInteger(value) && value > highest) {
          highest = value;
        }
      }
      return String(highest + 1);
    },
  };
}

function adapt<P extends string>(handler: RouteHandler<P>, method: ProgramMethod): BaseRouteHandler {
  return { request: (ctx, request) => handler.request(directContext<P>(ctx, method), request) };
}

/** A router whose routes take a handler object, or a thunk that loads one. */
export class Router extends BaseRouter {
  constructor(define: (r: RouteMap) => void) {
    super((base) => {
      const map = {} as RouteMap;
      for (const method of METHODS) {
        map[method] = (pattern, handler) => {
          base[method](pattern, async () => {
            const loaded = typeof handler === 'function' ? await handler() : handler;
            return adapt(loaded, method);
          });
        };
      }
      define(map);
    });
  }
}
