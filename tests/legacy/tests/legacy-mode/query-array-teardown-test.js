/* eslint-disable warp-drive/no-legacy-request-patterns */
import { recordIdentifierFor } from '@warp-drive/core';
import { module, setupTest, test } from '@warp-drive/diagnostic/ember';
import { JSONAPIAdapter } from '@warp-drive/legacy/adapter/json-api';
import Model from '@warp-drive/legacy/model';
import { JSONAPISerializer } from '@warp-drive/legacy/serializer/json-api';

import Store from '../serializer/store';

function setupStore(owner) {
  class Person extends Model {}
  class Adapter extends JSONAPIAdapter {
    query(store, schema, query) {
      if (query.fail) {
        return Promise.reject(new Error('query failed'));
      }
      return Promise.resolve({ data: [{ type: 'person', id: '1' }] });
    }
  }

  owner.register('service:store', Store);
  owner.register('model:person', Person);
  owner.register('adapter:application', Adapter);
  owner.register('serializer:application', JSONAPISerializer);
  return owner.lookup('service:store');
}

module('Legacy | Query array teardown', function (hooks) {
  setupTest(hooks);

  test('destroy removes only the selected query from the manager indexes', async function (assert) {
    const store = setupStore(this.owner);
    const manager = store.recordArrayManager;
    const first = await store.query('person', { page: 1 });
    const second = await store.query('person', { page: 2 });
    const key = recordIdentifierFor(first[0]);

    first.destroy();
    assert.false(manager._managed.has(first));
    assert.false(manager._set.has(first));
    assert.false(manager._identifiers.get(key).has(first));
    assert.true(manager._identifiers.get(key).has(second));

    store.unloadRecord(second[0]);
    assert.equal(second.length, 0, 'the other query still receives removals');
    assert.false(manager._identifiers.has(key), 'the last removal releases the reverse index');
    second.destroy();
    assert.false(manager._set.has(second));
  });

  test('an in-flight update cannot register a destroyed query again', async function (assert) {
    const store = setupStore(this.owner);
    const manager = store.recordArrayManager;
    const people = await store.query('person', { page: 1 });
    const key = recordIdentifierFor(people[0]);

    const update = people.update();
    people.destroy();
    await update;

    assert.equal(people.length, 0, 'the late response does not repopulate the array');
    assert.false(manager._managed.has(people));
    assert.false(manager._set.has(people));
    assert.false(manager._identifiers.has(key));
  });

  test('a failed query leaves no unreachable collection in the manager', async function (assert) {
    const store = setupStore(this.owner);
    const manager = store.recordArrayManager;
    try {
      await store.query('person', { fail: true });
      assert.ok(false, 'expected query to reject');
    } catch (error) {
      assert.equal(error.message, 'query failed');
    }
    assert.equal(manager._managed.size, 0);
    assert.equal(manager._set.size, 0);
  });
});
