# HoloPrograms RFC: each rule and its test

This file maps each rule of the HoloPrograms RFC to the test that proves it. The rules come from "Detailed design", from "Where a program runs" to "Reserved names for RFC B", and from the "Phase 0" list of "Phased delivery".

The tests are in two files in `tests/json-api/tests/integration/holodeck/`:

- `program-test.ts`, module `Integration | holodeck | programs`.
- `program-rules-test.ts`, module `Integration | holodeck | program rules`. A test name with `(rules)` after it is in this file.

A rule is `proved` if an assertion or a `@ts-expect-error` line fails when the rule becomes false. A program does not run in replay mode, so some assertions run only in one mode. Each test passes in both modes.

Run the tests in `tests/json-api`:

- `pnpm build:tests && pnpm test` records. The programs run, and holodeck writes the fixtures to `.mock-cache`.
- `CI=1 pnpm build:tests && CI=1 pnpm test` replays. No program runs, and each request reads its committed fixture.

## Where a program runs

| Rule | Test | Status |
| --- | --- | --- |
| A program runs in the browser test bundle, next to the test. | `replay does not boot the program` | proved |
| The holodeck server gets no per-test state and no new endpoint. | none | not tested. A code fact: `server/node.js` has the record endpoint and the replay path only. |
| `createProgram` and `new Router(...)` run at module evaluation, and they run no `define` callback. | `a router runs its define callback at the first boot of a program with that router, and not again` (rules) | proved |
| The router `define` callback runs at the first boot of a program with that router, in record mode. | `a router runs its define callback at the first boot of a program with that router, and not again` (rules) | proved |
| `store`, `seed`, and `behaviors` run at the boot, one time for each test, in record mode. | `boot calls store, awaits seed, defines the routes, and runs behaviors, one time for concurrent first requests` (rules); `replay does not boot the program` | proved |
| Route handlers run for each program-served request, in record mode. | `replay does not boot the program` | proved |
| An `after` behavior runs for each program-served request, in record mode. | `an after behavior that throws runs one time and fails the request` | proved |
| The `updateProgram` callback runs at the call, in record mode. | `updateProgram changes the program store for one test` | proved |
| The holodeck server writes and reads each fixture, as today. | `a program fixture holds the name of the program and the delay, each only when set, and the default status text` (rules) | proved |
| In record mode, the program answers a request before the request leaves the browser, and holodeck waits for the reply of the record endpoint. | `a program answers a request from its seed`; `a request fails if the program cannot write its fixture` (rules) | proved |
| If the fixture write fails, the request fails. | `a request fails if the program cannot write its fixture` (rules) | proved |
| The request then reads the fixture that the server wrote, so the request takes the same server path in both modes. | `a request delay lets a later mutation land first, and the mock server waits for both delays`; `the browser waits for requestDelay only while the suite records, and the server does not wait for it again` (rules) | proved |

## Programs and their lifecycle

