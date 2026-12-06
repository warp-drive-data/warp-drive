---
releases: ["5.10"]
---
The `warp-drive/no-legacy-imports` rule of `eslint-plugin-warp-drive` now knows what each release
exported. It takes two options: `from`, the release the imports were written for, and `to`, the
release to move them to. `to` defaults to the installed `@warp-drive/core`.

```js
'warp-drive/no-legacy-imports': ['error', { from: '4.12', to: '5.9' }],
```

- The fix rewrites each import to the module that holds the same export in `to`. The data covers
  4.12, 5.0 and each release from 5.4 to 5.9.
- An import that the rule cannot rewrite gets a message that names the next step: the pull
  request that removed the export and the reason, the last release that exports it, or the code
  to write in place of `ember-data/store` and the `DS` namespace.
- For a TypeScript app on 4.12 or 5.0, the fix also moves the type names that the
  DefinitelyTyped packages give, such as `AsyncHasMany`, `SyncHasMany` and `Snapshot`.
- After an in-place upgrade that removes `ember-data`, the rule reports each import that only
  `ember-data` or an `@ember-data/*` package can satisfy.
- An app that uses `recommended` can see different reports, because the rule decides from the
  exports of each release and no longer from one hand-written map.

See [no-legacy-imports](https://github.com/warp-drive-data/warp-drive/blob/main/packages/eslint-plugin-warp-drive/src/rules/no-legacy-imports.md).
