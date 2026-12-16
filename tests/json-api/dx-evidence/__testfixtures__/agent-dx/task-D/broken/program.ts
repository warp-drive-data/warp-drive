import { createProgram } from '@warp-drive/holodeck/program';

import { createStore } from '../../../programs/store';
import { router } from './router';

export const program = createProgram({
  name: 'users and pets',
  store: () => createStore(),
  seed: async () => (await import('./seeds/users-and-pets')).default,
  router,
});

/**
 * The second PATCH of a user is a conflict.
 */
export const flaky = createProgram({
  name: 'flaky',
  store: () => createStore(),
  seed: async () => (await import('./seeds/users-and-pets')).default,
  router,
  behaviors: (r) => {
    r.PATCH('/api/users/:id', [
      {},
      { error: { status: 409, body: { errors: [{ status: '409', title: 'Conflict' }] } } },
    ]);
  },
});
