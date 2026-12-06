import { CacheHandler, recordIdentifierFor, RequestManager, Store } from '@warp-drive/core';
import { checkout } from '@warp-drive/core/reactive';
import { DefaultCachePolicy } from '@warp-drive/core/store';
import type { CacheCapabilitiesManager, ResourceKey } from '@warp-drive/core/types';
import type { Type } from '@warp-drive/core/types/symbols';
import { module, test } from '@warp-drive/diagnostic';
import { WorkerFetch } from '@warp-drive/experiments/worker-fetch';
import { MockServerHandler } from '@warp-drive/holodeck';
import { DELETE, GET, PATCH, POST } from '@warp-drive/holodeck/mock';
import { JSONAPICache } from '@warp-drive/json-api';
import { instantiateRecord, registerDerivations, SchemaService, teardownRecord } from '@warp-drive/schema-record';
import { buildBaseURL } from '@warp-drive/utilities';
import { createRecord, deleteRecord, updateRecord } from '@warp-drive/utilities/json-api';

import { UserSchema } from './user-schema';

type User = { id: string; firstName: string; lastName: string };
type NewUser = { [Type]: 'user'; id: string | null; firstName: string; lastName: string };

function createWorker() {
  return new Worker(new URL('./mutation-worker.ts', import.meta.url));
}

function createTabStore(worker: Worker, mockHandler: MockServerHandler) {
  class TabStore extends Store {
    constructor() {
      super();
      const rm = (this.requestManager = new RequestManager());
      rm.use([mockHandler, new WorkerFetch(worker)]);
      rm.useCache(CacheHandler);
      this.lifetimes = new DefaultCachePolicy({
        apiCacheHardExpires: 60_000,
        apiCacheSoftExpires: 30_000,
      });
    }

    createCache(capabilities: CacheCapabilitiesManager) {
      return new JSONAPICache(capabilities);
    }

    createSchemaService() {
      const schema = new SchemaService();
      registerDerivations(schema);
      schema.registerResource(UserSchema);
      return schema;
    }

    instantiateRecord(identifier: ResourceKey, createRecordArgs: { [key: string]: unknown }): unknown {
      return instantiateRecord(this, identifier, createRecordArgs);
    }

    teardownRecord(record: unknown): void {
      return teardownRecord(record);
    }
  }

  return new TabStore();
}

function getUserWithStableCacheKey() {
  return { url: buildBaseURL({ resourcePath: 'users/1' }), cacheOptions: { key: 'users/1' } };
}

const chris = { id: '1', type: 'user', attributes: { firstName: 'Chris', lastName: 'Thoburn' } };
const christopher = { id: '1', type: 'user', attributes: { firstName: 'Christopher', lastName: 'Thoburn' } };
const patchBody = JSON.stringify({ data: { type: 'user', id: '1', attributes: { firstName: 'Christopher' } } });

