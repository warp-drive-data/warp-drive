/**
 * The code samples of the RFC, as the RFC prints them. `pnpm check:types` compiles this file, so a
 * sample that the RFC shows is a sample that compiles against this branch.
 */
import type { Store } from '@warp-drive/core';
import type { Behavior, RouteHandler } from '@warp-drive/holodeck/program';
import { createProgram, Router, startProgram } from '@warp-drive/holodeck/program';
import type { Capture, RelayOptions } from '@warp-drive/holodeck/relay';
import { fromCapture, protocol, startRelay } from '@warp-drive/holodeck/relay';
import * as v from 'valibot';

declare function createStore(): Store;

// --- ./handlers/user.ts

const user = v.object({
  data: v.object({
    type: v.literal('user'),
    id: v.string(),
    attributes: v.object({ firstName: v.string(), lastName: v.string(), email: v.string() }),
  }),
});

export const GET: RouteHandler<'/api/users/:id'> = {
  request(ctx) {
    return { body: { data: ctx.find('user', ctx.params.id) } };
  },
  protocols: protocol({
    response: user,
    sanitize(body) {
      body.data.attributes.email = `user-${body.data.id}@example.com`;
      return body;
    },
  }),
};

// --- named protocols

const errors = v.object({ errors: v.array(v.object({ status: v.string(), title: v.string() })) });
const sanitize = (body: v.InferOutput<typeof user>) => body;

export const NAMED: RouteHandler<'/api/users/:id'> = {
  request(ctx) {
    return { body: { data: ctx.find('user', ctx.params.id) } };
  },
  protocols: {
    found: protocol({ response: user, sanitize }),
    missing: protocol({ response: errors }),
  },
  responseProtocol: (request, response) => (response.status === 404 ? 'missing' : 'found'),
};

// --- a handler that only guards a static relay has no `request`

export const GUARD: RouteHandler = { protocols: protocol({ response: user }) };

// --- static relay and dynamic relay

const router = new Router((r) => {
  r.GET('/api/users/:id', GET);
  r.POST('/api/users', {
    request(ctx) {
      const id = ctx.mintId('user');
      ctx.push({ type: 'user', id, attributes: ctx.bodyResource().attributes });
      return { body: { data: ctx.find('user', id) } };
    },
    protocols: protocol({ response: user }),
  });
});

export const options: RelayOptions = { router, allowUnguarded: false };

export function record(context: object): void {
  startRelay(context, { router });
  startRelay(context, { router, capture: { name: 'users-scene', store: () => createStore() } });
}

export const usersScene = createProgram({
  name: 'users scene',
  store: () => createStore(),
  router,
  ...fromCapture(() => import('../holodeck/generated/users-scene.json')),
});

export function replayScene(context: object): void {
  startProgram(context, usersScene);
}

// --- the two behaviors and the capture

export const scriptedForEachType: Behavior = { id: { user: '3', pet: ['7', '8'] } };

export const scripted: Behavior = {
  id: ['3', '4'],
  patch: [{ type: 'user', id: '3', attributes: { firstName: 'Rey' } }],
};

export const capture: Capture = {
  seed: [{ type: 'user', id: '1', attributes: { firstName: 'Chris', lastName: 'Thoburn', email: 'user-1@example.com' } }],
  behaviors: [{ method: 'POST', route: '/api/users', each: [{ id: '3', patch: [] }] }],
};
