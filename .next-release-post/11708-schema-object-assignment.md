---
releases: ["5.10"]
---
Assigning a whole object to a `schema-object` field, or objects to a `schema-array` field, now
applies the `sourceKey` and Transformation of each field, at every depth. Before, the object was
stored in the cache as is, so a field with a `sourceKey` read back as `undefined` right after it
was set. Objects in a `schema-array` must now be keyed by field name: one with a key its schema
doesn't define throws, as it already did for `schema-object`. See
[Object Schemas](/guides/the-manual/schemas/object-schemas.md).
