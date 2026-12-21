/**
 * Five wrong calls, each in a `dx:wrong` block. `measure.mjs` removes the `@ts-expect-error` lines and records what
 * TypeScript says. A block with no `@ts-expect-error` is a wrong call that TypeScript does not catch.
 */
import { createStore } from '../../programs/store';
import { registerProgram, Router, startProgram } from './api';
import { router } from './router';

export function startWithTypo(context: object): void {
  // dx:wrong (i) start a program with a typo in its name
  // @ts-expect-error
  startProgram(context, 'dx-fetch-user-and-pets');
  // dx:end
}

// dx:wrong (ii) a handler returns the document without a Response
export const noWrapper = new Router((r) => {
  // @ts-expect-error
  r.GET('/api/user/:id', (request, ctx) => ({ data: ctx.find('user', ctx.params.id) }));
});
// dx:end

// dx:wrong (iii) a handler reads a route param that the pattern does not have
export const wrongParam = new Router((r) => {
  // @ts-expect-error
  r.GET('/api/user/:id', (request, ctx) => Response.json({ data: ctx.find('user', ctx.params.userId) }));
});
// dx:end

export function registerWithMissingId(): void {
  // dx:wrong (iv) a seed resource with no id
  registerProgram('dx-fetch-users-and-pets', {
    store: () => createStore(),
    // @ts-expect-error
    seed: () => [{ type: 'user', attributes: { firstName: 'Chris' } }],
    router,
  });
  // dx:end
}

// dx:wrong (v) a route for a method name that does not exist
export const lowercaseRoute = new Router((r) => {
  // @ts-expect-error
  r.get('/api/user/:id', (request, ctx) => Response.json({ data: ctx.find('user', ctx.params.id) }));
});
// dx:end
