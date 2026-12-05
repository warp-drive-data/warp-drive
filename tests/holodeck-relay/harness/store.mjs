/**
 * The store of the test application of the harness: its schemas and the
 * signal hooks that a framework integration gives a real application.
 */
import { useRecommendedStore } from '@warp-drive/core';
import { setupSignals } from '@warp-drive/core/configure';
import { withDefaults } from '@warp-drive/core/reactive';
import { JSONAPICache } from '@warp-drive/json-api';

// Nothing renders in the harness, so a signal has nothing to notify.
setupSignals(() => ({
  createSignal: () => ({}),
  consumeSignal() {},
  notifySignal() {},
  createMemo: (object, key, fn) => fn,
  willSyncFlushWatchers: () => false,
}));

export const schemas = [
  withDefaults({
    type: 'user',
    fields: [
      { name: 'firstName', kind: 'field' },
      { name: 'lastName', kind: 'field' },
      { name: 'email', kind: 'field' },
    ],
  }),
];

export function createStore() {
  const TestStore = useRecommendedStore({ handlers: [], cache: JSONAPICache, schemas });
  return new TestStore();
}
