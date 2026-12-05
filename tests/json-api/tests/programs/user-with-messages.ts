import { createProgram } from '@warp-drive/holodeck/program';

import { router } from './router';
import { createMessageStore } from './store';

/**
 * One user, Chris, with no messages. This program uses the router of `usersAndPets` with another store and seed.
 */
export const userWithMessages = createProgram({
  name: 'user with messages',
  store: () => createMessageStore(),
  seed: () => [{ type: 'user', id: '1', attributes: { firstName: 'Chris', lastName: 'Thoburn', messages: [] } }],
  router,
});
