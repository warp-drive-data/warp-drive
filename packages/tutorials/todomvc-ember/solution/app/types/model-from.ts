import type { Resolved } from './resolved.ts';

/**
 * The part of a route that `ModelFrom` reads.
 *
 * This is deliberately structural rather than `R extends Route`: checking a
 * route subclass against Ember's full `Route` type makes TypeScript compare its
 * private routing internals, which since ember-source 7.5 instantiate
 * `InternalRouteInfo<ModelFor<this>>` recursively and fail with TS5115.
 */
export interface RouteWithModel {
  model(...args: never[]): unknown;
}

/** Get the resolved model value from a route. */
export type ModelFrom<R extends RouteWithModel> = Resolved<ReturnType<R['model']>>;
