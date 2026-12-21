import type { Store } from '@warp-drive/core';
import { useRecommendedStore } from '@warp-drive/core';
import { withDefaults } from '@warp-drive/core/reactive';
import type { Handler } from '@warp-drive/core/request';
import { JSONAPICache } from '@warp-drive/json-api';

/**
 * The schemas of this test application. The tests build their client store
 * from them, and each program builds its program store from them.
 */
export const schemas = [
  withDefaults({
    type: 'user',
    fields: [
      { name: 'firstName', kind: 'field' },
      { name: 'lastName', kind: 'field' },
      {
        name: 'pets',
        kind: 'hasMany',
        type: 'pet',
        options: { inverse: 'owner', async: false, linksMode: true },
      },
    ],
  }),
  withDefaults({
    type: 'pet',
    fields: [
      { name: 'name', kind: 'field' },
      {
        name: 'owner',
        kind: 'belongsTo',
        type: 'user',
        options: { inverse: 'pets', async: false, linksMode: true },
      },
    ],
  }),
];

export function createStore(handlers: Handler[] = []): Store {
  const TestStore = useRecommendedStore({ handlers, cache: JSONAPICache, schemas });
  return new TestStore();
}

/**
 * The store of the tests in `did-commit-notification-test.ts`, where a user has embedded messages and no pets.
 */
export function createMessageStore(handlers: Handler[] = []): Store {
  const TestStore = useRecommendedStore({
    handlers,
    cache: JSONAPICache,
    schemas: [
      withDefaults({
        type: 'user',
        fields: [
          { name: 'firstName', kind: 'field' },
          { name: 'lastName', kind: 'field' },
          { name: 'messages', kind: 'schema-array', type: 'message' },
        ],
      }),
      {
        type: 'message',
        identity: null,
        fields: [
          { name: 'id', kind: 'field' },
          { name: 'state', kind: 'field' },
        ],
      },
    ],
  });
  return new TestStore();
}
