---
title: Mutating State
description: Edit records, create new ones, and mark records deleted in the cache's local state, then check or discard those changes before saving them, in LegacyMode or PolarisMode.
---

# Mutating State

When a user edits a record, the change goes into the cache's **local state**: what the
server has, with the user's unsaved edits laid on top. Nothing is sent to the server, and the
cache's record of what the server has, its **remote state**, stays as it was. The edit stays
local until a save commits it, which [Saving Changes](./saving.md) covers. The
[Overview](./index.md#local-and-remote-state) explains the two layers.

```ts
user.name = 'Chris'; // local state: unsaved, and undone by a rollback
```

To change remote state instead, because you already know what the server holds, see
[Patching The Cache](./operations.md).

## Getting an Editable Record

How you edit a record depends on its schema's mode. See
[Resource Schemas](../schemas/resources/index.md) for the modes themselves.

:::tabs

== LegacyMode

Records are editable. Set a field, and every part of your app that shows the record shows
the new value right away, since they all read the same record.

```ts
user.name = 'Chris';
```

== PolarisMode

Records are read-only. To edit one, call [`checkout`](/api/@warp-drive/core/reactive/functions/checkout)
to get an editable copy, and edit the copy.

```ts
import { checkout } from '@warp-drive/core/reactive';
import type { EditableUser } from '#/data/user';

const editable = await checkout<EditableUser>(user);
editable.name = 'Chris';
```

The copy shows local state. The original record, and everything else that reads it, keeps
showing remote state, so an unsaved edit appears only where you show the copy. Setting a field
on the original throws in development builds.

Each record has one editable copy: calling `checkout` again resolves to the same one. The
edits live in the cache, not on the copy, so they survive the component that made them. If a
user leaves a form without saving and comes back, checking the record out again shows their
edits. Chapter 5 of the TodoMVC tutorial, [Edit Title](../../tutorials/todomvc/edit-title.md),
uses `checkout` in a component.

`checkout` throws if the record is already an editable copy, or if it's an object embedded in
another record rather than a resource of its own.

:::

PolarisMode is in preview, and some of the tools below aren't on its records yet. Where they
differ, each section shows both.

## Editing Fields

Assign to a field to change it. Fields of kind `object`, `array`, `schema-object` and
`schema-array` can also be edited in place:

```ts
user.name = 'Chris';
user.address.city = 'Portland';
user.tags.push('admin');
```

Fields you can't edit:

- `derived` fields, which are computed from other fields.
- Relationships, in PolarisMode. Its `resource` and `collection` fields can't be set yet. See
  [PolarisMode](../schemas/resources/polaris-mode.md).

In LegacyMode, relationships are editable. Assigning a `belongsTo`, or changing a `hasMany`'s
members, changes the relationship's local state the same way, and updates the other side of the
relationship if it has an inverse. See [Relational Data](../relational-data/index.md). A save
commits relationship edits differently from field edits, as
[What Commits an Edit](./saving.md#what-commits-an-edit) explains.

## Checking for Changes

:::tabs

== LegacyMode

```ts
user.hasDirtyAttributes; // true when any field has an unsaved edit
user.changedAttributes(); // { name: ['Wes', 'Chris'] }
```

== PolarisMode

Records don't have these properties yet. Ask the cache, using the record's cache key, which
`cacheKeyFor` returns. It is the same function as
[`recordIdentifierFor`](/api/@warp-drive/core/functions/recordIdentifierFor), exported under
both names, and an editable copy has the same key as its original:

```ts
import { cacheKeyFor } from '@warp-drive/core';

const key = cacheKeyFor(editable);
store.cache.hasChangedAttrs(key); // true when any field has an unsaved edit
store.cache.changedAttrs(key); // { name: ['Wes', 'Chris'] }
```

These are plain cache calls, not reactive properties. A template that reads them won't update
when an edit is made, so call them when you need the answer, such as when a form is submitted.

:::

Each entry in the changed attributes is a pair: the field's remote value, then its local value.

For relationships, [`cache.hasChangedRelationships`](/api/@warp-drive/core/types/cache/types/Cache#haschangedrelationships)
and [`cache.changedRelationships`](/api/@warp-drive/core/types/cache/types/Cache#changedrelationships)
do the same in either mode.

## Discarding Changes

Rolling back throws away a record's unsaved edits, so it shows remote state again.

:::tabs

== LegacyMode

```ts
user.rollbackAttributes();
```

== PolarisMode

```ts
store.cache.rollbackAttrs(cacheKeyFor(editable));
```

The editable copy updates to show the restored values.

:::

A rollback also:

- undoes a [local delete](#deleting-records).
- clears errors from a [failed save](./saving.md#when-a-save-fails).
- deletes a record that was created in the browser and never saved, since it has no remote
  state to go back to.

These roll back fields only. To roll back relationships too, call
[`cache.rollbackRelationships`](/api/@warp-drive/core/types/cache/types/Cache#rollbackrelationships)
with the record's cache key.

Don't roll back a record while it's being saved. A rollback clears the edits the save is
carrying, as well as any made since.

## Creating Records

[`store.createRecord`](/api/@warp-drive/core/classes/Store#createrecord) adds a new record to
the cache. Its fields start as local state, since the server doesn't have the record yet:

```ts
const user = store.createRecord<User>('user', { name: 'Chris' });
```

A record created this way is **new**. It has no `id` unless you pass one, and the cache
identifies it by its cache key until the server assigns one. It stays new, and
[rolling it back](#discarding-changes) deletes it, until a save succeeds. In PolarisMode,
check it out to edit it further.

You don't always need a local record to create one on the server. A create request whose body
comes straight from a form works without one. [Saving Changes](./saving.md#creating-records)
covers both.

## Deleting Records

[`store.deleteRecord`](/api/@warp-drive/core/classes/Store#deleterecord) marks a record
deleted in local state:

```ts
store.deleteRecord(user);
```

The record is still cached and still on the server, so a
[rollback](#discarding-changes) undoes the delete. A delete request sends it, as
[Saving Changes](./saving.md#deleting-records) shows, and on success the cache removes the record
everywhere. A new record that was never saved is removed
right away, since there's nothing on the server to delete.

Marking a record deleted first is optional. A delete request removes the record once it
succeeds, whether or not you marked it. Mark it first when the UI should treat it as deleted
before the server agrees, or when you'll send the delete together with other changes, as
[Transactions](./saving.md#transactions) shows.

## What's Next

- [Saving Changes](./saving.md) sends local changes to the server and commits them to remote
  state.
- [Patching The Cache](./operations.md) changes remote state directly, without a request.
