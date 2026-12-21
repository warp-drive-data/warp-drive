import { createProgram } from '@warp-drive/holodeck/program';

import { router } from './router';
import { createStore } from './store';

/**
 * Two users, each with one pet: Chris owns Rey, and Tom owns Pixel.
 */
export const usersAndPets = createProgram({
  name: 'users and pets',
  store: () => createStore(),
  seed: async () => (await import('./seeds/users-and-pets')).default,
  router,
});
