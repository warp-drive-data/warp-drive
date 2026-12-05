import { createProgram } from '@warp-drive/holodeck/program';

import { createStore } from '../../programs/store';
import { router } from './router';

export const usersAndPets = createProgram({
  name: 'dx vision',
  store: () => createStore(),
  seed: async () => (await import('../../programs/seeds/users-and-pets')).default,
  router,
  behaviors: (r) => {
    r.POST('/api/user', { id: '3' });
  },
});
