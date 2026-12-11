---
url: https://canary.warp-drive.io/pr-preview/pr-11286/api/@warp-drive/core/reactive/types/PromiseState.md
description: >-
  The reactive pending, fulfilled, or rejected state of a promise, as returned
  by `getPromiseState`.
---

# &#x20;PromiseState\<T = `unknown`, E = `unknown`>

```ts
type PromiseState<T = unknown, E = unknown> = 
  | PendingPromise
  | ResolvedPromise<T>
| RejectedPromise<E>;
```

Defined in: [warp-drive-packages/core/src/signals/promise-state.ts:240](https://github.com/warp-drive-data/warp-drive/blob/820ea57022e82879bd98275b096537140681f41b/warp-drive-packages/core/src/signals/promise-state.ts#L240)

The state of a promise. This is the type that is returned
from `getPromiseState`.

See also:

* [PendingPromise](PendingPromise.md)
* [ResolvedPromise](ResolvedPromise.md)
* [RejectedPromise](RejectedPromise.md)

## Type Parameters

### T

`T` = `unknown`

### E

`E` = `unknown`
