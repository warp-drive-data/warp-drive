---
url: https://canary.warp-drive.io/pr-preview/pr-9539/api/@warp-drive/core/types/schema/concepts/types/HashFn.md
description: >-
  A registered function that computes a stable string identity from an object's
  cache data, used for `@hash` fields and polymorphic schema-object types.
---

# &#x20;HashFn\<T *extends* `object` = `object`>

```ts
type HashFn<T extends object = object> = {
  "___(unique) Symbol($type)": string;
} & ((data: T, options: ObjectValue | null, prop: string | null) => string);
```

Defined in: [warp-drive-packages/core/src/types/schema/concepts.ts:89](https://github.com/warp-drive-data/warp-drive/blob/59af5c4b3b0c5f997c309f7c1f018abab327899e/warp-drive-packages/core/src/types/schema/concepts.ts#L89)

A HashFn computes a stable string identity for an object from its
cache data, without access to a record instance.

HashFns back HashField, and are used to compute the `@hash`
identity of a schema-object, or to determine the resource type of a
polymorphic schema-object or schema-array member.

HashFns must be registered with the SchemaService via
`schema.registerHashFn(hashFn)` before use, keyed by the name
assigned to their [Type](../../../symbols/variables/Type.md) property.

## Type Parameters

### T

`T` *extends* `object` = `object`

## Type Declaration

### \_\_\_(unique) Symbol($type)

```ts
"___(unique) Symbol($type)": string;
```

The unique name this hash function is registered under.