| Rule | Test | Status |
| --- | --- | --- |
| `createProgram` is synchronous and registers no name. | `startProgram rejects each wrong call with a message that names the fix` | proved |
| A test cannot reach the seed or the router through a `Program`. | `a program exposes only its name, and the name of a program with no name is null` (rules) | proved |
| `store` returns a new `Store` with the application's schemas. The program store needs no request handler. | `a program answers a request from its seed` | proved |
| `seed` returns JSON:API resource objects with ids and no lids. | `a seed resource with no id fails when the program boots, before the router defines its routes` (rules); `a program answers a request from its seed` | proved |
| A seed needs no `links`. | `a seed and a write need no links for a linksMode relationship` | proved |
| Add `links` to a relationship only if the application's store reads the response and its schema puts that relationship in `linksMode`. | none | not tested. Advice to the author. The row above proves that a seed with no links works. |
| `name` appears in error messages. | `a request with no route fails with a message that names the fix` | proved |
| `name` appears in fixture metadata. | `a program fixture holds the name of the program and the delay, each only when set, and the default status text` (rules) | proved |
| `name` does not need to be unique. | `two programs can have the same name, and each one answers the requests of its own test` (rules) | proved |
| `name` is not part of a fixture path. | `a program fixture holds the name of the program and the delay, each only when set, and the default status text` (rules) | proved |
| With no name, a message says `program (unnamed)`, and a fixture gets no `program` field. | `a seed with a name that the schema does not have fails the first request, for a program with no name` (rules); `a program fixture holds the name of the program and the delay, each only when set, and the default status text` (rules) | proved |
| `startProgram` keeps the program for the test and boots nothing, in both modes. | `replay does not boot the program` | proved |
| `startProgram` is synchronous, so a missing `await` cannot race the first request. | `startProgram rejects each wrong call with a message that names the fix` | proved |
| `startProgram` throws if the context has no test id. | `startProgram rejects each wrong call with a message that names the fix` | proved |
| `startProgram` throws if the argument is not a program. | `startProgram rejects each wrong call with a message that names the fix` | proved |
| `startProgram` throws if the test already started a program. | `startProgram rejects each wrong call with a message that names the fix` | proved |
| `startProgram` throws if the test already issued a request. | `startProgram rejects each wrong call with a message that names the fix` | proved |
| The first program-served request of a test boots the program, in record mode. | `replay does not boot the program` | proved |
| The first `updateProgram` call of a test boots the program, in record mode. | `a behavior with a wrong route, field, delay, or status fails when the program boots` | proved |
| Concurrent first requests await one boot. | `boot calls store, awaits seed, defines the routes, and runs behaviors, one time for concurrent first requests` (rules) | proved |
| Replay boots nothing, so a seed or a handler behind `import()` costs nothing in replay. | `replay does not boot the program`; `a lazy route handler loads only when a request matches its route, and one time` (rules) | proved |
| Boot calls `store`, awaits `seed`, and writes the seed with the checks of `ctx.push`, in that order. | `boot calls store, awaits seed, defines the routes, and runs behaviors, one time for concurrent first requests` (rules); `a seed resource with no id fails when the program boots, before the router defines its routes` (rules); `a seed with a name that the schema does not have fails the first request, for a program with no name` (rules) | proved |
| Boot then runs the `define` callback of the router, if no earlier boot did. | `a router runs its define callback at the first boot of a program with that router, and not again` (rules) | proved |
| Then boot runs the `behaviors` callback and checks each behavior. | `boot calls store, awaits seed, defines the routes, and runs behaviors, one time for concurrent first requests` (rules); `a program loads its seed before it defines its behaviors`; `a behavior with a wrong route, field, delay, or status fails when the program boots` | proved |
| A boot that fails fails the request that caused it. So a wrong seed shows in the first record run, and never in replay. | `a seed with a name that the schema does not have fails the first request, for a program with no name` (rules) | proved |
| `updateProgram` writes resources to the program store of the current test, as `ctx.push` does. | `updateProgram changes the program store for one test` | proved |
| `updateProgram` takes resource objects, or a document as `store.push` takes it. | `updateProgram changes the program store for one test`; `updateProgram takes a document with data and included, as store.push takes it` (rules) | proved |
| The callback of `updateProgram` runs only in record mode. In replay the call does nothing. | `updateProgram changes the program store for one test`; `updateProgram rejects each wrong call with a message that names the fix` | proved |
| The callback of `updateProgram` is synchronous. | none | not tested. A type fact: the type of the callback returns no promise. |
| In both modes `updateProgram` rejects if the test started no program. | `updateProgram rejects each wrong call with a message that names the fix` | proved |
| `updateProgram` has no request number. | `updateProgram takes no request number` (rules) | proved |
| `updateProgram` takes its place in the queue of the test, after each request that the test issued before it. | `updateProgram runs after each request that the test issued before it` (rules) | proved |
| The one exception is a request that still waits for its `requestDelay`. | `updateProgram runs before a request that still waits for its requestDelay, and an after behavior runs for a request with an error` (rules) | proved |
| `setTestId(this, null)` ends the test, and the program store goes away. | `setTestId with null ends the test, and the program store goes away` (rules) | proved |
| `setTestId(this, null)` runs the unused-mock check of holodeck. | `a mock that no request reaches fails the test, with a program started` | proved |

## Router and route handlers

