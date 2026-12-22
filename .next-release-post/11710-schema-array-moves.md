---
releases: ["5.10"]
---
Elements of a `schema-array` can now be moved in place with `splice`, `shift`, `unshift`, `sort`
and `reverse`, or by swapping them by index. Before, this corrupted the array: elements read back
as `undefined` or as another element, `sort` overflowed the stack, and saving could send empty
objects. This includes fragment arrays migrated from ModelFragments. See
[Complex Fields](/guides/the-manual/schemas/complex-fields.md).
