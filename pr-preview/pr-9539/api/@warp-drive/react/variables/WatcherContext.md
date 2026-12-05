---
url: https://canary.warp-drive.io/pr-preview/pr-9539/api/@warp-drive/react/variables/WatcherContext.md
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

Defined in: [-private/reactive-context.tsx:154](https://github.com/warp-drive-data/warp-drive/blob/4d7527d553137dfd20c9c1944013f954ecee8054/warp-drive-packages/react/src/-private/reactive-context.tsx#L154)