| Rule | Test | Status |
| --- | --- | --- |
| A router method takes a route handler, or a function that returns one. | `the first route that matches answers, and a route defined two times fails`; `a program answers a request from its seed` | proved |
| A function with `import()` loads the handler module only when a request matches the route. | `a lazy route handler loads only when a request matches its route, and one time` (rules) | proved |
| The type argument of `RouteHandler` is the route pattern, and it types `ctx.params`. | `a wrong call in a route handler fails while recording, with a message that names the fix` | proved |
| An inline handler gets its params from the pattern with no annotation. | `a wrong call in a route handler fails while recording, with a message that names the fix` | proved |
| Without the type argument, `ctx.params` is a record of strings. | `a wrong call in a route handler fails while recording, with a message that names the fix` | proved |
| A route pattern is a `URLPattern` pathname pattern. Holodeck matches it against the whole pathname. | `a route pattern is a URLPattern pathname pattern that matches the whole pathname` (rules); `a param keeps the text of a percent escape that is not valid, and a pattern can end a name with a dot or a dash` | proved |
| `:id` matches one path segment, so `/api/user/:id` does not match `/api/user/1/pets`. | `a request with no route fails with a message that names the fix` | proved |
| A route pattern with no leading slash gets one. | `the first route that matches answers, and a route defined two times fails` | proved |
| A behavior pattern with no leading slash gets one. | `a behavior pattern with no leading slash gets one` (rules) | proved |
| The origin and the query take no part in the match. | `a query with a comma and brackets records and replays` | proved |
| A param is the decoded text of its segment. A percent escape that is not valid stays as it is. | `a param keeps the text of a percent escape that is not valid, and a pattern can end a name with a dot or a dash` | proved |
| The first route that the router defines for a method and that matches the URL answers the request. | `the first route that matches answers, and a route defined two times fails` | proved |
| A router that defines one method and pattern two times fails when the program boots. | `the first route that matches answers, and a route defined two times fails` | proved |
| A handler returns one explicit shape, and not a `Response` or a bare document. | `a wrong call in a route handler fails while recording, with a message that names the fix`; `a handler that returns a Response, or a body that is not JSON, fails while recording` (rules) | proved |
| A body is JSON only. | `a handler that returns a Response, or a body that is not JSON, fails while recording` (rules) | proved |
| A handler with no `request` function is a compile error. In record mode it fails the first request that matches its route. | `a route handler with no request function fails while recording` | proved |
| The second argument of `request` is a new `Request` with the method, the headers, and the body text. | `a handler gets a new Request, a body resource needs a type, and findRelated leaves out a member that the store does not hold` (rules) | proved |

## The program context

