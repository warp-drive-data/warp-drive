/**
 * Five wrong calls, each in a `dx:wrong` block. `measure.mjs` removes the `@ts-expect-error` lines and records what
 * TypeScript says. A block with no `@ts-expect-error` is a wrong call that TypeScript does not catch.
 */
import { createStore } from '../../programs/store';
import type { RouteHandler } from './api';
import { createProgram, Router, startProgram } from './api';
import { usersAndPets } from './program';
import { router } from './router';

/** The program a test imports. The typo below misspells it. */
export const imported = usersAndPets;

export function startWithTypo(context: object): void {
  // dx:wrong (i) start a program with a typo in its name
  // @ts-expect-error
  startProgram(context, usersAndPet);
  // dx:end
}

// dx:wrong (ii) a handler returns the document without { body }
export const noWrapper: RouteHandler<'/api/user/:id'> = {
  // @ts-expect-error
  request(ctx) {
    return { data: ctx.find('user', ctx.params.id) };
  },
};
// dx:end

// dx:wrong (iii) a handler reads a route param that the pattern does not have
export const wrongParam: RouteHandler<'/api/user/:id'> = {
  request(ctx) {
    // @ts-expect-error
    return { body: { data: ctx.find('user', ctx.params.userId) } };
  },
};
// dx:end

// dx:wrong (iii-b) the same, with a handler typed without its pattern
export const wrongParamUntyped: RouteHandler = {
  request(ctx) {
    return { body: { data: ctx.find('user', ctx.params.userId) } };
  },
};
export const routesUntyped = new Router((r) => {
  r.GET('/api/user/:id', wrongParamUntyped);
});
// dx:end

// dx:wrong (iii-c) a handler typed for one pattern, registered on another
export const petRoutes = new Router((r) => {
  // @ts-expect-error
  r.GET('/api/pet/:petId', wrongParam);
});
// dx:end

// dx:wrong (iv) a seed resource with no id
export const missingId = createProgram({
  store: () => createStore(),
  // @ts-expect-error
  seed: () => [{ type: 'user', attributes: { firstName: 'Chris' } }],
  router,
});
// dx:end

// dx:wrong (v) a route for a method name that does not exist
export const lowercaseRoute = new Router((r) => {
  // @ts-expect-error
  r.get('/api/user/:id', wrongParam);
});
// dx:end
