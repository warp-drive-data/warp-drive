---
releases: ["5.10"]
---
`createRecord`, `updateRecord`, and `deleteRecord` requests now work for a store that sends its
requests through the `DataWorker` of `@warp-drive/experiments`. Before this fix, each save through
`WorkerFetch` failed inside the worker and the request rejected. The tab that saves commits the
response as a store with no worker does. The worker updates its own cache only from the resource
that the API returns, so return the saved resource from your API if other tabs on the same worker
must get the new state. See [DataWorker](/api/@warp-drive/experiments/data-worker/).