| Rule | Test | Status |
| --- | --- | --- |
| Each data member of `ProgramContext` is `readonly`. | `each data member of the program context is readonly` (rules) | proved |
| `params` holds the named groups of the pattern. | `a program answers a request from its seed` | proved |
| A param name that the pattern does not have throws. | `a wrong call in a route handler fails while recording, with a message that names the fix` | proved |
| `query` holds the search params, without the test params. | `a handler reads the query without the test params, and a request body that is not a string fails` | proved |
| `body` is `JSON.parse` of the request text. | `a QUERY request with a body records and replays`; `ctx.body is the parsed request text or null, and ctx.bodyResource throws if data is an array` (rules) | proved |
| `body` is `null` for no body and for text that is not JSON. | `ctx.body is the parsed request text or null, and ctx.bodyResource throws if data is an array` (rules) | proved |
| `bodyResource()` gives the one resource object in `data` of the request body. | `mintId gives each created resource the next id, and does not use an id again` | proved |
| `bodyResource()` throws if `data` is absent, is an array, or has no `type`. | `a wrong call in a route handler fails while recording, with a message that names the fix`; `ctx.body is the parsed request text or null, and ctx.bodyResource throws if data is an array` (rules); `a handler gets a new Request, a body resource needs a type, and findRelated leaves out a member that the store does not hold` (rules) | proved |
| `find(type, id)` gives one resource in seed shape, with its `links` and `meta`, or `null`. | `a program answers a request from its seed`; `a handler result with a null body records a 204, and a removal clears each reference`; `a read gives the links and the meta of a resource, and a write keeps them` | proved |
| `findAll(type)` gives each resource of a type. | `ctx.findAll gives each resource of a type, and ctx.findRelated gives an empty array for an empty relationship` (rules) | proved |
| `findRelated` gives the resources of one relationship, in order. A to-one relationship gives an array with one resource. | `findRelated gives the resources of a relationship, in order` | proved |
| An empty relationship or an absent resource gives an empty array. | `findRelated gives the resources of a relationship, in order`; `ctx.findAll gives each resource of a type, and ctx.findRelated gives an empty array for an empty relationship` (rules) | proved |
| `findRelated` leaves out a member that the store does not hold. | `a handler gets a new Request, a body resource needs a type, and findRelated leaves out a member that the store does not hold` (rules) | proved |
| `push` creates a resource, or merges into a stored one. | `mintId gives each created resource the next id, and does not use an id again`; `updateProgram changes the program store for one test`; `a read gives the links and the meta of a resource, and a write keeps them` | proved |
| An attribute that the write does not name, or names with the value `undefined`, keeps its value. | `updateProgram changes the program store for one test`; `a read gives the links and the meta of a resource, and a write keeps them` | proved |
| A relationship that the write names gets the new `data` and keeps its `links`. | `a mutation changes what a later request returns` | proved |
| A write that names the `links` of a relationship replaces them. | `a write that names the links of a relationship replaces them` (rules) | proved |
| A write changes only the relationships that it names, so two writes in one call do not undo each other. | `one write to two resources keeps a relationship write and an attribute write` | proved |
| An attribute or a relationship that the schema does not have throws a message that lists the valid names. | `a write with a name that the schema does not have fails while recording` | proved |
| A write to one side of a relationship changes the other side. The new member is last in the list. | `updateProgram changes the program store for one test`; `findRelated gives the resources of a relationship, in order` | proved |
| `remove` deletes a resource and removes it from each relationship. | `a handler result with a null body records a 204, and a removal clears each reference` | proved |
| `remove` of an absent id is not an error. | `ctx.remove of a missing id is not an error, and ctx.mintId gives 1 if no id of the type is numeric` (rules) | proved |
| `mintId` returns one more than the highest numeric id of the type, as a string. A numeric id has digits only, and it can have any length. | `mintId gives each created resource the next id, and does not use an id again`; `mintId gives a new id after an id with more digits than a number holds` | proved |
| `mintId` returns `1` if no id of the type is numeric. | `ctx.remove of a missing id is not an error, and ctx.mintId gives 1 if no id of the type is numeric` (rules) | proved |
| Holodeck keeps the last id that `mintId` gave, so a remove does not make it give an id again. | `mintId gives each created resource the next id, and does not use an id again` | proved |
| `route` is the pattern that matched. | `ctx.route is the pattern that matched, and ctx.routeRequestNumber counts the program-served requests on the route from 0` (rules) | proved |
| `routeRequestNumber` counts the program-served requests on the route, from 0, for one test. | `ctx.route is the pattern that matched, and ctx.routeRequestNumber counts the program-served requests on the route from 0` (rules); `each test that starts a program gets its behaviors from the start of the test, and another program on the same router gets none` (rules) | proved |
| `store` is the program store. | `ctx.store is the program store, and a write through it does not get the merge of ctx.push` (rules) | proved |
| A write through `ctx.store` does not get the merge of `push`. | `ctx.store is the program store, and a write through it does not get the merge of ctx.push` (rules) | proved |
| A wrong type name throws a message that lists the valid names. | `a wrong call in a route handler fails while recording, with a message that names the fix` | proved |
| A wrong relationship name in `findRelated` throws a message that lists the valid names. | `findRelated gives the resources of a relationship, in order` | proved |
| A resource with no `type` or no `id` throws a message that shows the shape. | `a resource with no type or no id throws a message that shows the shape` (rules) | proved |

## What a program records

