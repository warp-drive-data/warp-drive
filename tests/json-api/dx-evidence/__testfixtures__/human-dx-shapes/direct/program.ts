import { createStore } from '../../programs/store';
import { createProgram } from './api';
import { router, stateIdRouter } from './router';

export const usersAndPets = createProgram({
  name: 'dx direct',
  store: () => createStore(),
  seed: async () => (await import('../../programs/seeds/users-and-pets')).default,
  router,
});

// dx:option state-ids
export const usersAndPetsStateIds = createProgram({
  name: 'dx direct (ids from state)',
  store: () => createStore(),
  seed: async () => (await import('../../programs/seeds/users-and-pets')).default,
  router: stateIdRouter,
});
// dx:end-option
