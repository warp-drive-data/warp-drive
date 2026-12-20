import { setOwner } from '@ember/owner';

import { recordIdentifierFor } from '@warp-drive/core';
import type { PrivateRequestStateService } from '@warp-drive/core/store/-private';
import type { Type } from '@warp-drive/core/types/symbols';
import { module, setupTest, test } from '@warp-drive/diagnostic/ember';
import { JSONAPICache } from '@warp-drive/json-api';
import { useLegacyStore } from '@warp-drive/legacy';
import Model, { hasMany } from '@warp-drive/legacy/model';
import { LEGACY_SUPPORT } from '@warp-drive/legacy/model/-private';
import { withRestoredDeprecatedModelRequestBehaviors as withLegacy } from '@warp-drive/legacy/model/migration-support';

const Store = useLegacyStore({
  linksMode: false,
  cache: JSONAPICache,
});

module('Legacy | Unload | legacy support', function (hooks) {
  setupTest(hooks);

  test('unloading a schema-backed legacy record releases its legacy support', function (assert) {
    type User = {
      id: string | null;
      name: string;
      friends: User[];
      [Type]: 'user';
    };
    const store = new Store();
    setOwner(store, this.owner);
    this.owner.register('service:store', store, { instantiate: false });

    store.schema.registerResource(
      withLegacy({
        type: 'user',
        fields: [
          { name: 'name', type: null, kind: 'attribute' },
          { name: 'friends', type: 'user', kind: 'hasMany', options: { async: false, inverse: 'friends' } },
        ],
      })
    );

    const user = store.push<User>({
      data: {
        type: 'user',
        id: '1',
        attributes: { name: 'Chris' },
        relationships: { friends: { data: [] } },
      },
    });
    const identifier = recordIdentifierFor(user);

    assert.equal(user.friends.length, 0, 'the relationship is readable');
    assert.true(LEGACY_SUPPORT.has(identifier), 'accessing a relationship creates legacy support');

    store.unloadRecord(user);

    assert.false(LEGACY_SUPPORT.has(identifier), 'unloading the record releases its legacy support');
  });

  test('unloading a class-based legacy record releases its legacy support', function (assert) {
    class Tag extends Model {
      @hasMany('tag', { async: false, inverse: null })
      related;

      declare [Type]: 'tag';
    }
    this.owner.register('model:tag', Tag);
    const store = new Store();
    setOwner(store, this.owner);
    this.owner.register('service:store', store, { instantiate: false });

    const tag = store.push<Tag>({
      data: {
        type: 'tag',
        id: '1',
        relationships: { related: { data: [] } },
      },
    });
    const identifier = recordIdentifierFor(tag);

    assert.equal(tag.related.length, 0, 'the relationship is readable');
    assert.true(LEGACY_SUPPORT.has(identifier), 'accessing a relationship creates legacy support');

    store.unloadRecord(tag);

    assert.false(LEGACY_SUPPORT.has(identifier), 'unloading the record releases its legacy support');
  });

  test('unloading a model releases its request and notification subscriptions', async function (assert) {
    class Item extends Model {
      declare [Type]: 'item';
    }
    this.owner.register('model:item', Item);
    const store = new Store();
    setOwner(store, this.owner);
    this.owner.register('service:store', store, { instantiate: false });

    const item = store.push<Item>({ data: { type: 'item', id: '1' } });
    const identifier = recordIdentifierFor(item);
    const requests = store.getRequestStateService() as PrivateRequestStateService;
    const { _subscriptions } = requests as unknown as { _subscriptions: Map<object, unknown[]> };
    const { _cache } = store.notifications as unknown as { _cache: Map<object, unknown[]> };

    // Force lazy RecordState creation in production builds too.
    assert.false(item.isSaving);
    assert.true(_subscriptions.has(identifier));
    assert.true(_cache.has(identifier));

    const request = { data: [{ op: 'findRecord', recordIdentifier: identifier, options: undefined }] };
    const first = requests._enqueue(Promise.resolve(), request);
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const second = requests._enqueue(pending, request);
    assert.equal(requests.getPendingRequestsForRecord(identifier).length, 2);
    await first;
    assert.equal(requests.getPendingRequestsForRecord(identifier).length, 1, 'the second request stays pending');
    finish();
    await second;
    assert.false(requests._pending.has(identifier), 'the last settlement removes the pending entry');

    store.unloadRecord(item);
    assert.false(_subscriptions.has(identifier), 'the record state is no longer retained');
    assert.false(_cache.has(identifier), 'the last unsubscribe removes the notification entry');

    const other = store.push<Item>({ data: { type: 'item', id: '2' } });
    const otherKey = recordIdentifierFor(other);
    assert.false(other.isSaving);
    const observe = () => assert.ok(false, 'unloading should not dispatch a request');
    requests.subscribeForRecord(otherKey, observe);
    store.unloadRecord(other);
    assert.equal(_subscriptions.get(otherKey)?.length, 1);
    assert.equal(_subscriptions.get(otherKey)?.[0], observe, 'an independent subscriber is preserved');
  });
});