| Rule | Test | Status |
| --- | --- | --- |
| The fixture holds the method and the URL key of "Override precedence". | `a query with a comma and brackets records and replays`; `a program fixture holds the name of the program and the delay, each only when set, and the default status text` (rules) | proved |
| A query needs no encoded URL from the author. | `a query with a comma and brackets records and replays` | proved |
| The body key is the exact request text, or `null`. | `a QUERY request with a body records and replays`; `a program fixture holds the name of the program and the delay, each only when set, and the default status text` (rules) | proved |
| A request body that is not a string fails in record mode. | `a handler reads the query without the test params, and a request body that is not a string fails` | proved |
| The status comes from the table, unless the result sets `status`. | `a program records the default status of each method, for a result with a body and for a null body` (rules); `a handler result with a null body records a 204, and a removal clears each reference` | proved |
| A status that is not an integer from 200 to 599 throws. | `a behavior entry that is not an object, and a status out of range, each fail with a message` | proved |
| The default status text comes from the status. | `a program fixture holds the name of the program and the delay, each only when set, and the default status text` (rules) | proved |
| The fixture holds the headers of the result. | `a content-type header in lower case stays the one content type of the response` | proved |
| The server adds `Content-Type: application/vnd.api+json` if the result has no content type. | `a handler reads the query without the test params, and a request body that is not a string fails`; `a program fixture holds the name of the program and the delay, each only when set, and the default status text` (rules); `a content-type header in lower case stays the one content type of the response` | proved |
| For a `null` body, the fixture holds `null`. | `a program records the default status of each method, for a result with a body and for a null body` (rules) | proved |
| The server sends no body for a status 204, 205, or 304. | `the server sends no body for a status 204, 205, or 304` (rules) | proved |
| `GET`, `HEAD`, and `QUERY` record 200, for a body and for `null`. | `a program records the default status of each method, for a result with a body and for a null body` (rules) | proved |
| `POST` records 201 for a body and 204 for `null`. | `a program records the default status of each method, for a result with a body and for a null body` (rules) | proved |
| `PUT`, `PATCH`, and `DELETE` record 200 for a body and 204 for `null`. | `a program records the default status of each method, for a result with a body and for a null body` (rules) | proved |

## Isolation and concurrency

| Rule | Test | Status |
| --- | --- | --- |
| Each test that boots a program gets its own program store. | `each test context has its own program store` | proved |
| In one test, requests reach the program in the order that the test issued them. | `requests reach the program in the order the test issued them, and each one fixes its route number and behavior then` (rules); `an after behavior changes the program state when the response reaches the application` | proved |
| The first request waits for the boot. | `boot calls store, awaits seed, defines the routes, and runs behaviors, one time for concurrent first requests` (rules) | proved |
| For each request in that order, holodeck fixes the route, the `routeRequestNumber`, and the behavior. | `requests reach the program in the order the test issued them, and each one fixes its route number and behavior then` (rules) | proved |
| The handlers run one at a time in a queue, in the same order. | `handlers run one at a time, and an async handler holds the queue until it settles` (rules) | proved |
| The delay of a request with a `requestDelay` starts when holodeck fixes its route, and the request joins the queue when the delay ends. | `a request delay lets a later mutation land first, and the mock server waits for both delays`; `updateProgram runs before a request that still waits for its requestDelay, and an after behavior runs for a request with an error` (rules) | proved in part. No test measures the moment that the delay starts. |
| An async handler holds the queue until it settles. | `handlers run one at a time, and an async handler holds the queue until it settles` (rules) | proved |
| An `after` behavior joins the queue when the response arrives. | `an after behavior changes the program state when the response reaches the application` | proved |
| The fixed order keeps the store writes, and so the fixtures, the same in each record run. | none | not tested. A test runs in one record run, so it cannot compare two record runs. |

## Override precedence

| Rule | Test | Status |
| --- | --- | --- |
| A mock answers the next request with its method and URL that no earlier mock owns. The program answers each other request. | `a mock declared before a request owns that request, and the program owns the next` | proved |
| A mock helper adds one to the mock count when the test calls it. | `a mock that no request reaches fails the test, with a program started` | proved |
| Rule 1: both counts use one URL key, the pathname and the query as `URLSearchParams` writes it. | `a mock and a request on a URL with a query use one URL key` (rules) | proved |
| Rule 2: an override owns request *n* when the mock count is *n* + 1 or more. | `a mock declared before a request owns that request, and the program owns the next` | proved |
| For an overridden request, the handler does not run and the program store does not change. | `a mock declared before a request owns that request, and the program owns the next` | proved |
| An overridden request does not count for an array behavior. | `a request that an override owns does not use an array entry of a behavior` | proved |
| Rule 3: the program owns request *n* and sets the mock count to *n* + 1. A later mock lands on the next request. | `a mock declared after a program-served request lands on the next request` | proved |
| Rule 4: rules 2 and 3 run synchronously when holodeck gives the request its number. | `a mock declared while a program-served request is in flight lands after it` | proved |
| Rule 4: rules 2 and 3 run before a delay or the queue. | `a mock declared while a program-served request waits for its requestDelay lands on the next request` (rules) | proved |
| Rule 4: replay applies the same rules, so the two modes agree. | `a mock declared before a request owns that request, and the program owns the next`; `a mock declared after a program-served request lands on the next request`; `a mock declared while a program-served request is in flight lands after it` | proved |
| An override that no request reaches fails the test. | `a mock that no request reaches fails the test, with a program started` | proved |
| A program-served request does not cause a false unused-mock report. | `program-served requests do not trip the unused-mock check` | proved |

