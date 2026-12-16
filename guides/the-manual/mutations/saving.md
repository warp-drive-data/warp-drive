---
title: Saving Changes
description: Save edited, new, and deleted records with store.request, including what a request needs for the cache to commit its changes, how builder options and handlers affect a save, and how to save many records in one transaction.
---

# Saving Changes

A save is a request. When the request tells the cache which records it saves, and it
succeeds, the cache **commits** those records' changes: their unsaved edits from
[Mutating State](./mutations.md) become part of the cache's remote state, its record of what
the server has. When it fails, the edits stay unsaved, so the user can fix them and try
again. The [Overview](./index.md#local-and-remote-state) explains the two layers.

A builder makes the request, and handlers send it and turn the response into data the cache
can read. This page covers what each needs to do for a save to commit.

## What Commits an Edit

A request commits changes when all three of these are true:

1. It is sent with [`store.request`](/api/@warp-drive/core/classes/Store#request), so it passes
   through the store's cache. A request sent with a bare `RequestManager`, or with
   `cacheOptions[SkipCache]` set, never reaches it. (`SkipCache` is a symbol exported from
   `@warp-drive/core/types/request`.)
2. Its `op` is `'createRecord'`, `'updateRecord'`, or `'deleteRecord'`. This is what makes a
   request a save. The HTTP method doesn't: a `POST` without one of these ops is not a save.
3. Its `records` lists the cache key of every record it saves.

```ts
import { cacheKeyFor } from '@warp-drive/core';
import { serializePatch } from '@warp-drive/utilities/json-api';

const key = cacheKeyFor(user);

await store.request({
  url: `/api/users/${user.id}`,
  method: 'PATCH',
  body: JSON.stringify(serializePatch(store.cache, key)),
  op: 'updateRecord',
  records: [key],
});
```

The request succeeds when your handlers return a response, and fails when one of them throws.
The [`Fetch`](/api/@warp-drive/core/variables/Fetch) handler, which sends requests in a store
made with `useRecommendedStore`, throws for an error status such as a `4xx` or `5xx`.

The cache never reads the request's body, URL, or method. Those are for the server. So the
cache doesn't commit what you sent: it commits the record's unsaved field edits as they were
when the request started, whatever subset of them the body held. Send them all, or save the
rest separately.

A save commits **field** edits. Relationship edits are different: they stay unsaved until a
response includes the relationship's new value, as remote state. If your server answers a save
with a `204`, or with a resource that leaves its relationships out, the relationship edits
stay unsaved. Have the server return the relationships it saved, or
[patch](./operations.md#resources) them in.

### Without `records`

A request with a save `op` but no `records` is still sent, and its response is still cached,
but the cache can't connect it to any record's edits:

- Edits aren't committed. They stay unsaved, unless the response holds the record with the same
  values, which drops matching edits as any response does.
- A new record never gets its `id`, since nothing ties the response to it.
- A failure isn't recorded on any record.
- A response with no resources in it, such as a `204`, changes nothing in the cache. A
  `'deleteRecord'` without `records` doesn't remove the record.

That's the right choice for a save that has no local record behind it, such as
[a create sent straight from a form](#creating-from-a-form). Otherwise, list the records.

## The Save Lifecycle

For each record in `records`:

1. **The request starts.** The record's unsaved edits move **in flight**. Edits made while
   the request is out start a fresh set of unsaved edits. They aren't part of this save, and
   stay unsaved after it.
2. **It succeeds.** The in-flight edits become remote state. Then any data the response has for
   the record is merged on top, so a change the server made, such as an `updatedAt` timestamp,
   wins. A new record gets its `id` and is no longer new. Errors from an earlier failed save are
   cleared. A deleted record is removed from every cached list and relationship.
3. **Or it fails.** The in-flight edits go back to being unsaved edits, without overwriting any
   newer ones. Errors in the response are recorded on the record. See
   [When a Save Fails](#when-a-save-fails).

A LegacyMode record, or a PolarisMode editable copy, shows its edits the whole time. A
PolarisMode record that isn't checked out shows them once the save commits.

Avoid saving one record twice at once. A second save that starts before the first finishes
puts its edits in flight alongside the first's, and whichever finishes first commits both, even
though the server hasn't received the second yet. Wait for each save to finish before starting
the next.

## What the Response Should Contain

The cache reads the response your handlers return, so it has to be in the cache's format.
For the default JSON:API cache, that's a [{json:api}](https://jsonapi.org/) document. If your
API returns something else, a [handler](#where-handlers-fit) converts it.

| The response's `data` | What the cache does |
| --- | --- |
| Nothing: a `204`, or no `data` | Commits the in-flight edits as they are. |
| One resource | Merges the resource into the first record in `records`. Any other records commit as if nothing came back, so a new one among them must already have an `id`. |
| An array of resources | Merges each entry into the record at the same position in `records`. The array must be as long as `records`, and in the same order: the cache asserts on a different length in development builds, and can't detect a different order. A `null` entry commits its record as if nothing came back. |

Anything in `included` is added to the cache, as with any response.

A new record must end up with an `id`. Either the response includes one, or you
[set one in the browser](#creating-records) before saving. Otherwise the cache asserts in
development builds.

`store.request` resolves with a response whose `content.data` holds the saved records: an array
in `records` order when the response held an array, and otherwise the first record in `records`.

## Builder Options That Affect a Save

| Option | Effect on a save |
| --- | --- |
| `op` | Makes the request a save. `'deleteRecord'` also commits every record in `records` as deleted. After a successful `'createRecord'`, the cache policy invalidates cached requests, as the next row describes. |
| `records` | Names the records whose edits go in flight, commit, or return on failure, and the order the response's array follows. |
| `cacheOptions.types` | On a successful `'createRecord'`, invalidates the cached requests registered for these types, as well as for the types in `records`. A request is registered for a type by sending it with `cacheOptions.types` too, which is how a list says that new records of that type could change it. No effect on `'updateRecord'` or `'deleteRecord'`. |
| `cacheOptions[SkipCache]` | Skips the cache entirely. Nothing goes in flight or commits. |
| `cacheOptions.reload`, `backgroundReload` | No effect. A save is never answered from the cache: it always goes to the network. |
| `url`, `method`, `headers`, `body` | Not read by the cache. They tell your handlers, and your server, what to do. |

`withReactiveResponse` only sets the type `store.request` resolves with. It doesn't change what
the cache does, and `content.data` holds records with or without it.

Invalidation is how a create reaches lists. Chapter 4 of the TodoMVC tutorial,
[Create](../../tutorials/todomvc/create.md), walks through it.

## REST-Style Saves

A REST-style API saves one resource per request, at that resource's URL. The builders in
`@warp-drive/utilities` build these requests, setting the `url`, `method`, `headers`, `op`,
and `records`, for [{json:api}](/api/@warp-drive/utilities/json-api/),
[REST](/api/@warp-drive/utilities/rest/), and
[ActiveRecord](/api/@warp-drive/utilities/active-record/) style APIs. They don't set a `body`,
since only your app knows what its server expects. The {json:api} package has two serializers
that produce one from the cache:
[`serializePatch`](/api/@warp-drive/utilities/json-api/functions/serializePatch), for only a
record's changes, and
[`serializeResources`](/api/@warp-drive/utilities/json-api/functions/serializeResources), for
the whole record.

[Builders](../requests/builders.md#built-in-builders) recommends wrapping general-purpose
builders like these in your own, so the rest of your app calls `saveUser(user)` rather than
assembling a request.

These replace `record.save()` and `record.destroyRecord()`. LegacyMode records still have
those methods, but they are deprecated in favor of `store.request`.

### Updating Records

```ts
import { cacheKeyFor } from '@warp-drive/core';
import { serializePatch, updateRecord } from '@warp-drive/utilities/json-api';

const request = updateRecord(user, { patch: true });
request.body = JSON.stringify(serializePatch(store.cache, cacheKeyFor(user)));

await store.request(request);
```

`updateRecord` sends a `PUT` unless you pass `patch: true`. In PolarisMode, pass the editable
copy or the original record. Both have the same cache key.

### Creating Records

Make the record with [`store.createRecord`](./mutations.md#creating-records), then save it:

```ts
import { cacheKeyFor } from '@warp-drive/core';
import { createRecord, serializeResources } from '@warp-drive/utilities/json-api';

const user = store.createRecord<User>('user', { name: 'Chris' });

const request = createRecord(user);
request.body = JSON.stringify(serializeResources(store.cache, cacheKeyFor(user)));

await store.request(request);
user.id; // the id from the response
```

The response is merged into the record you created rather than into a new one. Once the save
succeeds, that record has its `id`, and anything holding it, such as a component or a
relationship, keeps working.

If your app generates ids, such as UUIDs, pass one to `createRecord` as `id`. Then the server
doesn't need to return one, and a `204` is a valid response.

### Creating From a Form

When nothing in your app needs the record before the server has it, skip the local record.
Send the form's values as the body, with `op: 'createRecord'` and no `records`:

```ts
import { withReactiveResponse } from '@warp-drive/core/request';

await store.request(
  withReactiveResponse<User>({
    url: '/api/users',
    method: 'POST',
    body: JSON.stringify({ data: { type: 'user', attributes: { name } } }),
    op: 'createRecord',
    cacheOptions: { types: ['user'] },
  })
);
```

The response's resource is added to the cache like any other, and `cacheOptions.types` makes
the lists of users refetch. There's no local record, so a failure leaves nothing to roll back:
the error is only on the rejected request. The TodoMVC tutorial's
[Create](../../tutorials/todomvc/create.md) chapter uses this pattern.

### Deleting Records

```ts
import { deleteRecord } from '@warp-drive/utilities/json-api';

await store.request(deleteRecord(user));
```

The `'deleteRecord'` op commits the record as deleted, so you don't need to mark it with
[`store.deleteRecord`](./mutations.md#deleting-records) first. Mark it first if the UI should
treat it as deleted while the request is out. In PolarisMode, pass either the original record
or its editable copy, to the builder or to `store.deleteRecord`.

## Transactions

Some APIs save many records in one request, all or nothing. List every record the request saves
in `records`, and have the response hold one entry per record, in the same order.

### Creating Many Records

```ts
import { cacheKeyFor } from '@warp-drive/core';
import { withReactiveResponse } from '@warp-drive/core/request';
import { serializeResources } from '@warp-drive/utilities/json-api';

const keys = names.map((name) => cacheKeyFor(store.createRecord<User>('user', { name })));

const { content } = await store.request(
  withReactiveResponse<User[]>({
    url: '/api/users/bulk',
    method: 'POST',
    body: JSON.stringify(serializeResources(store.cache, keys)),
    op: 'createRecord',
    records: keys,
  })
);
```

For a body like this:

```json
{
  "data": [
    { "type": "user", "lid": "@lid:user-1", "attributes": { "name": "Chris" } },
    { "type": "user", "lid": "@lid:user-2", "attributes": { "name": "Wes" } }
  ]
}
```

the server returns the saved users in the same order, each with its `id`. Each is merged into
the record at its position in `records`, and `content.data` holds the saved records.

Each `lid` is a new record's local id: the part of its cache key that exists before the server
assigns an `id`. The server doesn't need it, but it can echo each `lid` back with its result. If
the server can't keep the order, a handler can then use those `lid`s to sort the results into
`records` order before the cache reads them.

### Lists of Operations

Other APIs take a list of operations and apply them together, such as the
[{json:api} Atomic Operations](https://jsonapi.org/ext/atomic/) extension. One request can then
create, update, and delete records at once.

A request has one `op`, but the cache only uses it to decide three things: that the request is a
save, whether to commit every record as deleted, and whether to invalidate lists afterward. For
a mixed list:

- Mark the records being deleted with [`store.deleteRecord`](./mutations.md#deleting-records)
  first. A record marked deleted commits as deleted, whatever the request's `op`.
- Use `op: 'createRecord'` if the list creates anything, so lists are invalidated afterward, and
  `'updateRecord'` if it doesn't. Don't use `'deleteRecord'`, which would commit every record as
  deleted.

A builder turns each record's state into an operation:

```ts
import type { Store } from '@warp-drive/core';
import type { ResourceKey } from '@warp-drive/core/types/identifier';
import { serializePatch, serializeResources } from '@warp-drive/utilities/json-api';

/** POST /api/operations, using {json:api} Atomic Operations */
export function saveChanges(store: Store, records: ResourceKey[]) {
  const { cache } = store;
  const operations = records.map((key) => {
    if (cache.isNew(key)) {
      return { op: 'add', data: serializeResources(cache, key).data };
    }
    if (cache.isDeleted(key)) {
      // Only saved records reach here: deleting a new record removes it right away.
      return { op: 'remove', ref: { type: key.type, id: key.id } };
    }
    // serializePatch returns { data: { type, id, attributes?, relationships? } }
    return { op: 'update', data: serializePatch(cache, key).data };
  });

  const op: 'createRecord' | 'updateRecord' = records.some((key) => cache.isNew(key))
    ? 'createRecord'
    : 'updateRecord';

  return {
    url: '/api/operations',
    method: 'POST',
    headers: new Headers({ 'Content-Type': 'application/vnd.api+json; ext="https://jsonapi.org/ext/atomic"' }),
    body: JSON.stringify({ 'atomic:operations': operations }),
    op,
    records,
    options: { atomic: true },
  };
}
```

Call it with the keys of everything the user changed, then `store.request(saveChanges(store, keys))`.

The server answers with `atomic:results`, one per operation and in the same order, which isn't a
document the cache reads. A handler turns it into one:

```ts
import type { Handler } from '@warp-drive/core/request';

type AtomicResults = { 'atomic:results': { data?: unknown }[] };

export const AtomicOperations: Handler = {
  async request(context, next) {
    const { content } = await next(context.request);
    if (!context.request.options?.atomic) {
      return content;
    }

    // One entry per operation, in order. A `remove` has no data, so it becomes
    // `null`, which commits that record without merging anything into it.
    const results = (content as AtomicResults)['atomic:results'];
    return { data: results.map((result) => result.data ?? null) };
  },
};
```

Each record then commits from its own entry. The `options` property is any data your builder
wants to hand your handlers, and this handler uses it to pick out the requests it should change.

Add the handler to your store's `handlers`. `useRecommendedStore` puts them ahead of the
`Fetch` handler that sends the request:

```ts
import { useRecommendedStore } from '@warp-drive/core';
import { JSONAPICache } from '@warp-drive/json-api';

export default useRecommendedStore({
  cache: JSONAPICache,
  handlers: [AtomicOperations],
  schemas: [
    // your schemas
  ],
});
```

## Where Handlers Fit

`store.request` runs a request through the store's cache handler first, then your
[handlers](../requests/handlers.md), then the network. The cache handler reads `op` and
`records` from the request your builder made, before your handlers run. A handler that sends a
different request with `next` changes what reaches the server, but not which records commit. So
set `op` and `records` in the builder.

Handlers are for what many saves share:

- **Request bodies.** Instead of every builder calling a serializer, one handler can build the
  body for every save from its `records`.
- **Headers**, such as auth or a content type.
- **Responses.** Converting the API's format into the cache's, and putting a transaction's
  results in `records` order. The cache reads what the last handler returns.
- **Errors.** Throwing makes the save fail. To record errors on the records, throw an error whose
  `content` holds an `errors` array, as the `Fetch` handler does for a {json:api} error response.

## When a Save Fails

When a save fails, `store.request` rejects, and every record in `records` goes back to how it
was before the save: its edits are unsaved again, a new record is still new, and a record marked
deleted is still marked. The user's edits aren't lost, so they can fix them and save again, or
you can [roll them back](./mutations.md#discarding-changes).

If the error response has an `errors` array, such as a {json:api} `422`, the cache records those
errors on the first record in `records`:

:::tabs

== LegacyMode

```ts
try {
  await store.request(request);
} catch {
  user.isValid; // false
  user.errors.errorsFor('name'); // [{ attribute: 'name', message: '...' }]
}
```

== PolarisMode

```ts
import { cacheKeyFor } from '@warp-drive/core';

try {
  await store.request(request);
} catch {
  store.cache.getErrors(cacheKeyFor(user)); // the errors array
}
```

:::

The next successful save, or a rollback, clears them.

## Committing Without a Request

[`commit`](/api/@warp-drive/core/reactive/functions/commit), from `@warp-drive/core/reactive`,
makes a record's unsaved edits its remote state with no request at all. It takes a LegacyMode
record, or a PolarisMode record or its editable copy:

```ts
import { commit } from '@warp-drive/core/reactive';

await commit(user);
```

Use it with care. Nothing checks that the server agrees, so the cache can drift from what the
server has. Usually it's better for the save's response, or a handler, to return the saved
values. If you know what the server holds because it told you some other way, such as a
WebSocket message, [patch the cache](./operations.md) with that.

## After a Save

The cache updates a saved record everywhere it appears, but it can't tell which cached lists the
save changed:

- **An update** shows up in every list that holds the record. If it should move the record from
  one list to another, such as from active todos to completed ones, refetch or patch those lists.
  Chapter 6 of the TodoMVC tutorial, [Toggle](../../tutorials/todomvc/toggle.md), shows both.
- **A create** reaches lists through invalidation, using `cacheOptions.types`, or by
  [patching](./operations.md#request-results) them.
- **A delete** removes the record from every cached list and relationship.

## What's Next

- [Patching The Cache](./operations.md) updates remote state directly, such as lists after a
  save.
- [Builders](../requests/builders.md) and [Handlers](../requests/handlers.md) cover the rest of
  what builders and handlers do.