module('Integration | DataWorker | Mutations', function () {
  test('updateRecord through the worker resolves and updates the saving tab', async function (assert) {
    const store = createTabStore(createWorker(), new MockServerHandler(this));

    await GET(this, 'users/1', () => ({ data: chris }));
    const user = (await store.request<{ data: User }>(getUserWithStableCacheKey())).content.data;
    assert.equal(user.firstName, 'Chris', 'fetched through the worker');

    await PATCH(this, 'users/1', () => ({ data: christopher }), { body: patchBody });

    const editable = await checkout<User>(user);
    editable.firstName = 'Christopher';
    await store.request({ ...updateRecord(editable, { patch: true }), body: patchBody });

    assert.equal(user.firstName, 'Christopher', 'the saving tab sees the committed value');
    assert.false(store.cache.hasChangedAttrs(recordIdentifierFor(user)), 'the saving tab holds no dirty state');
  });

  test('updateRecord keeps the edit of the saving tab when the API returns no resource', async function (assert) {
    const store = createTabStore(createWorker(), new MockServerHandler(this));

    await GET(this, 'users/1', () => ({ data: chris }));
    const user = (await store.request<{ data: User }>(getUserWithStableCacheKey())).content.data;

    await PATCH(this, 'users/1', () => ({ meta: { saved: true } }), { body: patchBody });

    const editable = await checkout<User>(user);
    editable.firstName = 'Christopher';
    await store.request({ ...updateRecord(editable, { patch: true }), body: patchBody });

    assert.equal(user.firstName, 'Christopher', 'the saving tab commits its edit');
    assert.false(store.cache.hasChangedAttrs(recordIdentifierFor(user)), 'the saving tab holds no dirty state');
  });

  test('updateRecord keeps the edit of the saving tab when the API returns a part of the resource', async function (assert) {
    const store = createTabStore(createWorker(), new MockServerHandler(this));

    await GET(this, 'users/1', () => ({ data: chris }));
    const user = (await store.request<{ data: User }>(getUserWithStableCacheKey())).content.data;

    const partial = { id: '1', type: 'user', attributes: { lastName: 'Thoburn-Smith' } };
    await PATCH(this, 'users/1', () => ({ data: partial }), { body: patchBody });

    const editable = await checkout<User>(user);
    editable.firstName = 'Christopher';
    await store.request({ ...updateRecord(editable, { patch: true }), body: patchBody });

    assert.equal(user.firstName, 'Christopher', 'the saving tab commits its edit');
    assert.equal(user.lastName, 'Thoburn-Smith', 'the saving tab takes the value from the API');
    assert.false(store.cache.hasChangedAttrs(recordIdentifierFor(user)), 'the saving tab holds no dirty state');
  });

  test('updateRecord that names its record only in `records` resolves and updates the saving tab', async function (assert) {
    const store = createTabStore(createWorker(), new MockServerHandler(this));

    await GET(this, 'users/1', () => ({ data: chris }));
    const user = (await store.request<{ data: User }>(getUserWithStableCacheKey())).content.data;

    await PATCH(this, 'users/1', () => ({ data: christopher }), { body: patchBody });

    const editable = await checkout<User>(user);
    editable.firstName = 'Christopher';
    await store.request({
      op: 'updateRecord',
      method: 'PATCH',
      url: buildBaseURL({ resourcePath: 'users/1' }),
      records: [recordIdentifierFor(user)],
      body: patchBody,
    });

    assert.equal(user.firstName, 'Christopher', 'the saving tab sees the committed value');
    assert.false(store.cache.hasChangedAttrs(recordIdentifierFor(user)), 'the saving tab holds no dirty state');
  });

  test('createRecord through the worker resolves and gives the new record its id', async function (assert) {
    const store = createTabStore(createWorker(), new MockServerHandler(this));

    const attributes = { firstName: 'Wesley', lastName: 'Thoburn' };
    const body = JSON.stringify({ data: { type: 'user', attributes } });
    await POST(this, 'users', () => ({ data: { id: '2', type: 'user', attributes } }), { body });

    const user = store.createRecord<NewUser>('user', attributes);
    const key = recordIdentifierFor(user);
    assert.true(store.cache.isNew(key), 'the record is new before the save');

    await store.request({ ...createRecord(user), body });

    assert.equal(user.id, '2', 'the new record has the id from the response');
    assert.equal(user.firstName, 'Wesley', 'the new record keeps its fields');
    assert.false(store.cache.isNew(key), 'the record is no longer new');
  });

  test('a rejected createRecord rejects in the saving tab, and a second try saves the record', async function (assert) {
    const store = createTabStore(createWorker(), new MockServerHandler(this));

    const attributes = { firstName: 'Wesley', lastName: 'Thoburn' };
    const body = JSON.stringify({ data: { type: 'user', attributes } });
    const errors = [{ status: '422', title: 'Invalid Attribute', detail: 'too long' }];
    await POST(this, 'users', () => ({ errors }), { body, status: 422 });
    await POST(this, 'users', () => ({ data: { id: '2', type: 'user', attributes } }), { body });

    const user = store.createRecord<NewUser>('user', attributes);
    const key = recordIdentifierFor(user);

    await assert.throws(
      () => store.request({ ...createRecord(user), body }),
      /422 Unprocessable Entity/,
      'the first request rejects with the status of the API response'
    );
    assert.true(store.cache.isNew(key), 'the record is still new');

    await store.request({ ...createRecord(user), body });

    assert.equal(user.id, '2', 'the second request gives the record its id');
    assert.false(store.cache.isNew(key), 'the record is no longer new');
  });

  test('deleteRecord through the worker resolves and the saving tab commits the deletion', async function (assert) {
    const store = createTabStore(createWorker(), new MockServerHandler(this));

    await GET(this, 'users/1', () => ({ data: chris }));
    const user = (await store.request<{ data: User }>(getUserWithStableCacheKey())).content.data;
    const key = recordIdentifierFor(user);

    await DELETE(this, 'users/1', () => ({ meta: { deleted: true } }));

    store.deleteRecord(user);
    await store.request(deleteRecord(user));

    assert.true(store.cache.isDeletionCommitted(key), 'the saving tab commits the deletion');
  });

  test('a rejected updateRecord rejects in the saving tab and keeps the edit', async function (assert) {
    const store = createTabStore(createWorker(), new MockServerHandler(this));

    await GET(this, 'users/1', () => ({ data: chris }));
    const user = (await store.request<{ data: User }>(getUserWithStableCacheKey())).content.data;

    const errors = [
      {
        status: '422',
        title: 'Invalid Attribute',
        detail: 'too long',
        source: { pointer: '/data/attributes/firstName' },
      },
    ];
    await PATCH(this, 'users/1', () => ({ errors }), { body: patchBody, status: 422 });

    const editable = await checkout<User>(user);
    editable.firstName = 'Christopher';

    await assert.throws(
      () => store.request({ ...updateRecord(editable, { patch: true }), body: patchBody }),
      /422 Unprocessable Entity/,
      'the request rejects with the status of the API response'
    );

    assert.equal(user.firstName, 'Chris', 'the committed value does not change');
    assert.equal(editable.firstName, 'Christopher', 'the edit stays');
    assert.true(store.cache.hasChangedAttrs(recordIdentifierFor(user)), 'the saving tab still holds the dirty state');
  });

  test('a second tab on the same worker gets the saved value with no request to the API', async function (assert) {
    const worker = createWorker();
    const mockHandler = new MockServerHandler(this);
    const tabA = createTabStore(worker, mockHandler);
    const tabB = createTabStore(worker, mockHandler);

    await GET(this, 'users/1', () => ({ data: chris }));
    const userA = (await tabA.request<{ data: User }>(getUserWithStableCacheKey())).content.data;

    await PATCH(this, 'users/1', () => ({ data: christopher }), { body: patchBody });

    const editable = await checkout<User>(userA);
    editable.firstName = 'Christopher';
    await tabA.request({ ...updateRecord(editable, { patch: true }), body: patchBody });
    assert.equal(userA.firstName, 'Christopher', 'tab A sees its own save');

    const userB = (await tabB.request<{ data: User }>(getUserWithStableCacheKey())).content.data;
    assert.equal(
      userB.firstName,
      'Christopher',
      'tab B gets the saved value from the worker, the API has no second GET mock'
    );
  });
});