## Behaviors

| Rule | Test | Status |
| --- | --- | --- |
| A behavior belongs to a program, and it names the exact method and pattern of a route. | `a behavior with a wrong route, field, delay, or status fails when the program boots`; `each test that starts a program gets its behaviors from the start of the test, and another program on the same router gets none` (rules) | proved |
| Each test that starts the program gets its behaviors. | `each test that starts a program gets its behaviors from the start of the test, and another program on the same router gets none` (rules) | proved |
| Another program with the same router, store, and seed does not get the behaviors. | `each test that starts a program gets its behaviors from the start of the test, and another program on the same router gets none` (rules) | proved |
| An object applies to each program-served request on the route. | `an object behavior applies to each program-served request on the route` (rules) | proved |
| An array applies one entry to each program-served request in turn, counted from the start of each test. | `an error behavior answers in place of the route handler, one array entry for each request`; `each test that starts a program gets its behaviors from the start of the test, and another program on the same router gets none` (rules) | proved |
| An empty entry changes nothing, and a request after the last entry has no behavior. | `an error behavior answers in place of the route handler, one array entry for each request` | proved |
| `requestDelay` waits before the handler runs. A write that lands in the wait is visible to the handler. | `a request delay lets a later mutation land first, and the mock server waits for both delays` | proved |
| `responseDelay` adds to the time before the response. | `a request delay lets a later mutation land first, and the mock server waits for both delays` | proved |
| The fixture stores `delay`, the sum of both delays in milliseconds. | `a program fixture holds the name of the program and the delay, each only when set, and the default status text` (rules); `a request delay lets a later mutation land first, and the mock server waits for both delays` | proved |
| In replay the server waits for the `delay` before it sends the fixture, and the browser waits for nothing. | `a request delay lets a later mutation land first, and the mock server waits for both delays`; `the browser waits for requestDelay only while the suite records, and the server does not wait for it again` (rules) | proved |
| In record mode the browser waits for `requestDelay` and reports it in `__xTestWaited`, and the server waits for the rest. A request takes the same time in both modes, and requests end in the same order. | `the browser waits for requestDelay only while the suite records, and the server does not wait for it again` (rules); `requests with delays end in the same order in record mode and in replay mode` | proved |
| A delayed response does not hold another request of the test. | `a delayed response does not hold a request for the same URL` | proved |
| `error` sends that response, and the handler does not run. | `an error behavior answers in place of the route handler, one array entry for each request` | proved |
| The status of an `error` is 400 or higher. | `a behavior with a wrong route, field, delay, or status fails when the program boots` | proved |
| The `body` of an `error` is `null` if absent. | `an error behavior with no body sends null, with its headers and its delays` (rules) | proved |
| A request with an `error` counts for an array behavior. | `an error behavior answers in place of the route handler, one array entry for each request` | proved |
| The delays of a request with an `error` apply. | `an error behavior with no body sends null, with its headers and its delays` (rules) | proved |
| `after` runs one time when the response reaches `MockServerHandler`, in the queue of the test. | `an after behavior changes the program state when the response reaches the application`; `an after behavior that throws runs one time and fails the request` | proved |
| `after` runs also for a request with an `error`. | `updateProgram runs before a request that still waits for its requestDelay, and an after behavior runs for a request with an error` (rules) | proved |
| The request settles when `after` ends, so an `after` that throws fails the request. | `an after behavior that throws runs one time and fails the request` | proved |
| Replay does not run `after`. | `an after behavior that throws runs one time and fails the request` | proved |
| Boot throws for a behavior on a route that the router does not define. The message lists the routes. | `a behavior with a wrong route, field, delay, or status fails when the program boots` | proved |
| Boot throws for a field that does not exist. The message lists the fields. | `a behavior with a wrong route, field, delay, or status fails when the program boots` | proved |
| Boot throws for a delay that is not a number of 0 or more. | `a behavior with a wrong route, field, delay, or status fails when the program boots`; `boot fails for a delay that is not a number` (rules) | proved |
| Boot throws for an error status below 400. | `a behavior with a wrong route, field, delay, or status fails when the program boots` | proved |
| Boot throws for an array entry that is not an object. | `a behavior entry that is not an object, and a status out of range, each fail with a message` | proved |
| Boot throws for a second behavior for one route. | `a program that sets two behaviors for one route fails while recording` | proved |

