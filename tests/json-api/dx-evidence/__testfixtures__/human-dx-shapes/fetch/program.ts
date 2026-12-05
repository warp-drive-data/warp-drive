import { createStore } from '../../programs/store';
import { registerProgram } from './api';
import { router } from './router';

declare module './api' {
  interface ProgramRegistry {
    'dx-fetch-users-and-pets': true;
  }
}

registerProgram('dx-fetch-users-and-pets', {
  store: () => createStore(),
  seed: async () => (await import('../../programs/seeds/users-and-pets')).default,
  router,
});
