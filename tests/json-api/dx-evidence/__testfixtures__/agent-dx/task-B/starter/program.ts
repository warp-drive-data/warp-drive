import { createProgram } from '@warp-drive/holodeck/program';

import { createStore } from '../../../programs/store';
import { router } from './router';

/**
 * Two users, each with one pet: Chris owns Rey, and Tom owns Pixel.
 */
export const program = createProgram({
  name: 'users and pets',
  store: () => createStore(),
  seed: async () => (await import('./seeds/users-and-pets')).default,
  router,
});
