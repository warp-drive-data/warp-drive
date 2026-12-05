---
url: https://canary.warp-drive.io/pr-preview/pr-9539/api/@warp-drive/core/types/schema/fields/functions/isSingleKind.md
---

# &#x20;isSingleKind()

```ts
function isSingleKind(kind: string): kind is "resource" | "belongsTo";
```

Defined in: [warp-drive-packages/core/src/types/schema/fields.ts:2724](https://github.com/warp-drive-data/warp-drive/blob/4d7527d553137dfd20c9c1944013f954ecee8054/warp-drive-packages/core/src/types/schema/fields.ts#L2724)

Whether a field kind is a to-one relationship: the legacy `belongsTo` or the
`resource` kind.

## Parameters

### kind

`string`

## Returns

kind is "resource" | "belongsTo"
