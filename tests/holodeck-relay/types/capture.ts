/**
 * Type proof for the capture file of a dynamic relay. `pnpm check:types` compiles it.
 *
 * TypeScript gives a JSON import the type of its literal content, with `string`
 * where a capture has a method name. `fromCapture` takes the loader as it is
 * and checks the content at run time, so the author writes no cast.
 */
import type { Store } from '@warp-drive/core';
import type { Program } from '@warp-drive/holodeck/program';
import { createProgram, Router } from '@warp-drive/holodeck/program';
import type { Capture } from '@warp-drive/holodeck/relay';
import { fromCapture, startRelay } from '@warp-drive/holodeck/relay';

declare const createStore: () => Store;
const router = new Router((r) => {
  r.GET('/api/users/:id', () => ({ request: (ctx) => ({ body: { data: ctx.find('user', ctx.params.id) } }) }));
});

export const usersScene: Program = createProgram({
  name: 'users scene',
  store: createStore,
  router,
  ...fromCapture(() => import('../holodeck/generated/users-scene.json')),
});

// a capture that the author builds by hand has a type
export const capture: Capture = {
  seed: [{ type: 'user', id: '1', attributes: { firstName: 'Chris' } }],
  behaviors: [{ method: 'POST', route: '/api/users', each: [{ id: '3' }] }],
};

export function record(context: object): void {
  startRelay(context, { router, capture: { name: 'users-scene', store: createStore } });
  // @ts-expect-error a capture needs a store
  startRelay(context, { router, capture: { name: 'users-scene' } });
}
