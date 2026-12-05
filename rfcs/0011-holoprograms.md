---
title: HoloPrograms
description: A HoloProgram answers each request of a holodeck test from a per-test WarpDrive store while the suite records, so a test starts from seeded data and declares no mock for each request.
warp-drive-rfc: 11
emberjs-rfc:
emberjs-pr:
emberjs-branch:
sync-hash:
stage: proposed
start-date: 2026-09-23T00:00:00.000Z
release-date:
release-versions:
teams:
  - data
  - learning
prs:
  accepted:
project-link:
suite:
---

# HoloPrograms

## Summary

A HoloProgram is an API with state for `@warp-drive/holodeck` tests. It has a seed, which is the
data the API starts with, and a router of route handlers that read and change that data. A test
opts in with `startProgram(this, program)`.

While the suite records, which is what a local run does, the program answers each request from a
per-test WarpDrive store with the application's own schemas. Holodeck writes each answer to
`.mock-cache` as a fixture, which is a recorded response. A replayed suite, which is what CI runs,
starts no program. It reads the fixtures.

This RFC asks for three things:

- A new import path, `@warp-drive/holodeck/program`, with `createProgram`, `startProgram`,
  `updateProgram`, `Router`, and behaviors (Phases 1 and 2).
- Five corrections to holodeck, with no public API (Phase 0).
- `serializeCache` (Phase 3). It waits for one change in core. Questions 1 and 5 in
  [Unresolved questions](#unresolved-questions) decide the change and the scope.

A proof of concept implements each phase in #11644. A line that starts with **Proved:** names
tests in `tests/json-api/tests/integration/holodeck/program-test.ts` on that branch. Each named
test passes in record mode and in replay mode.

The reader needs to know holodeck mocks:
[Writing mocks](/guides/the-manual/testing/writing-mocks.md) and
[Recording and replaying](/guides/the-manual/testing/record-and-replay.md).

Recording against a real API is not part of this RFC. Safety protocols and relay are in a follow-up
RFC, "Recording Holodeck Mocks Against a Real API" (#11286), called RFC B below. This RFC reserves
the names that RFC B needs. The design carries forward the vision document in #9616 and replaces
it as the design of record.

## Motivation

Today a test states each response it needs, one mock at a time. Each mock repeats data that the
test already set up. Each mutation mock also carries the exact request body string, so that the
fixture key matches.

The test `update hasMany with repeated patch` in
`tests/json-api/tests/integration/cache/mutation-request-test.ts` shows the cost. Its `patchUser1`
helper builds a body string, declares a `PATCH` mock with that string, and writes the response by
hand. The test calls the helper two times. So it declares two responses that a server computes
from its own state.

With a program, the author writes the server one time. A seed holds the users and the pets. A
shared `PATCH /api/user/:id` handler writes the request body to the program store and returns the
result.

```ts
import type { RouteHandler } from '@warp-drive/holodeck/program';

export const PATCH: RouteHandler<'/api/user/:id'> = {
  request(ctx) {
    ctx.push({ ...ctx.bodyResource(), id: ctx.params.id });
    return { body: { data: ctx.find('user', ctx.params.id) } };
  },
};
```

The test adds one line and declares no mock:

```ts
test('update hasMany with repeated patch', async function (assert) {
  startProgram(this, usersAndPets);
  // the rest of the test sends each PATCH as before
});
```

That file and `did-commit-notification-test.ts` declare seven mocks for `user` resources. The
proof of concept converts four of them. [The demo milestone](#phased-delivery) has the numbers.

### What stays the same

- The mode. A local run records and CI replays. The build decides, as today.
- The fixtures. A program writes through the record endpoint that exists today. Replay reads the
  same directory layout.
- The scope. Program state belongs to one test and ends with `setTestId(this, null)`.
- The mock helpers in `@warp-drive/holodeck/mock`. In a test with a program, a mock is an override.
- The test code. A test keeps `new MockServerHandler(this)` in its request manager and sends each
  request as before.

### Why WarpDrive can do this

A generic mock library does not know the application's data. Mirage has a second model layer that
exists only in Mirage. `@msw/data` needs each collection schema again, in a validation library.

The store of a program is a real WarpDrive `Store` with the application's own schemas. A DEBUG
build validates each seed and each handler write against them. A write to one side of a
relationship changes the other side, with no handler code.

## Detailed design

### Terminology

- **HoloProgram**, or **program**. The object that `createProgram` returns. It names a seed, a
  router, a store function, and optional behaviors. A test starts one program at most.
- **Seed**. The data a program starts with: an array of JSON:API resource objects.
- **Program store**. The `Store` that holds the state of a program for one test while the suite
  records. It is not the store of the application under test.
- **Router** and **route handler**. The router maps a method and a URL pattern to a handler. The
  handler reads and writes the program store and returns a response.
- **Behavior**. A change to one route of one program, such as a delay or an error.
- **Override**. A mock that a test with a program declares. It answers one request in place of the
  program.
- **Program-served request**. A request that the program answers, and not an override.
- **Request number**. Holodeck counts the requests of a test for each method and URL, from 0. The
  number is part of the fixture path.

"Program" is also the name of the mock server process in holodeck. The server exports
`launchProgram` and `endProgram`, and its start banner prints `program:`. Both function names
stay, because each `diagnostic.js` that starts holodeck calls them. Phase 1 changes the banner
label to `project:`. Documentation says "the holodeck server" for the process.

### Where a program runs

A program runs in the browser test bundle, next to the test. Only the browser knows if the suite
records, and only the application's build has its schemas. The holodeck server gets no per-test
state and no new endpoint.

| Piece | Runs in | Runs when |
| --- | --- | --- |
| `createProgram`, `new Router(...)` | Browser | Module evaluation |
| Router `define` callback | Browser | The first boot of a program with that router, in record mode |
| `store`, `seed`, `behaviors` | Browser | The boot of the program, one time for each test, in record mode |
| Route handlers, `after` | Browser | Each program-served request, in record mode |
| `updateProgram` callback | Browser | The call, in record mode |
| Fixture write | Holodeck server | The record endpoint, as today |
| Fixture read | Holodeck server | Each request, in both modes, as today |

`MockServerHandler` is the request handler that a test already has in its request manager. In
record mode, it gives the request to the program before the request leaves the browser. Holodeck
posts the answer to the record endpoint with the number of that request and waits for the reply.
If the write fails, the request fails. If not, the request continues to the server, and the server
sends the fixture that it wrote. So the request takes the same server path in both modes.

**Proved:** `a program answers a request from its seed`; `replay does not boot the program`.

### `createProgram`

```ts
import type { Store } from '@warp-drive/core';
import type { ObjectValue } from '@warp-drive/core/types/json/raw';

export interface SeedIdentifier { type: string; id: string }

export interface SeedRelationship { data?: SeedIdentifier | SeedIdentifier[] | null; links?: ObjectValue; meta?: ObjectValue }

export interface SeedResource {
  type: string;
  id: string;
  attributes?: Record<string, unknown>;
  relationships?: Record<string, SeedRelationship | undefined>;
  links?: ObjectValue;
  meta?: ObjectValue;
}

export type Seed = SeedResource[];

export interface ProgramDefinition {
  name?: string;
  store: () => Store;
  seed: () => Seed | Promise<Seed>;
  router: Router;
  behaviors?: (r: BehaviorMap) => void; // Phase 2
}

export interface Program { readonly name: string | null }

export function createProgram(definition: ProgramDefinition): Program;
```

```ts
// tests/json-api/tests/programs/users-and-pets.ts
import { createProgram } from '@warp-drive/holodeck/program';

import { router } from './router';
import { createStore } from './store';

export const usersAndPets = createProgram({
  name: 'users and pets',
  store: () => createStore(),
  seed: async () => (await import('./seeds/users-and-pets')).default,
  router,
});
```

- `store` returns a new `Store` with the application's schemas and cache. The program store needs
  no request handler. `createStore` in the samples is a function of the test application.
- `seed` returns JSON:API resource objects with ids and no lids. It runs only when a test boots
  the program in record mode. So a seed behind `import()` costs nothing in replay.
- `name` appears in error messages and in fixture metadata. It does not need to be unique, and it
  is not part of a fixture path.
- `createProgram` is synchronous and registers no name. A test cannot reach the seed or the
  router through a `Program`.
- A seed needs no `links`. Add `links` to a relationship only if the application's store reads the
  response and its schema puts that relationship in `linksMode`.

**Proved:** `a seed and a write need no links for a linksMode relationship`.

### `startProgram` and `updateProgram`

```ts
export interface SeedDocument { data: SeedResource | SeedResource[] | null; included?: SeedResource[] }

export function startProgram(context: object, program: Program): void;
export function updateProgram(context: object, update: () => Seed | SeedDocument): Promise<void>;
```

`startProgram` takes the program object. It keeps the program for the test and boots nothing, in
both modes. It is synchronous, so a missing `await` cannot race the first request. It throws in
these cases:

- The context has no test id.
- The argument is not a program, such as a name.
- The test already started a program.
- The test already issued a request.

`updateProgram` writes resources to the program store of the current test, as `ctx.push` does. It
takes resource objects, or a document as `store.push` takes it. Its callback runs only in record
mode, as the response function of a mock does. In replay the call does nothing. In both modes it
rejects if the test started no program. It is not a request, so it has no request number. It
takes its place in the queue of the test, after each request that the test issued before it.

```ts
await updateProgram(this, () => [
  { type: 'pet', id: '3', attributes: { name: 'Muffin' }, relationships: { owner: { data: { type: 'user', id: '1' } } } },
]);
// each later request for user 1 lists pet 3
```

**Proved:** `startProgram rejects each wrong call with a message that names the fix`;
`updateProgram changes the program store for one test`; `updateProgram rejects each wrong call
with a message that names the fix`.

### Program lifecycle

- The first program-served request or the first `updateProgram` call of a test boots the program,
  in record mode. Boot calls `store`, awaits `seed`, and writes the seed. It runs the `define`
  callback of the router if no earlier boot did. Then it runs the `behaviors` callback and checks
  each behavior. Concurrent first requests await one boot.
- `setTestId(this, null)` ends the test: the program store goes away, and the unused-mock check
  of holodeck runs. [Override precedence](#override-precedence) keeps that check correct.

### Router and route handlers

```ts
export type ProgramMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'QUERY';

export interface RouteHandler<P extends string = string> {
  request(ctx: ProgramContext<P>, request: Request): HandlerResult | Promise<HandlerResult>;
  protocols?: never; // this member and the next two are reserved for RFC B
  requestProtocol?: never;
  responseProtocol?: never;
}

export type LazyHandler<P extends string = string> = () => RouteHandler<P> | Promise<RouteHandler<P>>;

export type RouteMap = {
  [M in ProgramMethod]: <P extends string>(pattern: P, handler: NoInfer<RouteHandler<P> | LazyHandler<P>>) => void;
};

export declare class Router { constructor(define: (r: RouteMap) => void) }

export interface HandlerResult {
  status?: number;
  statusText?: string;
  headers?: Record<string, string>;
  body: Record<string, unknown> | null;
}
```

```ts
// three of the six routes of tests/json-api/tests/programs/router.ts
import { Router } from '@warp-drive/holodeck/program';

export const router = new Router((r) => {
  r.GET('/api/user/:id', async () => (await import('./handlers/user')).GET);
  r.PATCH('/api/user/:id', async () => (await import('./handlers/user')).PATCH);
  r.DELETE('/api/pet/:id', {
    request(ctx) {
      ctx.remove('pet', ctx.params.id);
      return { body: null };
    },
  });
});

// ./handlers/user.ts
export const GET: RouteHandler<'/api/user/:id'> = {
  request(ctx) {
    const user = ctx.find('user', ctx.params.id);
    if (!user) {
      return { status: 404, body: { errors: [{ status: '404', title: 'Not Found' }] } };
    }
    return { body: { data: user } };
  },
};
```

- A router method takes a route handler, or a function that returns one. A function with
  `import()` loads the handler module only when a request matches the route. Replay does not load
  it.
- The type argument of `RouteHandler` is the route pattern. It types `ctx.params`. An inline
  handler gets its params from the pattern with no annotation. Without the argument, `ctx.params`
  is a record of strings. `NoInfer` needs TypeScript 5.4.
- The first route that the router defines for a method and that matches the URL answers the
  request. So the author puts `/api/user/me` before `/api/user/:id`.
- A router that defines one method and pattern two times fails when the program boots.
- A handler returns one explicit shape, and not a `Response` or a bare document. A body is JSON
  only, because the server stores JSON.

[URL matching](#url-matching) has the pattern rules.

**Proved:** `the first route that matches answers, and a route defined two times fails`; `a wrong
call in a route handler fails while recording, with a message that names the fix`. The second test
has three `@ts-expect-error` lines: a wrong param name, a bare document, and a handler typed for
another pattern.

### The program context

```ts
// NamedGroups<P> is the union of the :name groups of the pattern P.
// RouteParams<'/api/user/:id'> is { readonly id: string }. RouteParams<string> is a record of strings.
export type RouteParams<P extends string = string> = Readonly<Record<NamedGroups<P>, string>>;

export interface BodyResource {
  type: string;
  id?: string;
  attributes?: Record<string, unknown>;
  relationships?: Record<string, SeedRelationship | undefined>;
}
```

`ProgramContext<P extends string = string>` has these members. Each one is `readonly`.

| Member | Behavior |
| --- | --- |
| `params: RouteParams<P>` | The named groups of the pattern. A name that the pattern does not have throws. |
| `query: URLSearchParams` | The search params of the request, without the two test params that holodeck adds (`__xTestId` and `__xTestRequestNumber`). |
| `body: unknown` | `JSON.parse` of the request text. It is `null` for no body and for text that is not JSON. |
| `bodyResource(): BodyResource` | The one resource object in `data` of the request body. It throws if `data` is absent or an array. |
| `find(type, id): SeedResource \| null` | One resource in seed shape, or `null`. |
| `findAll(type): SeedResource[]` | Each resource of a type. |
| `findRelated(type, id, relationship): SeedResource[]` | The resources of one relationship, in order. A to-one relationship gives an array with one resource. An empty relationship or a missing resource gives an empty array. |
| `push(resources: SeedResource \| Seed): void` | It creates a resource, or merges into a stored one. See below. |
| `remove(type, id): void` | It deletes a resource and removes it from each relationship. A missing id is not an error. |
| `mintId(type): string` | The id for a new resource. See below. |
| `route: string` | The pattern that matched. |
| `routeRequestNumber: number` | Phase 2. The count of program-served requests on the route, from 0, for one test. |
| `store: Store` | The program store, for a read that the context has no member for. |

`push` merges by name. An attribute that the write does not name keeps its value. A relationship
that the write names gets the new `data` and keeps its `links`, unless the write names them. A
write to one side of a relationship changes the other side: after a write of a pet with an
`owner`, the `pets` of that user include the pet, at the end of the list.

`mintId` returns the highest numeric id of the type in the program store plus one, as a string. It
returns `1` if no id is numeric. Holodeck also keeps the last id it gave for each type in the
test, so a remove does not make it give an id again. A handler that needs a fixed id or another
format writes the id itself.

A wrong type name, and a wrong relationship name in `findRelated`, each throw a message that lists
the valid names. A resource with no `type` or no `id` throws a message that shows the shape.

A write through `ctx.store` does not get the merge of `ctx.push`. Use `ctx.push`. A handler for
a body with more than one resource, such as a bulk create, reads `ctx.body`.

**Proved:** `a mutation changes what a later request returns`; `a handler result with a null body
records a 204, and a removal clears each reference`; `mintId gives each created resource the next
id, and does not use an id again`; `findRelated gives the resources of a relationship, in order`;
`a record that the client created does not hide a program resource`.

### What a program records

Each handler result becomes an ordinary fixture:

- The method, and the request URL without the origin and without the two test params.
- The exact request text as the body key, or `null`. A request body that is not a string fails in
  record mode, because replay matches on the text.
- The status, from the table below, unless the result sets `status`.
- The status text. The default comes from the status.
- The headers of the result. The server adds `Content-Type: application/vnd.api+json` if it is
  absent, as for each mock.
- The `body` of the result. For `null`, the fixture holds `null`. The server sends no body for a
  status 204, 205, or 304.

| Method | Result has a `body` | Result `body` is `null` |
| --- | --- | --- |
| `GET`, `HEAD`, `QUERY` | 200 | 200 |
| `POST` | 201 | 204 |
| `PUT`, `PATCH`, `DELETE` | 200 | 204 |

**Proved:** `a handler result with a null body records a 204, and a removal clears each
reference`; `a QUERY request with a body records and replays`; `a handler reads the query without
the test params, and a request body that is not a string fails`.

### URL matching

A route pattern is a `URLPattern` pathname pattern. Holodeck matches it against the whole pathname
of the request. `:id` matches one path segment, so `/api/user/:id` does not match
`/api/user/1/pets`. A pattern with no leading slash gets one, in a route and in a behavior. The
origin and the query take no part in the match. A handler reads `ctx.query`.

A program records the URL that the request carried. So a program does not have the defect of a
mock with a query, where the author must write the encoded URL.

**Proved:** `a query with a comma and brackets records and replays`.

### Isolation and concurrency

Each test that boots a program gets its own program store, as each test has its own mocks today.

In one test, requests reach the program in the order that the test issued them. At that moment
holodeck fixes the route, the `routeRequestNumber`, and the behavior of the request. Then the
handlers run one at a time in a queue, in the same order. The one exception is a request with a
`requestDelay`: it joins the queue when its delay ends. An async handler holds the queue until it
settles. An `after` behavior joins the queue when the response arrives. The fixed order keeps the
store writes, and so the fixtures, the same in each record run.

**Proved:** `each test context has its own program store`.

### Override precedence

A mock answers the next request with its method and URL that no earlier mock owns. The program
answers each other request. Holodeck already keeps two counts for each test, method, and URL: the
request count and the mock count. A mock helper adds one to the mock count when the test calls it.
Four rules give a request the same owner in record mode and in replay mode:

1. Both counts use one URL key: the pathname and the query as `URLSearchParams` writes it,
   without the origin and without the two test params.
2. An override owns request *n* when the mock count is *n* + 1 or more. The handler does not run,
   the program store does not change, and the request does not count for an array behavior.
3. If not, the program owns request *n* and sets the mock count to *n* + 1. So a mock that the
   test declares later lands on the next request.
4. Rules 2 and 3 run synchronously when holodeck gives the request its number, before a delay or
   the queue, in both modes. In replay the program does not run, but holodeck applies the same
   rules, so the two modes agree.

```ts
startProgram(this, usersAndPets);
await store.request(getUser('1'));                                  // GET 0: program
await PATCH(this, 'api/user/1', () => ({ data: null }), { body }); // override
await store.request(patchUser('1', body));                          // PATCH 0: override
await store.request(patchUser('1', body));                          // PATCH 1: program
```

The override does not change the program store. So the second `PATCH` sees the state from before
the first one. The unused-mock check keeps its meaning: an override that no request reaches fails
the test, and a program-served request does not cause a false report.

**Proved:** `a mock declared before a request owns that request, and the program owns the next`;
`a mock declared after a program-served request lands on the next request`; `a mock declared while
a program-served request is in flight lands after it`; `a mock that no request reaches fails the
test, with a program started`; `program-served requests do not trip the unused-mock check`; `a
request that an override owns does not use an array entry of a behavior`.

### Behaviors

```ts
export interface Behavior {
  requestDelay?: number;
  responseDelay?: number;
  error?: { status: number; statusText?: string; headers?: Record<string, string>; body?: ObjectValue };
  after?: (ctx: ProgramContext, request: Request) => void | Promise<void>;
  id?: never; // this member and the next one are reserved for RFC B
  patch?: never;
}

export type BehaviorMap = { [M in ProgramMethod]: (pattern: string, behavior: Behavior | Behavior[]) => void };
```

```ts
// in the definition of a program
behaviors: (r) => {
  r.GET('/api/pet/:id', { responseDelay: 50 });
  r.PATCH('/api/user/:id', [{}, { error: { status: 409, body: { errors: [{ status: '409', title: 'Conflict' }] } } }]);
},
```

A behavior belongs to a program, and it names the exact method and pattern of a route. Each test
that starts the program gets it. A test that needs a behavior for itself starts another program
in place of the first: one with the same router, store, and seed, and with the behavior.

An object applies to each program-served request on the route. An array applies one entry to each
program-served request in turn, counted from the start of each test by `ctx.routeRequestNumber`.
An empty entry changes nothing, and a request after the last entry has no behavior. In the
example, the first `PATCH` of a test succeeds and the second gets the 409.

- `requestDelay` waits before the handler runs. A write from another request that lands in the
  wait is visible to the handler.
- `responseDelay` adds to the time before the response.
- The fixture stores `delay`, the sum of both in milliseconds. The server waits that long before
  it sends the fixture, in both modes. In record mode the browser also waits for `requestDelay`,
  because that wait decides what the handler sees. In replay the browser waits for nothing.
- `error` sends that response, and the handler does not run. Its status is 400 or higher, and its
  `body` is `null` if absent. A request with an `error` counts for an array behavior, and its
  delays apply.
- `after` runs when the response reaches the application, in the queue of the test. Replay does
  not run it.

Boot throws if a behavior names a route that the router does not define, a field that does not
exist, a delay that is not a number of 0 or more, or an error status below 400. The message lists
the routes or the fields.

**Proved:** `a request delay lets a later mutation land first, and the mock server waits for both
delays` (with 150 ms and 50 ms, the test asserts 195 ms or more in both modes, which leaves 5 ms
for timer precision); `an after behavior
changes the program state when the response reaches the application`; `an error behavior answers
in place of the route handler, one array entry for each request`; `an error behavior with status
503 and a body records and replays`; `a behavior with a wrong route, field, delay, or status fails
when the program boots`; `a program that sets a reserved behavior fails when it boots`.

### `serializeCache`

```ts
export interface SerializeCacheOptions { mintId?: (type: string, ordinal: number) => string }

export function serializeCache(store: Store, options?: SerializeCacheOptions): Promise<Seed>;
```

```ts
export function loadUsersAndPets(): Promise<Seed> {
  const store = createStore();
  const rey = store.createRecord('pet', { id: '1', name: 'Rey' });
  const pixel = store.createRecord('pet', { name: 'Pixel' }); // no id
  store.createRecord('user', { id: '1', firstName: 'Chris', pets: [rey, pixel] });
  return serializeCache(store);
}
```

`serializeCache` turns the content of a store into a seed, so that a seed can come from
`store.createRecord` calls. It gives an id to each resource that has none, names each relationship
member by its id, and removes each lid.

The default `mintId` returns `` `${type}-${ordinal}` ``. The ordinal counts the resources of the
type that have no id, from 1, in store order. So a seed function gives the same ids each time, and a new
record run does not change `.mock-cache`. An application that validates the id format passes its
own `mintId`. A deleted record is not in the seed.

`serializeCache` needs a change in core, because the public store API cannot list the records that
`createRecord` made. [Question 1](#unresolved-questions) has the facts and the options.

**Proved:** `serializeCache turns created records into a seed, with the same ids each time`. The
proof of concept reads a private member of the store to list the records.

### The fixture contract

The directory layout `.mock-cache/<testId>/<METHOD>::<url>::<n>/`, the file names, and the
compressed body file do not change. `meta.json` gets two fields, each written only when set:

- `program`, the `name` of the program that recorded the fixture. Replay does not read it.
  `git grep '"program":"users and pets"'` finds each fixture of a program.
- `delay`, in milliseconds, when it is more than 0. The server waits before it sends the fixture.

```json
{"url":"api/pet/1","status":204,"statusText":"No Content","headers":{"Content-Type":"application/vnd.api+json","Content-Encoding":"br","Cache-Control":"no-store","Content-Length":8},"method":"DELETE","requestBody":null,"program":"users and pets"}
```

A suite without a program keeps its fixtures. The five suites in `tests/` that use holodeck and
have no program have 512 fixture files. A record run of each suite with the holodeck of the proof of concept adds no fixture
directory and removes none. Two fixtures of one pagination test in `tests/framework-ember` get new
bytes. The cause is not verified.

A change to a seed, a handler, or a behavior does not make a fixture invalid. A program does not
run in replay, and the fixture path comes from the request. The risk is a test that nobody ran
locally after the change: its old fixtures still replay in CI. The practice after such a change is:

1. Run the whole suite locally, which records.
2. Commit the `.mock-cache` diff with the change.
3. Run the suite in replay mode, which is what `CI=1` selects in this repository.

The `program` field tells a reviewer which fixtures to expect in the diff.

### Error messages

Each program error starts with `Holodeck:`, says what is wrong, and names the fix. A message that
names a route, a type, a param, a relationship, or a behavior lists the valid ones. One example
from the proof of concept:

```
Holodeck: program "users and pets" has no route for GET api/user/1/pets (request #0). Add the route
to the program's Router, or declare an override for this request with GET(this, 'api/user/1/pets', ...).
The router defines: GET /api/user/:id, PATCH /api/user/:id, POST /api/user/ops/bulk.create,
GET /api/pet/:id, POST /api/pet, DELETE /api/pet/:id.
```

Two hints go after the missing-fixture error that holodeck raises today:

```
This test started program "users and pets". Programs do not run in replay, so every request the
program serves needs a committed fixture. Run the test locally to record it, then commit .mock-cache.

This test did not start a program before this request. If a program answers the request, call
startProgram(this, program) before the first request of the test.
```

The first one appears in replay. The second one appears in record mode, for a request before
`startProgram`, in a page that called `createProgram`.

A handler that throws fails its request. The error keeps its own stack, and its message gets the
prefix `Holodeck: the route handler for <METHOD> <pattern> in program "<name>" threw while
recording request #<n>.`

**Proved:** `a request with no route fails with a message that names the fix`; `a wrong call in a
route handler fails while recording, with a message that names the fix`; `a request before
startProgram fails with a hint, while the suite records`; `a handler that declares a reserved
member fails while recording`.

### Reserved names for RFC B

This RFC reserves these names and defines nothing more about them:

- The members `protocols`, `requestProtocol`, and `responseProtocol` of `RouteHandler`. They have
  the type `never`, and a handler that declares one throws in record mode.
- The behavior fields `id` and `patch`. They have the type `never`, and a program that sets one
  throws when it boots.
- The name `SafetyProtocols.sanitize` and the server route `/__relay`. This RFC adds neither. It
  only keeps the names free.

No program can use a reserved member. So RFC B can change one with no break.

### Changes from the vision

Where this RFC is different from #9616, and why:

- `startProgram` takes an object, and `createProgram` keeps no registry. The vision started a
  program by name. See [API shapes compared](#api-shapes-compared).
- A router method also takes a handler object, and `RouteHandler` types `ctx.params` from the
  pattern. See the same section.
- A handler assigns an id with `ctx.mintId(type)`. The `id` and `patch` behaviors move to RFC B.
  The demo needs neither. An `id` behavior in object form gives each create the same id, and a
  handler writes more resources with `ctx.push`, so `patch` adds nothing to a hand-written
  program.
- The context has `bodyResource` and `findRelated`. Agents cast the body and the relationship
  data without them. See [For agents](#for-agents).
- A program has a `store` function. The vision did not say which store a program uses, and a
  program needs the schemas.
- A seed is JSON:API resource objects, which is what `store.push` takes and what a fixture holds.
  `serializeCache` gives ids that are the same each time, and not UUID v4, so that a record run
  does not change each fixture.
- `after` receives the context and the request, and not the request and the store. A raw
  `store.push` of a request body fails the linkage check of the cache for a `linksMode`
  relationship. `ctx.push` merges first.
- The delays are `requestDelay` and `responseDelay`, with no `delay` short form. Only
  `requestDelay` changes what a handler sees, so the author must select one.
- Safety protocols and relay move to RFC B. See [One RFC, not two](#one-rfc-not-two).
- The vision replayed by default. Holodeck records in a local run today (#10698), and this RFC
  keeps that.

### Phased delivery

Each phase ends in a gate. The proof of concept passes the gates of Phases 0 to 2. It passes the
Phase 3 gate only with a private store member.

**Phase 0. Holodeck corrections.** Programs need each one. Phase 0 has no public API, and it can
ship before Phase 1 or with it.

- The request count and the mock count use one URL key.
- The server replays a fixture with status 204, 205, or 304. Today `new Response('', { status: 204 })`
  throws in the server.
- The server replays a fixture with a status of 500 or higher with its body. Today it sends an
  empty body. No committed fixture under `tests/` has such a status.
- The server waits for the `delay` of a fixture.
- The server lets the `QUERY` method through its CORS check.

Gate: a fixture of each kind replays. The proof of concept proves each one through a program: `a
query with a comma and brackets records and replays`; `a handler result with a null body records
a 204, and a removal clears each reference`; `an error behavior with status 503 and a body records
and replays`; `a QUERY request with a body records and replays`. A new record run of each suite
keeps each fixture directory.

**Phase 1. Programs and overrides.** `createProgram`, `startProgram`, `updateProgram`, `Router`,
`RouteHandler`, `ProgramContext`, the per-test store and queue, override rules 2 to 4, the
reserved handler members, the error messages, the `program` field, and the banner label. The
Phase 1 types do not have the members marked `Phase 2`. Phase 2 adds them, and an added optional
member breaks no program.

Gate: the tests under [Where a program runs](#where-a-program-runs),
[Isolation and concurrency](#isolation-and-concurrency),
[Override precedence](#override-precedence), [The program context](#the-program-context), and
[Error messages](#error-messages).

**Phase 2. Behaviors.** `requestDelay`, `responseDelay`, `error`, `after`, `routeRequestNumber`,
and the reserved fields `id` and `patch`.

Gate: the tests under [Behaviors](#behaviors).

The demo milestone closes Phase 2. It converts `user` mocks in
`tests/json-api/tests/integration/cache/mutation-request-test.ts` and
`did-commit-notification-test.ts` to programs. The proof of concept has the result:

- Four of the seven mocks are gone. Two programs serve them and share one router. The two files
  use different `user` schemas, so one program cannot serve both.
- The bulk create needs no behavior. Its handler calls `ctx.mintId('user')` for each resource.
- Three mocks stay as mocks. Each one tests one server quirk, such as a `PATCH` response that
  changes the value the client sent.
- The two test files lose 131 lines and gain 29. The new `tests/programs/` folder has 211 lines:
  71 for the schemas, which move out of the two tests, and 140 for the seed, the router, the
  handlers, and the two programs. The folder is a one-time cost. The next test that needs these
  users adds one line.

**Phase 3. `serializeCache`.** A public way in core to list the resources of a cache, then the
serializer in holodeck. Phase 3 needs Phase 1 and the core change. It does not need Phase 2.

Gate: `serializeCache turns created records into a seed, with the same ids each time`, with no
private store member.

### Ecosystem implications

- No lint rule is necessary, because the types reject the reserved members. No deprecation.
- The context argument is any object, as for `setTestId`, so each test framework works.
- Addons, SSR, Engines, the Inspector, and blueprints do not change.

## How we teach this

"HoloProgram" and "program" stay. "Behavior" names a change to one route. "Override" names a mock
in a test with a program. The guide does not use the words of other tools, such as "cassette" or
"scenario", as holodeck terms.

### For people

[HoloPrograms](/guides/the-manual/testing/holo-programs.md) in the testing guide describes the
vision today, under a "Proposed, not implemented" banner. It becomes the reference when Phase 1
ships. It teaches five things:

- When to use a program. A mock answers one request. A program answers each request a test makes,
  from a store that behaves like the API.
- A program runs only while the suite records. Commit the fixtures, as for a mock.
- Write the router one time and share it. Give each program a seed.
- Override one request with a mock helper. That request does not change the program store.
- Record again after a change to a program, and commit the `.mock-cache` diff.

Three other pages each get a short section:
[Writing mocks](/guides/the-manual/testing/writing-mocks.md) gets "Override a program for one
request". [Recording and replaying](/guides/the-manual/testing/record-and-replay.md) gets
"Fixtures that a program wrote". [Troubleshooting](/guides/the-manual/testing/troubleshooting.md)
gets the program errors, indexed by their text. Each export of `@warp-drive/holodeck/program`
gets TSDoc with an example. Phase 3 adds "Build a seed with `createRecord`".

### For agents

A coding agent learns the API from three places:

- **The skill.** `warp-drive-packages/memory-alpha/skills/holodeck/use-holoprograms-in-tests.md`
  has a row in the skills index: "Give a test an API with state, so that requests that depend on
  each other need no mock for each one". The draft is in the proof of concept.
- **`llms.txt`.** The entry of the skill is its H1, "Use HoloPrograms in Tests". The entry of the
  guide page is its title and its `description`. The entry of the API page is the `@summary` of
  the module: "HoloPrograms: `createProgram`, `startProgram`, `updateProgram` and `Router`, which
  answer the requests of a Holodeck test from a per-test WarpDrive store while the suite records."
- **The error messages.** Each one names the fix and lists the valid names, so an agent can repair
  a test from the failure output alone.

The proof of concept measures this with 57 new agents (Claude Haiku, Sonnet, and Opus) in four
rounds. A subject gets the teaching text and one task. It cannot run code or read the repository.
A script then runs its files against the proof of concept, with an acceptance test that the
subject did not see, in both modes.

The rounds have 18, 30, 6, and 3 subjects. 57 of 57 pass the acceptance tests in both modes. So
the pass rate did not select the API. The repeated guesses did. Round 1 uses the API of the first
draft, with 9 subjects for each of two tasks. Each row is a guess that 5 or more of the 9 subjects
of one task made, and the change it caused. The last column counts the subjects of the same task
in the later rounds.

| Guess in round 1 | Change | After the change |
| --- | --- | --- |
| 9 of 9 assign an id by hand, in two different ways | `ctx.mintId(type)` | 0 of 12 (rounds 2 to 4) |
| 9 of 9 cast `ctx.body` to read one resource | `ctx.bodyResource()` | 0 of 12 (rounds 2 to 4) |
| 6 of 9 cast relationship data to list related resources | `ctx.findRelated()` | 0 of 3 (round 4) |
| 8 of 9 do not rely on the inverse relationship | The text states the rule | 9 of 9 rely on it (round 2) |
| 6 of 9 set `status: 201` for a create | The text gives the default statuses | 1 of 12 (rounds 2 to 4) |
| 9 of 9 doubt if `MockServerHandler` stays | The text says that the test keeps it | 1 of 6 (round 2) |
| 5 of 9 doubt if a pattern needs a leading slash | The router adds a missing slash | 1 of 6 (round 2) |

Nine of the round 2 subjects get nine failing tests and the failure output, with no teaching
text. Each test has one wrong call. 9 of 9 subjects repair all nine tests. Their reports changed
three messages: the hint at `startProgram` is new, and two messages got an example that fits any
program.

A subject also writes tests of its own. 3 subjects wrote a test that fails, and 7 subjects have a
type error. Each one is in the client code of a test, such as a plain object for `headers`. None
is in program code.

The method, the tasks, each wrong guess, and the limits are in
`tests/json-api/dx-evidence/agent-dx.md` on the proof of concept branch. One limit: the subjects
are three models of one vendor.

The draft skill has 233 lines, and the skill guide asks for about 100. Its reference lists move to
the HoloPrograms guide page when Phase 1 ships.

## Drawbacks

- A stale fixture stays valid. After a change to a seed or a handler, the fixtures of a test that
  nobody ran locally still replay in CI. The `program` field helps a reviewer and does not remove
  the risk.
- Program code does not run in CI. A handler that throws passes CI while its old fixtures exist.
  Only a local run finds it.
- A recorded delay adds to CI time. Replay waits for the `delay` of each fixture.
- A record run waits for `requestDelay` two times: in the browser, and again in the sum that the
  server waits.
- Chrome holds a request until an earlier request for the same URL has its response headers. So
  a request waits for the `delay` of an earlier request for the same URL.
- One more round trip for each program-served request in record mode. Replay has none.
- Two counters. A fixture counts for each method and URL. An array behavior counts for each method
  and pattern.
- An override keeps the body defect of a mock: the author passes the exact body string.
- Nothing removes a fixture directory that no test uses (issue #11170). A program that changes
  which requests a test makes leaves more of them.
- A program imitates a server. Until RFC B, nothing checks a handler against the real API.
- Core keeps the lid of a created record in a page-wide map from type and id. A test that creates
  a record in its application store and gets a program-assigned id must destroy that store at its
  end. If not, a later test that loads the same type and id gets the old lid. The converted bulk
  create test does this. This is a core defect, outside this RFC.

## Alternatives

### One RFC, not two

The vision has programs, safety protocols, and relay in one design. Programs work with a
hand-written seed and no real API. Relay brings credentials, network access, and production data
in git. One RFC holds programs until that design exists.

### Server-side programs

A program could run in the server process, with state for each test id. Rejected. A `Store` does
not load in plain Node without the application's build, and the store service of an Ember
application imports `@ember/*`. The server worker gets its options by structured clone, so an
`updateProgram` callback cannot reach it.

### API shapes compared

The proof of concept builds three API shapes and writes the same four tests in each: a read, a
chain of mutations, a create, and an error with an override. "First draft" is the first draft of
this RFC, which follows the vision except for the program start. The shapes have 13 tests of their
own: the four tests in each shape, and one more for a second id option. They pass in both modes.
10 more tests check the runtime errors in record mode. The test side is the same in each shape:
7, 15, 8, and 12 lines.

| | First draft | Direct | Fetch-style |
| --- | --- | --- | --- |
| Route | `r.GET(p, () => import(...))` only | handler object or function | `r.GET(p, (request, ctx) => ...)` |
| Handler result | `{ body }` | `{ body }` | web `Response` |
| Request body | `ctx.body as ...` | typed document | `await request.json()` |
| Program start | object | object | registered name |
| Id of a new resource | `id` behavior | `ctx.mintId(type)` | the store count plus one |
| Lines of router, handlers, and program | 46 | 47 | 34 |
| Casts in author code | 2 | 0 | 0 |
| Expressions typed `any` | 0 | 0 | 4 |
| Wrong param name | compiles | type error | type error |
| Default status for a create | 201 | 201 | 200 |
| Content-type headers in the fixture | 1 | 1 | 2 |

This RFC selects one option for each decision. The result is the Direct shape with one change to
the request body:

- **Route: handler object or function.** Only a typed param finds a wrong param name at compile
  time. An inline object gets typed params with no annotation. The function form keeps the handler
  module out of replay.
- **Handler result: `{ body }`.** A web `Response` loses the 201 and 204 defaults, types the body
  as `any`, and writes two content-type headers. It also has no object for the reserved members
  of RFC B.
- **Request body: `ctx.bodyResource()`, and `ctx.body` as `unknown`.** A typed `ctx.body` needs a
  guard in each handler. One helper removes the cast for the common case and gives a clear error
  for a bad body.
- **Program start: the object.** A registered name needs a `declare module` block and a
  side-effect import. A name with no registration compiles and fails at run time. A wrong object
  name is `Cannot find name 'usersAndPet'. Did you mean 'usersAndPets'?`.
- **Id: `ctx.mintId(type)`.** An `id` behavior in object form gives each create the same id, and
  its value is in the program definition, apart from the handler. An id from the store count can
  give an id again after a remove.

The compile errors, the runtime error text, and the failure output of each shape are in
`tests/json-api/dx-evidence/human-dx.md` on the proof of concept branch.

### Per-test mocks only, or fixture factories

Both keep one mock for each request. A factory reduces the text, but the test still states each
response and each body string.

### Prior art

- **[Mirage](https://miragejs.com/docs/main-concepts/route-handlers/).** The nearest ancestor.
  This RFC takes its split between shared handlers and data for each situation. It uses the real
  store and not a second model layer, and it does not patch the `fetch` of the page.
- **[MSW](https://mswjs.io/docs/best-practices/network-behavior-overrides/).** Its initial
  handlers and runtime overrides map to shared handlers and overrides here. MSW keeps recording
  out of its core. Issue #9627 asks what holodeck gives that MSW does not: holodeck does not
  intercept `fetch`, and it commits fixtures for each test, so a replayed suite does no setup
  work.
- **[Polly.js](https://netflix.github.io/pollyjs/) and [VCR](https://github.com/vcr/vcr).**
  Record and replay with fixtures. A local holodeck run is the `:all` mode of VCR, and a CI run is
  `:none`.
- **[WireMock](https://wiremock.org/docs/stateful-behaviour/).** It models state as named scenario
  states. This RFC models state as data in a store, because named states multiply with each
  combination that a test needs.
- **Playwright.** `routeFromHAR` serves the first match for each identical request, and the
  project declined to record state-changing POSTs
  ([#32272](https://github.com/microsoft/playwright/issues/32272),
  [#28167](https://github.com/microsoft/playwright/issues/28167)). The per-URL counter prevents
  the first problem. A program prevents the second one, because it computes each mutation
  response from a store.

## Unresolved questions

The proof of concept settles the other questions of the earlier drafts. These need a maintainer.
Each one has its options and a recommendation.

1. **How core lists the resources of a cache, for Phase 3.** Today `store.peekAll(type)` does not
   list a new record of a schema that is not a legacy schema
   (`warp-drive-packages/core/src/store/-private/managers/record-array-manager.ts`), and
   `JSONAPICache.dump()` throws "Not Implemented"
   (`warp-drive-packages/json-api/src/-private/cache.ts`).
   Each option must list each resource, also a record with no id.
   - (a) Implement `JSONAPICache.dump()` as a stream of resource objects.
   - (b) Add a public iterator of resource keys to `store.cacheKeyManager`.
   - (c) Make `store.peekAll` list new records of each schema.
   - Recommendation: (a). The `Cache` interface already declares it, and SSR can use it. Resource
     objects are enough for a seed, so documents can come later.
2. **The default id that `serializeCache` gives.** (a) `<type>-<ordinal>`, such as `pet-1`. (b) A
   UUID computed from the type and the ordinal. Recommendation: (a). A test reads it at a glance,
   and the `mintId` option covers an application that validates the format.
3. **Detection of a stale fixture.** (a) The manual practice in
   [The fixture contract](#the-fixture-contract). (b) A hash of the seed in `meta.json`, which a
   local command compares. Recommendation: (a) for this RFC. A hash of handler source is not
   reliable in the browser, and (b) can come later with no change to this design.
4. **Cache formats other than JSON:API.** (a) A seed and `updateProgram` take JSON:API resource
   objects only. (b) A seed takes the format of the cache of the program store. Recommendation:
   (a). One format keeps the context members and the fixtures the same for each application.
5. **The scope of acceptance.** (a) Phases 0 to 3. (b) Phases 0 to 2, and Phase 3 becomes its own
   RFC. Recommendation: (a). RFC B states that its dynamic relay needs Phase 3, and the signature
   is proved. With (a), the design of Phase 3 is accepted, and it ships when question 1 has its
   answer. It blocks no other phase.
6. **The reserved names, before RFC B is accepted.** (a) Reserve the five `never` members and the
   two names now. (b) Reserve nothing until then. Recommendation: (a). The cost is five type
   members and two checks, and a later change breaks no program.

These are not goals of this RFC: a `QUERY` mock helper, which an override of a `QUERY` request
needs; a streamed or non-JSON handler body; a record mode for one test or one program; a mode that
records only missing fixtures; a query of the program store with AQL (#11087); and a core that
runs in Node.

RFC B decides the design of safety protocols, the `id` and `patch` behaviors, relay configuration
and credentials, and generated programs.
