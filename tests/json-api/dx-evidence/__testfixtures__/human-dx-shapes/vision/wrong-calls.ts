/**
 * Five wrong calls, each in a `dx:wrong` block. `measure.mjs` removes the `@ts-expect-error` lines and records what
 * TypeScript says. A block with no `@ts-expect-error` is a wrong call that TypeScript does not catch.
 */
import type { RouteHandler } from '@warp-drive/holodeck/program';
import { createProgram, Router, startProgram } from '@warp-drive/holodeck/program';

import { createStore } from '../../programs/store';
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
export const noWrapper: RouteHandler = {
  // @ts-expect-error
  request(ctx) {
    return { data: ctx.find('user', ctx.params.id) };
  },
};
// dx:end

// dx:wrong (iii) a handler reads a route param that the pattern does not have
export const wrongParam: RouteHandler = {
  request(ctx) {
    return { body: { data: ctx.find('user', ctx.params.userId) } };
  },
};
// dx:end

// dx:wrong (iv) a seed resource with no id
export const missingId = createProgram({
  store: () => createStore(),
  // @ts-expect-error
  seed: () => [{ type: 'user', attributes: { firstName: 'Chris' } }],
  router,
});
// dx:end

// dx:wrong (v) a route and a behavior for a method name that does not exist
export const lowercaseRoute = new Router((r) => {
  // @ts-expect-error
  r.get('/api/user/:id', async () => (await import('./handlers/user')).GET);
});
export const lowercaseBehavior = createProgram({
  store: () => createStore(),
  seed: () => [],
  router,
  behaviors: (r) => {
    // @ts-expect-error
    r.post('/api/user', { id: '3' });
  },
});
// dx:end
