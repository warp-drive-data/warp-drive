---
releases: ["5.10"]
---
A new cookbook recipe moves a test suite from ember-cli-mirage or miragejs to Holodeck, one module
at a time. It adds Holodeck next to Mirage on the origin of the test page, converts a first test,
and maps the Mirage patterns you meet next onto Holodeck mocks: factories, query strings, request
bodies, error responses, request assertions, repeated endpoints, and `fetch` calls outside the
store. It covers legacy adapters and request builders, lists the Mirage features with no
counterpart, and ends with a list of frequent issues by symptom. See
[Migrating from Mirage to Holodeck](/guides/the-manual/cookbook/migrate-from-mirage-to-holodeck.md).