## `serializeCache`

| Rule | Test | Status |
| --- | --- | --- |
| `serializeCache(store)` turns the content of a store into a seed, so a seed can come from `store.createRecord` calls. | `serializeCache turns created records into a seed, with the same ids each time` | proved |
| It gives an id to each resource that has none. | `serializeCache turns created records into a seed, with the same ids each time`; `serializeCache keeps a created record that has no field` | proved |
| It names each relationship member by its id. | `serializeCache turns created records into a seed, with the same ids each time` | proved |
| It removes each lid. | `serializeCache leaves out a deleted record and writes no lid` (rules) | proved |
| A deleted record is not in the seed, and no relationship names it. | `serializeCache leaves out a deleted record and writes no lid` (rules); `serializeCache leaves out a reference to a deleted record` | proved |
| The default `mintId` returns `` `${type}-${ordinal}` ``. | `serializeCache turns created records into a seed, with the same ids each time` | proved |
| The ordinal counts the resources of the type that have no id, from 1, in the order that the store lists them. | `serializeCache does not give an id that the store already has` | proved |
| A seed function gives the same ids each time. | `serializeCache turns created records into a seed, with the same ids each time` | proved |
| The default skips an id that a resource of the type already has, and counts on from it. | `serializeCache does not give an id that the store already has` | proved |
| An application passes its own `mintId`. | `serializeCache gives each resource with no id the id that the mintId option returns` (rules) | proved |
| A `mintId` that returns a used id fails. | `serializeCache does not give an id that the store already has` | proved |
| The proof of concept reads a private member of the store to list the records. | none | not tested. A code fact: `resourceKeysOf` in `packages/holodeck/src/program.ts`. |

## The fixture contract

| Rule | Test | Status |
| --- | --- | --- |
| The layout `.mock-cache/<testId>/<METHOD>::<url>::<n>/`, the file names, and the compressed body file do not change. | `a program fixture holds the name of the program and the delay, each only when set, and the default status text` (rules) | proved |
| `meta.json` gets `program`, the `name` of the program, only when it is set. | `a program fixture holds the name of the program and the delay, each only when set, and the default status text` (rules) | proved |
| Replay does not read `program`. | none | not tested. A code fact: `replayRequest` in `server/node.js` reads no `program`. |
| `git grep '"program":"users and pets"'` finds each fixture of a program. | `a program fixture holds the name of the program and the delay, each only when set, and the default status text` (rules) | proved |
| `meta.json` gets `delay` only when it is more than 0. The server waits that long before it sends the fixture. | `a program fixture holds the name of the program and the delay, each only when set, and the default status text` (rules); `a request delay lets a later mutation land first, and the mock server waits for both delays` | proved |
| A suite without a program keeps its fixtures. A record run of the five suites that have no program changes four files, which are stale on `main`. | none | not tested. A measurement, in [`review.md`](./review.md). |
| A change to a seed, a handler, or a behavior does not make a fixture invalid. | none | not tested. A design consequence: replay runs no program code. |
| After such a change, run the whole suite locally, commit the `.mock-cache` diff, and run the suite in replay mode. | none | not tested. Process guidance. |

## Error messages

| Rule | Test | Status |
| --- | --- | --- |
| Each program error starts with `Holodeck:`, says what is wrong, and names the fix. | `each program error starts with Holodeck:, says what is wrong, and names the fix` (rules); `a message names the member that the handler called, and no helper that holodeck does not have`; each error test in `program-test.ts` | proved |
| A failed fixture write keeps the error that holodeck raises today. | `a request fails if the program cannot write its fixture` (rules) | proved |
| A message that names a route, a type, a param, a relationship, or a behavior lists the valid ones. | `a request with no route fails with a message that names the fix`; `a wrong call in a route handler fails while recording, with a message that names the fix`; `findRelated gives the resources of a relationship, in order`; `a behavior with a wrong route, field, delay, or status fails when the program boots`; `a write with a name that the schema does not have fails while recording` | proved |
| The message for a request with no route has the text of the example. | `a request with no route fails with a message that names the fix` | proved |
| The missing-fixture error of a program-served request gets "Run the test locally to record it, then commit .mock-cache." | `a request with no route fails with a message that names the fix` | proved |
| In record mode, a test that started no program gets the hint to call `startProgram`, in a page that called `createProgram`. A test that started one does not get it. | `a request before startProgram fails with a hint, while the suite records`; `a request that misses the fixture of its override gets no hint to start a program` | proved |
| A handler that throws fails its request. The error keeps its stack and gets a prefix with the route, program, and request number. | `a wrong call in a route handler fails while recording, with a message that names the fix` | proved |

