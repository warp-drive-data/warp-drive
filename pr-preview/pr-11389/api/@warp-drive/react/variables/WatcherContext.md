---
url: https://canary.warp-drive.io/pr-preview/pr-11389/api/@warp-drive/react/variables/WatcherContext.md
description: >-
  React context holding the signal watcher that the nearest `ReactiveContext`
  uses to track which WarpDrive signals its children read.
---

# &#x20;WatcherContext

```ts
const WatcherContext: Context<
  | {
  watcher: Watcher;
}
| null>;
```

Defined in: [-private/reactive-context.tsx:154](https://github.com/warp-drive-data/warp-drive/blob/855be51588be1fcee469a5564b07f413fb3fd9c8/warp-drive-packages/react/src/-private/reactive-context.tsx#L154)
