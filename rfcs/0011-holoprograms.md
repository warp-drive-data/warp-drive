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

This RFC asks for four things, in the phases of [Phased delivery](#phased-delivery):

- A new import path, `@warp-drive/holodeck/program`, with `createProgram`, `startProgram`,
  `updateProgram`, `Router`, and behaviors (Phases 1 and 2).
- Seven corrections to holodeck, with no public API (Phase 0).
- `serializeCache` (Phase 3). It waits for one change in core. Questions 1 and 5 in
  [Unresolved questions](#unresolved-questions) decide the change and the scope.
- Seven reserved names for RFC B (question 6).

A proof of concept is in #11644. It implements Phases 0 to 2, and a prototype of Phase 3 that
reads a private member of the store. [The claims file][claims] maps each rule in
[Detailed design](#detailed-design) to the test that proves it in record mode and in replay mode,
and it lists each rule that has no test. [The review file][review] has the measurements that this
text refers to.

The reader needs to know holodeck mocks:
[Writing mocks](/guides/the-manual/testing/writing-mocks.md) and
[Recording and replaying](/guides/the-manual/testing/record-and-replay.md). Recording against a
real API is in a follow-up RFC, "Recording Holodeck Mocks Against a Real API" (#11286), called
RFC B below. This RFC reserves the names that RFC B needs. The design continues the vision
document in #9616 and replaces it.

[claims]: https://github.com/warp-drive-data/warp-drive/blob/poc/holoprograms/tests/json-api/dx-evidence/claims.md
[human-dx]: https://github.com/warp-drive-data/warp-drive/blob/poc/holoprograms/tests/json-api/dx-evidence/human-dx.md
[agent-dx]: https://github.com/warp-drive-data/warp-drive/blob/poc/holoprograms/tests/json-api/dx-evidence/agent-dx.md
[review]: https://github.com/warp-drive-data/warp-drive/blob/poc/holoprograms/tests/json-api/dx-evidence/review.md

## Motivation

Today a test states each response it needs, one mock at a time. Each mock repeats data that the
test already set up. Each mutation mock also carries the exact request body string, so that the
fixture key matches. The test `update hasMany with repeated patch` in
`tests/json-api/tests/integration/cache/mutation-request-test.ts` shows the cost. It declares two
`PATCH` mocks, each with a body string and a response that the author writes by hand. A server
computes both responses from its own state.

With a program, the author writes the server one time and shares it. The test adds one line and
declares no mock. The rest stays the same. A local run records and CI replays. A fixture has the
same path and format, and state belongs to one test. A mock helper still works. A test keeps
`new MockServerHandler(this)` and sends each request as before. A test with one request, or a test
of one server quirk, keeps its mock.

A generic mock library cannot do this without a second model layer. The store of a program is a
real WarpDrive `Store` with the application's own schemas. Holodeck checks each attribute name and
each relationship name of a seed and of a write against them. A write to one side of a
relationship changes the other side.

## Detailed design

### Terminology

- **Program**. The object that `createProgram` returns. A test starts one program at most.
- **Seed**. The data a program starts with: an array of JSON:API resource objects.
- **Program store**. The `Store` that holds the state of a program for one test, in record mode.
  It is not the store of the application under test.
- **Route handler**. It reads and writes the program store and returns a response. The router
  maps a method and a URL pattern to it.
- **Behavior**. A change to one route of one program, such as a delay or an error.
- **Override**. A mock that a test with a program declares. It answers one request.
- **Program-served request**. A request that the program answers, and not an override.
- **Request number**. Holodeck counts the requests of a test for each method and URL, from 0. The
  number is part of the fixture path: the second `GET` of `api/user/1` is `GET::api_user_1::1`.
- **Test params**. The search params that holodeck adds to each request: `__xTestId` and
  `__xTestRequestNumber` today, and `__xTestWaited` with Phase 0.
- **lid**. The local id that a store gives each resource in memory. A fixture has none.
- **`linksMode`**. A schema setting for a relationship. The store then needs the `links` of the
  relationship in each response.

"Program" is also the name of the mock server process: the server exports `launchProgram` and
`endProgram`. Both names stay. Phase 1 changes the label `program:` in the start banner to
`project:`. This text says "the holodeck server" for the process.

### The API in one example

```ts
// tests/programs/handlers/user.ts
import type { RouteHandler } from '@warp-drive/holodeck/program';

export const PATCH: RouteHandler<'/api/user/:id'> = {
  request(ctx) {
    ctx.push({ ...ctx.bodyResource(), id: ctx.params.id });
    return { body: { data: ctx.find('user', ctx.params.id) } };
  },
};

// tests/programs/users-and-pets.ts
import { createProgram, Router } from '@warp-drive/holodeck/program';
import { createStore } from './store'; // returns a new Store with the application's schemas

const router = new Router((r) => {
  r.PATCH('/api/user/:id', async () => (await import('./handlers/user')).PATCH);
  r.GET('/api/pet/:id', {
    request(ctx) {
      const pet = ctx.find('pet', ctx.params.id);
      return pet ? { body: { data: pet } } : { status: 404, body: { errors: [{ status: '404', title: 'Not Found' }] } };
    },
  });
});

const world = {
  store: () => createStore(),
  // the default export is a Seed: [{ type: 'user', id: '1', attributes: { ... }, relationships: { ... } }, ...]
  seed: async () => (await import('./seeds/users-and-pets')).default,
  router,
};
export const usersAndPets = createProgram({ name: 'users and pets', ...world });

// Phase 2: a second program with the same router, store, and seed, and with behaviors
export const slowAndFlaky = createProgram({
  name: 'slow and flaky',
  ...world,
  behaviors: (r) => {
    r.GET('/api/pet/:id', { responseDelay: 50 });
    r.PATCH('/api/user/:id', [{}, { error: { status: 409, body: { errors: [{ status: '409', title: 'Conflict' }] } } }]);
  },
});

// a test
test('update hasMany with repeated patch', async function (assert) {
  startProgram(this, usersAndPets);
  // The author deletes the mocks of the test. The rest of the test sends each request as before.
});
```

### The types

```ts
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
export interface SeedDocument { data: SeedResource | SeedResource[] | null; included?: SeedResource[] }
export interface BodyResource { type: string; id?: string; attributes?: Record<string, unknown>; relationships?: Record<string, SeedRelationship | undefined> }

export interface ProgramDefinition {
  name?: string;
  store: () => Store;
  seed: () => Seed | Promise<Seed>;
  router: Router;
  behaviors?: (r: BehaviorMap) => void; // Phase 2
}
export interface Program { readonly name: string | null } // null if the definition has no name
export function createProgram(definition: ProgramDefinition): Program;
export function startProgram(context: object, program: Program): void;
export function updateProgram(context: object, update: () => Seed | SeedDocument): Promise<void>;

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
export interface HandlerResult { status?: number; statusText?: string; headers?: Record<string, string>; body: Record<string, unknown> | null }
// RouteParams<'/api/user/:id'> is { readonly id: string }. RouteParams<string> is a record of strings.
export type RouteParams<P extends string = string> = string extends P
  ? Readonly<Record<string, string>>
  : Readonly<Record<NamedGroups<P>, string>>;

export interface Behavior { // Phase 2
  requestDelay?: number;
  responseDelay?: number;
  error?: { status: number; statusText?: string; headers?: Record<string, string>; body?: Record<string, unknown> };
  after?: (ctx: ProgramContext, request: Request) => void | Promise<void>;
  id?: never; // this member and the next one are reserved for RFC B
  patch?: never;
}
export type BehaviorMap = { [M in ProgramMethod]: (pattern: string, behavior: Behavior | Behavior[]) => void }; // Phase 2

export interface SerializeCacheOptions { mintId?: (type: string, ordinal: number) => string } // Phase 3
export function serializeCache(store: Store, options?: SerializeCacheOptions): Promise<Seed>; // Phase 3
```

Each export is from `@warp-drive/holodeck/program`. `Store` is from `@warp-drive/core`.
`ObjectValue` is from `@warp-drive/core/types/json/raw`.
`NamedGroups<P>` is the union of the `:name` groups of the pattern `P`. `NoInfer` needs
TypeScript 5.4, and this repository builds with 6.0. Holodeck already has `@warp-drive/core` as a
peer dependency. [The program context](#the-program-context) lists the members of
`ProgramContext`.

### Where a program runs

A program runs in the browser test bundle, next to the test. Only the browser knows if the suite
records, from the build flag that holodeck reads today. Only the application's build has its
schemas. The holodeck server gets no per-test
state and no new endpoint.

| Piece | Runs in | Runs when |
| --- | --- | --- |
| `createProgram`, `new Router(...)` | Browser | Module evaluation |
| Router `define` callback | Browser | The first boot of a program with that router, in record mode |
| `store`, `seed`, `behaviors` | Browser | The boot of the program, one time for each test, in record mode |
| Route handlers, `after` | Browser | Each program-served request, in record mode |
| `updateProgram` callback | Browser | The call, in record mode |
| Fixture write and fixture read | Holodeck server | As today |

In record mode, `MockServerHandler` gives the request to the program before the request leaves the
browser. Holodeck posts the answer to the record endpoint (`/__record`) and waits for the reply. If
the write fails, the request fails. If not, the request continues to the server, and the server
sends the fixture that it wrote. So the request takes the same server path in both modes.

### Programs and their lifecycle

- `createProgram` is synchronous and registers no name. A test cannot reach the seed or the
  router through a `Program`.
- `store` returns a new `Store` with the application's schemas. The program store needs no request
  handler.
- `seed` returns JSON:API resource objects with ids and no lids. A seed needs no `links`. Add
  `links` to a relationship only if the application's store reads the response and its schema
  puts that relationship in `linksMode`.
- `name` appears in error messages and in fixture metadata. It does not need to be unique, and it
  is not part of a fixture path. With no name, a message says `program (unnamed)`, and a fixture
  gets no `program` field.
- `startProgram` keeps the program for the test and boots nothing, in both modes. It is
  synchronous, so a missing `await` cannot race the first request. It throws if the context has no
  test id, if the argument is not a program, if the test already started a program, or if the test
  already issued a request.
- The first program-served request or the first `updateProgram` call of a test boots the program,
  in record mode. Concurrent first requests await one boot. Replay boots nothing, so a seed or a
  handler behind `import()` costs nothing in replay.
- Boot has a fixed order. It calls `store`, awaits `seed`, and writes the seed with the checks of
  `ctx.push`. It runs the `define` callback of the router if no earlier boot did. Then it runs the
  `behaviors` callback and checks each behavior. RFC B depends on this order. A boot that fails
  fails the request that caused it. So a wrong seed shows in the first record run, and never in
  replay.
- `updateProgram` writes resources to the program store of the current test, as `ctx.push` does.
  It takes resource objects, or a document as `store.push` takes it. Its callback runs only in
  record mode, as the response function of a mock does. The callback is synchronous, so that the
  write has one place in the queue. In replay the call does nothing. In both
  modes it rejects if the test started no program. It has no request number. It takes its place in
  the queue of the test, after each request that the test issued before it. The one exception is a
  request that still waits for its `requestDelay`.
- `setTestId(this, null)` ends the test: the program store goes away, and the unused-mock check
  of holodeck runs.

### Router and route handlers

- A router method takes a route handler, or a function that returns one. A function with
  `import()` loads the handler module only when a request matches the route.
- The type argument of `RouteHandler` is the route pattern. It types `ctx.params`. An inline
  handler gets its params from the pattern with no annotation. Without the argument, `ctx.params`
  is a record of strings.
- A route pattern is a `URLPattern` pathname pattern. Holodeck matches it against the whole
  pathname of the request. `:id` matches one path segment, so `/api/user/:id` does not match
  `/api/user/1/pets`. A pattern with no leading slash gets one, in a route and in a behavior. The
  origin and the query take no part in the match. A param is the decoded text of its segment. A
  percent escape that is not valid stays as it is. The record run needs a browser with
  `URLPattern`. The suites of this repository record in Chrome, which has it.
- The first route that the router defines for a method and that matches the URL answers the
  request. So the author puts `/api/user/me` before `/api/user/:id`. A router that defines one
  method and pattern two times fails when the program boots.
- A handler returns one explicit shape, and not a `Response` or a bare document. A body is JSON
  only, because the server stores JSON.
- A handler with no `request` function is a compile error. In record mode it fails the first
  request that matches its route.
- The second argument of `request` is a new `Request` with the method, the headers, and the body
  text of the request.

### The program context

`ProgramContext<P extends string = string>` has these members. Each data member is `readonly`.

| Member | Behavior |
| --- | --- |
| `params: RouteParams<P>` | The named groups of the pattern. A name that the pattern does not have throws. |
| `query: URLSearchParams` | The search params of the request, without the test params. |
| `body: unknown` | `JSON.parse` of the request text. It is `null` for no body and for text that is not JSON. |
| `bodyResource(): BodyResource` | The one resource object in `data` of the request body. It throws if `data` is absent, is an array, or has no `type`. A handler for a body with more than one resource reads `ctx.body`. |
| `find(type, id): SeedResource \| null` | One resource in seed shape, with its `links` and `meta`, or `null`. |
| `findAll(type): SeedResource[]` | Each resource of a type. |
| `findRelated(type, id, relationship): SeedResource[]` | The resources of one relationship, in order. A to-one relationship gives an array with one resource. An empty relationship or a missing resource gives an empty array. The result has no member that the store does not hold. |
| `push(resources: SeedResource \| Seed): void` | It creates a resource, or merges into a stored one. |
| `remove(type, id): void` | It deletes a resource and removes it from each relationship. A missing id is not an error. |
| `mintId(type): string` | The id for a new resource. |
| `route: string` | The pattern that matched. |
| `routeRequestNumber: number` | Phase 2. The count of program-served requests on the route, from 0, for one test. |
| `store: Store` | The program store, for a read that the context has no member for. A write through it does not get the merge of `push`. |

- `push` merges by name. An attribute that the write does not name, or names with the value
  `undefined`, keeps its value. A relationship that the write names gets the new `data` and keeps
  its `links`, unless the write names them. A write changes only the relationships that it names and
  their inverses, so two writes in one call do not undo each other. An attribute or a relationship
  that the schema does not have throws a message that lists the valid names. A write to one side of
  a relationship changes the other side: after a write of a pet with an `owner`, the `pets` of that
  user include the pet, at the end of the list.
- `mintId` returns one more than the higher of two numbers, as a string. The first is the highest
  numeric id of the type in the program store. The second is the last id that `mintId` gave for
  the type in this test, so a remove does not make it give an id again. A numeric id has digits
  only, and it can have any length. With no numeric id, `mintId` returns `1`.
- A wrong type name, and a wrong relationship name in `findRelated`, each throw a message that
  lists the valid names. A resource with no `type` or no `id` throws a message that shows the
  shape.

### What a program records

Each handler result becomes an ordinary fixture:

- The method, and the URL key of [Override precedence](#override-precedence). So the author
  encodes no query by hand.
- The exact request text, or `null`. Replay matches a fixture on this text, as for a mock. So a
  request body that is not a string fails in record mode.
- The status from the table, unless the result sets `status`. A status that is not an integer
  from 200 to 599 throws in record mode. The default status text comes from the status.
- The headers of the result. The server adds `Content-Type: application/vnd.api+json` if the
  result has no content type, as for each mock.
- The `body` of the result. For `null`, the fixture holds `null`. The server sends no body for a
  status 204, 205, or 304. A program can record each of the three, but the application can read
  only a 204 (see [Drawbacks](#drawbacks)).

| Method | Result has a `body` | Result `body` is `null` |
| --- | --- | --- |
| `GET`, `HEAD`, `QUERY` | 200 | 200 |
| `POST` | 201 | 204 |
| `PUT`, `PATCH`, `DELETE` | 200 | 204 |

### Isolation and concurrency

Each test that boots a program gets its own program store, as each test has its own mocks today.

In one test, requests reach the program in the order that the test issued them. The first one waits
for the boot. For each request in that order, holodeck fixes the route, the `routeRequestNumber`,
and the behavior. Then the handlers run one at a time in a queue, in the same order. The one
exception is a request with a `requestDelay`: its delay starts when holodeck fixes its route, and it
joins the queue when the delay ends. An async handler holds the queue until it settles. An `after`
behavior joins the queue when the response arrives. The fixed order keeps the store writes, and so
the fixtures, the same in each record run.

### Override precedence

A mock answers the next request with its method and URL that no earlier mock owns. The program
answers each other request. Holodeck already keeps two counts for each test, method, and URL: the
request count and the mock count. A mock helper adds one to the mock count when the test calls it.
Four rules give a request the same owner in record mode and in replay mode:

1. Both counts use one URL key: the pathname and the query as `URLSearchParams` writes it,
   without the origin and without the test params.
2. An override owns request *n* when the mock count is *n* + 1 or more. The handler does not run,
   the program store does not change, and the request does not count for an array behavior.
3. If not, the program owns request *n* and sets the mock count to *n* + 1. So a mock that the
   test declares later answers the next request.
4. Rules 2 and 3 run synchronously when holodeck gives the request its number, before a delay or
   the queue, in both modes. In replay the program does not run, but holodeck applies the same
   rules, so the two modes agree.

```ts
startProgram(this, usersAndPets);
await store.request(getUser('1'));                                  // GET 0: program
await PATCH(this, 'api/user/1', () => ({ data: null }), { body }); // override
await store.request(patchUser('1', body));                          // PATCH 0: override
await store.request(patchUser('1', body));                          // PATCH 1: program, with the state from before PATCH 0
```

The unused-mock check keeps its meaning: an override that no request reaches fails the test, and
a program-served request does not cause a false report.

### Behaviors

A behavior belongs to a program, and it names the exact method and pattern of a route. Each test
that starts the program gets it. A test that needs a behavior for itself does not start the shared
program. It starts a program of its own, which has the same router, store, and seed, and the
behavior.

An object applies to each program-served request on the route. An array applies one entry to each
program-served request in turn, counted from the start of each test by `ctx.routeRequestNumber`.
An empty entry changes nothing, and a request after the last entry has no behavior. With
`slowAndFlaky` in [the example](#the-api-in-one-example), the first `PATCH` of a test succeeds and
the second gets the 409.

- `requestDelay` waits before the handler runs. The handler sees a write that another request
  makes in the wait.
- `responseDelay` adds to the time before the response.
- The fixture stores `delay`, the sum of both in milliseconds. In replay the server waits that long
  before it sends the fixture, and the browser waits for nothing. In record mode the browser waits
  for `requestDelay`, because that wait decides what the handler sees. It reports the `requestDelay`
  value in the `__xTestWaited` param, and the server waits for the rest. So a request has the same
  delay in both modes, and requests end in the same order.
- A delayed response does not hold another request of the test.
- `error` sends that response, and the handler does not run. Its status is 400 or higher, and its
  `body` is `null` if absent. A request with an `error` counts for an array behavior, and its
  delays apply.
- `after` runs one time when the response reaches `MockServerHandler`, in the queue of the test,
  also for a request with an `error`. The request settles when `after` ends, so an `after` that
  throws fails the request. Replay does not run it.
- Boot throws if a behavior names a route that the router does not define, a field that does not
  exist, a delay that is not a number of 0 or more, or an error status below 400. It also throws
  for an array entry that is not an object, and for a second behavior for one route. The message
  lists the routes or the fields.

### `serializeCache`

`serializeCache(store)` turns the content of a store into a seed, so that a seed can come from
`store.createRecord` calls. It gives an id to each resource that has none, names each relationship
member by its id, and removes each lid. A deleted record is not in the seed, and no relationship
names it.

The `mintId` option is not `ctx.mintId`: it names a record that has no id. The default returns ``
`${type}-${ordinal}` `` ([question 2](#unresolved-questions)). The ordinal counts the resources of
the type that have no id, from 1, in the order that the store lists them. So a seed function gives
the same ids each time, and a new record run does not change `.mock-cache`. The default skips an id
that a resource of the type already has: with a stored `pet-1`, two new pets get `pet-2` and
`pet-3`. The function returns a promise, because option (a) of question 1 reads a stream. An
application that validates the id format passes its own `mintId`, and a `mintId` that returns a used
id fails.

The proof of concept reads a private member of the store to list the records, because the public
store API cannot list the records that `createRecord` made.
[Question 1](#unresolved-questions) has the facts and the options.

### The fixture contract

The directory layout `.mock-cache/<testId>/<METHOD>::<url>::<n>/`, the file names, and the
compressed body file do not change. `meta.json` gets two fields, each written only when set:

- `program`, the `name` of the program that recorded the fixture. Replay does not read it.
  `git grep '"program":"users and pets"'` finds each fixture of a program.
- `delay`, in milliseconds, when it is more than 0. The server waits before it sends the fixture.

A suite without a program keeps its fixtures. A record run of the five suites that have no
program (512 fixture files) changes four files. A record run with the holodeck of `main` changes
the same four files to the same bytes, so those four are stale on `main` ([review file][review]).

A change to a seed, a handler, or a behavior does not make a fixture invalid. A program does not run
in replay, and the fixture path comes from the request. The risk is a test that nobody ran locally
after the change: its old fixtures still replay in CI. After such a change, run the whole suite
locally, commit the `.mock-cache` diff with the change, and run the suite in replay mode (`CI=1` in
this repository, see "Recording and replaying"). The `program` field tells a reviewer which fixtures
to expect in the diff.

### Error messages

Each program error starts with `Holodeck:`, says what is wrong, and names the fix. A message that
names a route, a type, a param, a relationship, or a behavior lists the valid ones. A failed
fixture write keeps the error that holodeck raises today. One example:

```
Holodeck: program "users and pets" has no route for GET api/user/1/pets (request #0). Add the route
to the program's Router, or declare an override for this request with GET(this, 'api/user/1/pets', ...).
The router defines: PATCH /api/user/:id, GET /api/pet/:id.
```

Two hints go after the missing-fixture error that holodeck raises today. A program-served request
gets "Run the test locally to record it, then commit .mock-cache." In record mode, a test that
started no program gets "call startProgram(this, program) before the first request of the test",
in a page that called `createProgram`.

A handler that throws fails its request. The error keeps its own stack, and its message gets the
prefix `Holodeck: the route handler for <METHOD> <pattern> in program "<name>" threw while
recording request #<n>.`

### Reserved names for RFC B

This RFC reserves these names and defines nothing more about them:

- The members `protocols`, `requestProtocol`, and `responseProtocol` of `RouteHandler`. They have
  the type `never`. In record mode, a handler that declares one fails the first request that
  matches its route.
- The behavior fields `id` and `patch`. They have the type `never`, and a program that sets one
  throws when it boots.
- The name `SafetyProtocols.sanitize` and the server route `/__relay`. This RFC adds neither. It
  only keeps the names free.

No program can use a reserved member. So RFC B can change one with no break.

RFC B also makes `RouteHandler.request` optional, for a handler that only guards a relay. This RFC
keeps it required, so that a program handler with no `request` function is a compile error. The
later change breaks no handler: in a trial with `request?` in the type, each handler of the proof
of concept compiles.

### Decisions and their evidence

The proof of concept builds three API shapes and writes the same four tests in each
([human DX report][human-dx]). Then 57 new agents (Claude Haiku, Sonnet, and Opus) work in four
rounds ([agent DX report][agent-dx]). 48 write programs from the teaching text alone, which is the
draft skill in its last form. 9 repair failing tests from the failure output alone. In an agent
count, the
first number is round 1, with the API of the vision. The second is the later rounds, with the
selected API, for the agents whose task can show the guess. The rows with "vision" are each
difference from #9616.

| Decision | Selected | Evidence |
| --- | --- | --- |
| Program start (vision: a name) | The program object, and no registry | A wrong object name is a compile error. A registered name needs a `declare module` block and fails at run time. |
| Route (vision: a function only) | A handler object, or a function that returns one. The pattern types `ctx.params`. | The function stays, for a handler in its own module. An inline object needs no module for a small handler. Only a typed param finds a wrong param name at compile time. |
| Handler result | `{ body }`, and not a web `Response` | A `Response` loses the 201 and 204 defaults, types the body as `any`, and writes two content-type headers. |
| Request body | `ctx.bodyResource()`, and `ctx.body` as `unknown` | 9 of 9 agents cast `ctx.body`. With the helper, 0 of 12 cast. |
| Id of a new resource (vision: an `id` behavior) | `ctx.mintId(type)`. The `id` and `patch` behaviors move to RFC B. | 9 of 9 agents assign an id by hand, in two ways. With `mintId`, 0 of 12. An `id` behavior in object form gives each create the same id. |
| Related resources | `ctx.findRelated()` | 6 of 9 agents cast the relationship data. With the helper, 0 of 3, in the one round after it. |
| Program store (vision: not stated) | A `store` function in the definition | A program needs the application's schemas. |
| Seed format | JSON:API resource objects. `serializeCache` ids are the same each time, and not UUID v4 (question 2). | `store.push` takes this format and a fixture holds it. A record run then changes no fixture. |
| `after` (vision: request and store) | `after(ctx, request)` | A raw `store.push` of a request body fails for a `linksMode` relationship, because the body has no `links`. `ctx.push` merges first. |
| Delays (vision: also a `delay` short form) | `requestDelay` and `responseDelay` only | `delay` does not say on which side of the handler it waits. Only `requestDelay` changes what a handler sees, so the author must select one. |
| Overrides and `updateProgram` | Phase 1, with programs | The option that lost: Phase 1 forbids a mock in a test with a program, and a later phase adds overrides. But the function that gives a request its number also applies the override rules. So the ban is code that the later phase deletes. |
| Where a program runs | The browser, and not the server | A `Store` does not load in plain Node without the application's build. The server worker gets its options by structured clone, so a callback cannot reach it. |
| Default mode (vision: replay) | A local run records | Holodeck does this today (#10698). |
| Safety protocols and relay | RFC B | Programs work with a hand-written seed and no real API. Relay brings credentials, network access, and production data in git. |

### Phased delivery

Each phase ends in a gate: the tests that the phase must pass. The proof of concept passes the
gates of Phases 0 to 2. It passes the
Phase 3 gate only with a private store member.

**Phase 0. Holodeck corrections.** Programs need each one. Phase 0 has no public API, and it can
ship before Phase 1 or with it.

- The request count and the mock count use one URL key.
- The server replays a fixture with status 204, 205, or 304. Today it throws. A program can use
  only 204 (see [Drawbacks](#drawbacks)).
- The server replays a fixture with a status of 500 or higher with its body. Today it sends an
  empty body. On `main`, no committed fixture under `tests/` has such a status.
- The server waits for the `delay` of a fixture. In record mode the browser reports the
  `requestDelay` value in a third test param, `__xTestWaited`, and the server waits for the rest.
- The server lets the `QUERY` method through its CORS check.
- The server adds no second content type to a `content-type` header in lower case.
- The browser sends each request with `cache: 'no-store'`. It changes no fixture and no response.
  If not, the HTTP cache of the browser holds a request until an earlier request for the same URL
  has its response headers, and a `GET` and a `PATCH` of one path can have the same URL. In the
  probe, a delayed `GET` holds such a `PATCH` for the whole delay ([review file][review]).

Gate: a fixture of each kind replays, and a new record run of each suite keeps each fixture
directory.

**Phase 1. Programs and overrides.** `createProgram`, `startProgram`, `updateProgram`, `Router`,
`RouteHandler`, `ProgramContext`, the per-test store and queue, override rules 2 to 4, the
reserved handler members, the error messages, the `program` field, and the banner label. The
Phase 1 types do not have the members marked `Phase 2`. An added optional member breaks no
program. Gate: the tests for each section from [Where a program runs](#where-a-program-runs) to
[Override precedence](#override-precedence), and for [Error messages](#error-messages), without
the rules for Phase 2 members.

**Phase 2. Behaviors.** `requestDelay`, `responseDelay`, `error`, `after`, `routeRequestNumber`, and
the reserved fields `id` and `patch`. Gate: the tests for [Behaviors](#behaviors), and the demo
milestone. The demo converts `user` mocks in `mutation-request-test.ts` and
`did-commit-notification-test.ts` to programs. In the proof of concept, two programs with one router
replace four of the seven `user` mocks of those two files. Three mocks stay, because each one tests
one server quirk. The two test files lose 131 lines and gain 29. The shared `tests/programs/` folder
has 211 lines, and 71 of them are the schemas that move out of the tests.

**Phase 3. `serializeCache`.** A public way in core to list the resources of a cache, then the
serializer in holodeck. Phase 3 needs Phase 1 and the core change. It does not need Phase 2. Gate:
the `serializeCache` test, with no private store member.

No lint rule and no deprecation is necessary, because the types reject the reserved members. The
context argument is any object, as for `setTestId`, so each test framework works.

## How we teach this

"HoloProgram" and "program" stay. "Behavior" names a change to one route. "Override" names a mock
in a test with a program.

**For people.** [HoloPrograms](/guides/the-manual/testing/holo-programs.md) in the testing guide
describes the vision today, under a "Proposed, not implemented" banner. It becomes the reference
when Phase 1 ships. It teaches when to use a program and not a mock, and that a program runs only
while the suite records. It shows how to share one router, how to give each program a seed, and
how to override one request. It tells the author to record again after a change to a program.

[Writing mocks](/guides/the-manual/testing/writing-mocks.md),
[Recording and replaying](/guides/the-manual/testing/record-and-replay.md), and
[Troubleshooting](/guides/the-manual/testing/troubleshooting.md) each get a short section. The
last one lists the program errors by their text. Each export gets TSDoc with an example.

**For agents.** A coding agent learns the API from three places:

- **The skill.** `warp-drive-packages/memory-alpha/skills/holodeck/use-holoprograms-in-tests.md`
  has a row in the skills index: "Give a test an API with state, so that requests that depend on
  each other need no mock for each one". The draft is in the proof of concept.
- **`llms.txt`.** The skill, the guide page, and the API page each get an entry. The entry of the
  API page is the `@summary` of the module: "HoloPrograms: `createProgram`, `startProgram`,
  `updateProgram` and `Router`, which answer the requests of a Holodeck test from a per-test
  WarpDrive store while the suite records."
- **The error messages.** Each one names the fix and lists the valid names.

The measurement: a new agent gets the teaching text and one task, and cannot run code. A script then
runs its files against the proof of concept, with an acceptance test that the agent did not see. 57
of 57 agents pass in both modes. 9 of the 57 get no teaching text: each one repairs nine failing
tests from the failure output alone. So the pass rate did not select the API. The repeated wrong
guesses did: they caused `mintId`, `bodyResource`, `findRelated`, and three error messages. One
limit: the agents are three models of one vendor.

## Drawbacks

- A stale fixture stays valid. After a change to a program, the fixtures of a test that nobody ran
  locally still replay in CI. The `program` field helps a reviewer and does not remove the risk.
- Program code does not run in CI. A handler that throws passes CI while its old fixtures exist.
- A recorded delay adds to CI time.
- One more round trip for each program-served request in record mode. Replay has none.
- Two ways to count. A request number counts each request for a method and URL. An array behavior
  counts each program-served request for a method and pattern.
- An override keeps the body defect of a mock: the author passes the exact body string.
- Nothing removes a fixture directory that no test uses (issue #11170). A program that changes
  which requests a test makes leaves more of them.
- A fixture path writes `/` as `_`. So `api/p/a_b` and `api/p_a/b` share one fixture directory,
  and the second request replaces the fixture of the first. Holodeck has this defect today. A
  program makes it easier to reach, because an id can have a `_`.
- Only the status 204 works for a response with no content. The `Fetch` handler of core fails for
  a 205 response, and the browser rejects a 304.
- A program imitates a server. Until RFC B, nothing checks a handler against the real API.
- Core keeps the lid of a created record in a page-wide map from type and id. A test that creates
  a record in its application store and gets a program-assigned id must destroy that store at its
  end. If not, a later test that loads the same type and id gets the old lid. This is a core
  defect, outside this RFC.

## Alternatives

[Decisions and their evidence](#decisions-and-their-evidence) has the options that lost for each
decision. Two more alternatives:

- **Other API shapes.** The first draft of this RFC follows the vision: a function-only route and
  an `id` behavior. A fetch-style shape has a handler of the form `(request, ctx) => Response`.
  [The human DX report][human-dx] compares both with the selected shape.
- **Per-test mocks only, or fixture factories.** Both keep one mock for each request. A factory
  reduces the text, but the test still states each response and each body string.

Prior art:

- **[Mirage](https://miragejs.com/docs/main-concepts/route-handlers/).** The closest earlier design.
  This RFC takes its split between shared handlers and data for each situation. Mirage has its own
  data layer and intercepts the `fetch` and `XMLHttpRequest` calls of the page. A program uses the
  real store and intercepts nothing.
- **[MSW](https://mswjs.io/docs/best-practices/network-behavior-overrides).** Its initial handlers
  and runtime handlers map to shared handlers and overrides here. Issue #9627 asks what holodeck
  gives that MSW does not: holodeck does not intercept `fetch`, and it commits fixtures for each
  test, so a replayed suite does no setup work.
- **[WireMock](https://wiremock.org/docs/stateful-behaviour/).** It models state as named scenario
  states. This RFC models state as data in a store, because named states multiply with each
  combination that a test needs.
- **[Polly.js](https://netflix.github.io/pollyjs/), [VCR](https://github.com/vcr/vcr), and
  Playwright.** Record and replay with stored responses, as holodeck does today. The
  `routeFromHAR` of Playwright serves the first match for each identical request
  ([#32272](https://github.com/microsoft/playwright/issues/32272)). The request number of holodeck
  prevents that.

## Unresolved questions

The proof of concept settles the other questions of the earlier drafts. These need a maintainer.
Each one has its options and a recommendation.

1. **How core lists the resources of a cache, for Phase 3.** Today `store.peekAll(type)` does not
   list a new record of a schema that is not a legacy schema
   (`warp-drive-packages/core/src/store/-private/managers/record-array-manager.ts`), and
   `JSONAPICache.dump()` throws "Not Implemented"
   (`warp-drive-packages/json-api/src/-private/cache.ts`). Each option must list each resource,
   also a record with no id. (a) Implement `JSONAPICache.dump()` as a stream of resource objects.
   (b) Add a public iterator of resource keys to `store.cacheKeyManager`. (c) Make `store.peekAll`
   list new records of each schema. Recommendation: (a). The `Cache` interface already declares
   it, and SSR can use it. Resource objects are enough for a seed, so documents can come later.
2. **The default id that `serializeCache` gives.** The text above uses (a), and the maintainer
   confirms it or selects (b). (a) `<type>-<ordinal>`, such as `pet-1`. (b) A UUID computed from
   the type and the ordinal. Recommendation: (a). A test author reads it
   fast, and the `mintId` option covers an application that validates the format.
3. **Detection of a stale fixture.** (a) The manual practice in
   [The fixture contract](#the-fixture-contract). (b) A hash of the seed in `meta.json`, which a
   local command compares. Recommendation: (a) for this RFC. A hash of handler source is not
   reliable in the browser, and (b) can come later with no change to this design.
4. **Cache formats other than JSON:API.** (a) A seed and `updateProgram` take JSON:API resource
   objects only. (b) A seed takes the format of the cache of the program store. Recommendation:
   (a). One format keeps the context members and the fixtures the same for each application.
   With (a), the program store needs a cache that takes JSON:API resource objects, such as
   `JSONAPICache`. The application's store can have another cache, because it reads only the
   responses that the handlers write. No test proves this last statement.
5. **The scope of acceptance.** (a) Phases 0 to 3. (b) Phases 0 to 2, and Phase 3 becomes its own
   RFC with the core change. Recommendation: (a). Phase 3 follows the vision, a test proves its
   signature, and it blocks no other phase. With (a), the project accepts the design of Phase 3, and
   Phase 3 ships when question 1 has its answer. No other RFC waits for Phase 3: RFC B states that
   its relay does not need `serializeCache`. So (b) delays only a seed from `createRecord` calls.
6. **The reserved names, before RFC B is accepted.** (a) Reserve the five `never` members and the
   two other names now. (b) Reserve nothing until then. Recommendation: (a). The cost is five type
   members and two checks, and a later change breaks no program.

These are not goals of this RFC:

- A `QUERY` mock helper, which an override of a `QUERY` request needs.
- A streamed or non-JSON handler body.
- A record mode for one test or one program, and a mode that records only missing fixtures.
- A query of the program store with the query language of #11087.
- A core that runs in Node.

RFC B decides the design of safety protocols, the `id` and `patch` behaviors, relay configuration
and credentials, and generated programs.