## Reserved names for RFC B

Note for the branch `poc/holodeck-relay`: this branch implements RFC B, so the rules of this section do not hold
here. The members and the behaviors have the types that RFC B gives them, and `request` is optional. The tests
have other names: `a safety protocol member of a route handler with a wrong shape fails its request while recording`,
`a program that sets a patch behavior of a wrong shape fails when it boots`, and
`SafetyProtocols is a type only, and the relay route does not answer a GET`. The rules of RFC B have their tests in
`tests/holodeck-relay`. The table shows the state of `poc/holoprograms`.

| Rule | Test | Status |
| --- | --- | --- |
| The members `protocols`, `requestProtocol`, and `responseProtocol` of `RouteHandler` have the type `never`. | `each reserved member of a route handler has the type never, and a handler that declares one fails while recording` (rules) | proved |
| A handler that declares a reserved member throws in record mode. | `each reserved member of a route handler has the type never, and a handler that declares one fails while recording` (rules); `a handler that declares a reserved member fails while recording` | proved |
| The behavior fields `id` and `patch` have the type `never`. | `the behavior fields id and patch have the type never, and a program that sets patch fails when it boots` (rules); `a program that sets a reserved behavior fails when it boots` | proved |
| A program that sets `id` or `patch` throws when it boots. | `a program that sets a reserved behavior fails when it boots`; `the behavior fields id and patch have the type never, and a program that sets patch fails when it boots` (rules) | proved |
| This RFC adds neither `SafetyProtocols.sanitize` nor the server route `/__relay`. | `this version adds no SafetyProtocols export and no relay route` (rules) | proved |
| No program can use a reserved member. | `each reserved member of a route handler has the type never, and a handler that declares one fails while recording` (rules); `the behavior fields id and patch have the type never, and a program that sets patch fails when it boots` (rules) | proved |
| `RouteHandler.request` stays required, so a handler with no `request` function is a compile error. | `a route handler with no request function fails while recording` | proved |
| With `request?` in the proof of concept, each handler compiles. | none | not tested. A statement about another state of the code. |

## Phase 0

| Rule | Test | Status |
| --- | --- | --- |
| The request count and the mock count use one URL key. | `a mock and a request on a URL with a query use one URL key` (rules) | proved |
| The server replays a fixture with status 204, 205, or 304. | `the server sends no body for a status 204, 205, or 304` (rules); `a handler result with a null body records a 204, and a removal clears each reference` | proved |
| The server replays a fixture with a status of 500 or higher with its body. | `an error behavior with status 503 and a body records and replays` | proved |
| On `main`, no committed fixture under `tests/` has a status of 500 or higher. | none | not tested. A statement about `main`. The proof of concept commits one fixture with status 503. |
| The server waits for the `delay` of a fixture. In record mode the browser reports its own wait in `__xTestWaited`, and the server waits for the rest. | `a request delay lets a later mutation land first, and the mock server waits for both delays`; `the browser waits for requestDelay only while the suite records, and the server does not wait for it again` (rules) | proved |
| The server lets the `QUERY` method through its CORS check. | `a QUERY request with a body records and replays` | proved |
| The server adds no second content type to a `content-type` header in lower case. | `a content-type header in lower case stays the one content type of the response` | proved |
| The browser sends each request with `cache: 'no-store'`. | `a delayed response does not hold a request for the same URL` | proved |
| Gate: a fixture of each kind replays. | `the server sends no body for a status 204, 205, or 304` (rules); `an error behavior with status 503 and a body records and replays`; `a request delay lets a later mutation land first, and the mock server waits for both delays` | proved |
| Gate: a new record run of each suite keeps each fixture directory. | none | not tested. A measurement over each suite, and not a test. |

## Totals

Totals: 184 proved, 1 proved in part, 12 not tested. 197 rules in all.
