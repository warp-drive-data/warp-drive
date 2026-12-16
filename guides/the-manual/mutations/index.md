---
title: Overview
description: Learn how the cache keeps local (unsaved) and remote (server) state apart, and whether to edit a record, save it, or patch the cache to make a change.
---

# Mutations

This part of the manual is a "how to" that helps connect the dots between various
primitives and APIs to achieve common application needs. In ***Warp*Drive** there's
often a lot of ways you could do something well, the intent here is to surface a
few common patterns you might not otherwise realize.

## Local and Remote State

The cache holds two layers of state for each resource:

- **Remote state** is what the server has, as far as the cache knows. Responses, and
  operations you apply with [Patching The Cache](./operations.md), change it.
- **Local state** is remote state with any unsaved edits laid on top. Editing a record
  changes it. Those edits are the record's **changes**, and a field with one is **dirty**.

Changes stay local until they are **committed**: a save succeeds, and the cache folds them
into remote state. Until then they aren't on the server, and the cache doesn't treat them as
if they were. Which parts of your app show them depends on the record's mode, as
[Mutating State](./mutations.md) explains.

The two layers meet in one more place. When remote state changes a field to the same value as
an unsaved edit, the cache treats the edit as already saved and drops it, since the server now
holds it.

The cache's own API draws the same line.
[`cache.setAttr`](/api/@warp-drive/core/types/cache/types/Cache#setattr) and
[`cache.mutate`](/api/@warp-drive/core/types/cache/types/Cache#mutate) change local state.
[`cache.patch`](/api/@warp-drive/core/types/cache/types/Cache#patch) changes remote state. App
code rarely calls the first two directly: editing a record calls them for you.

## Mutate, Save, or Patch?

| You want to... | Change | Read |
| --- | --- | --- |
| Let the user change a record, and keep the change unsaved for now | local state | [Mutating State](./mutations.md) |
| Send unsaved changes, or a new or deleted record, to the server | local, then remote state | [Saving Changes](./saving.md) |
| Tell the cache what the server already holds, without a request | remote state | [Patching The Cache](./operations.md) |

The three are often used together. A form edits a record. Submitting it saves the record,
and on success the cache commits the edits. The saved record updates everywhere it appears,
and a deleted one leaves every list. But the cache can't tell when a save should move a record
into or out of a list, so for those lists the app patches them or refetches them.
[After a Save](./saving.md#after-a-save) covers each case.
