---
title: Recording Holodeck Mocks Against a Real API
description: Holodeck tests can record fixtures from a real API through a relay route that keeps credentials on the server, with safety protocols that validate and sanitize each response before it is committed.
warp-drive-rfc: 12
emberjs-rfc:
emberjs-pr:
emberjs-branch:
sync-hash:
stage: proposed
start-date: 2026-09-26T00:00:00.000Z
release-date:
release-versions:
teams:
  - data
prs:
  accepted:
project-link:
suite:
---

<!--
The number 12 is provisional. `main` holds 0001 to 0009. Open PRs #11598 and #11294 use 0010, and
#11205 (HoloPrograms) uses 0011. Check rfcs/ again at merge time and take the next unused number.
-->

# Recording Holodeck Mocks Against a Real API

## Summary

A holodeck test can record its fixtures from a real API. The test calls
`startRelay(this, { router })`. While the suite records, the holodeck server forwards each request
that no mock owns to one configured upstream. The credentials stay in the server process. The
safety protocol of the matching route validates the answer, and a sanitizer removes what must not
be committed. Holodeck then records the answer as a fixture. Safety protocols also validate the
requests and the responses of a program. A dynamic relay captures a scene from the real API as the
seed and the behaviors of a program. Replay, which CI runs, does not contact the upstream.

The HoloPrograms RFC (#11205, called RFC A below) reserves names for this RFC. This RFC defines
them:

- the `protocols`, `requestProtocol`, and `responseProtocol` members of `RouteHandler`;
- `SafetyProtocols.sanitize`;
- the `/__relay` route;
- the `id` and `patch` behaviors.

A proof of concept runs the design: branch `poc/holodeck-relay`. Ten decisions of this RFC each
have a measurement there. See [Proof of concept](#proof-of-concept).

## Motivation

A mock or a program imitates the API from memory. Nothing compares that imitation with the real
service. A recording from the real API has the real shape, but a raw recording is not safe to
commit:

- It can put tokens, cookies, and personal data in git.
- A recording session can reach a write endpoint by mistake.
- Nobody validated the response, so nobody can trust the fixture.

The vision in #9616 names the three parts that make a recording safe: safety protocols, static
relay, and dynamic relay. It leaves "Adding a Safety Protocol" as an empty code block. It does not
say where credentials live, which process sanitizes, or what a generated program looks like. RFC A
moved those questions here, so that programs can ship without them.

### What stays the same

- Fixtures, per-test scope, and replay. The record endpoint stays the only writer of fixtures.
- Mock helpers and programs. A relay answers only the requests that no mock owns.
- CI. A replayed suite makes no outbound request and needs no credentials.

## Detailed design

### Terminology

- **Record mode** and **replay mode**. A local run of a suite records, and a run with `CI=1`
  replays. See [Recording and replaying](/guides/the-manual/testing/record-and-replay.md).
- **Program-served request**, **override**, and **request number**. RFC A defines them.
- **Upstream**. The real API that a relay forwards to. The launch options of the server name it by
  origin.
- **Relay**. A test mode that answers a request from the upstream in record mode. A **static
  relay** records the sanitized answer. A **dynamic relay** also captures the scene as a program.
- **Scene**. The data that a test starts from, and what its requests do to that data.
- **Safety protocol**. A request schema, a response schema, or both, on a route handler. A schema
  implements [Standard Schema v1](https://standardschema.dev), an interface that Valibot, Zod,
  ArkType, and other libraries implement.
- **Sanitizer**. The `sanitize` function of a safety protocol. It changes the body of an upstream
  answer before holodeck uses it. It runs in no other situation.
- **Guarded request**. A request that matches a route whose handler has a `response` schema. A
  handler with named protocols guards its requests only if each protocol has one.
- **Method override header**. A header that an upstream can read the method from:
  `X-HTTP-Method-Override`, `Http-Method-Override`, `X-HTTP-Method`, or `X-Method-Override`.
- **Mutation**. A `POST`, `PUT`, `PATCH`, or `DELETE` request. A `POST` whose method override
  headers each hold `QUERY` is not a mutation, because WarpDrive teaches that form for a query with
  a long body. A request with another value in one of these headers is a mutation, whatever its
  method. The upstream decides which header it reads, so each header counts.
- **Request text**. The body of a request, as the test sent it.
- **Relay credential**. The value of a header in the launch options, the token of a value in the
  form `<scheme> <token>`, and the value of each parameter of a value in the form
  `<scheme> name="value", ...`. Holodeck removes the white space around a header value first.
- **Capture**. The file that a dynamic relay writes: a seed and a list of behaviors.

### Where things execute

| Piece | Runs in | Runs when |
| --- | --- | --- |
| `/__relay`: forward to the upstream with the configured headers | Holodeck server | A relayed request, in record mode |
| Route match, request schema, response schema | Browser | Each relayed or program-served request, in record mode |
| Sanitizer | Browser | Each relayed request, in record mode |
| Capture store, route handlers, behaviors | Browser | A dynamic relay, in record mode |
| `/__generate`: write the capture file | Holodeck server | A dynamic relay, after each request |
| Fixture write | Holodeck server | The record endpoint, as today |
| Fixture read from disk | Holodeck server | Each request, in both modes, as today |

```
record mode                                       replay mode
  startRelay(this, { router })                      startRelay(this, { router })
  store.request(GET /api/users/1)                   store.request(GET /api/users/1)
    no mock owns request #0                           no mock owns request #0
    the router matches GET /api/users/:id             nothing runs
    the request schema validates the body
    POST /__relay → upstream GET /api/users/1
    the response schema validates the answer
    sanitize() changes it
    the server writes fixture #0
    GET /api/users/1?__xTestId=…                      GET /api/users/1?__xTestId=…
    the server answers from disk                      the server answers from disk
```

This split is the trust boundary. The server holds the credentials and applies the
[server rules](#server-rules). The holodeck client on the test page applies the safety protocol.
The server cannot verify that a body passed a protocol. The protocol therefore protects against a
mistake, and not against hostile code on the test page.

Ownership follows the override rules of RFC A. A relay is the started program of its test. A mock
owns request `n` to a method and URL when the test declared more than `n` mocks for them. The
relay owns each other request. A test starts one program or one relay.

### Entry point

`@warp-drive/holodeck/relay` exports `startRelay`, `protocol`, `fromCapture`, and the types
`SafetyProtocols`, `StandardSchemaV1`, `RelayOptions`, `CaptureOptions`, and `Capture`.
`Router` and `RouteHandler` stay in `@warp-drive/holodeck/program`. Holodeck has no dependency on
a schema library. The application installs the one that it uses.

### Safety protocols

```ts
import type { ObjectValue } from '@warp-drive/core/types/json/raw';

// Copied from the Standard Schema v1 specification, as the specification invites.
export interface StandardSchemaV1<Input = unknown, Output = Input> {
  readonly '~standard': {
    readonly version: 1;
    readonly vendor: string;
    readonly validate: (value: unknown) => StandardResult<Output> | Promise<StandardResult<Output>>;
    readonly types?: { readonly input: Input; readonly output: Output } | undefined;
  };
}
export type StandardResult<Output> =
  | { readonly value: Output; readonly issues?: undefined }
  | { readonly issues: ReadonlyArray<StandardIssue> };
export interface StandardIssue {
  readonly message: string;
  readonly path?: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }> | undefined;
}

export interface SafetyProtocols<Body = unknown> {
  request?: StandardSchemaV1;
  response?: StandardSchemaV1<unknown, Body>;
  sanitize?: (body: Body, request: Request) => ObjectValue | Promise<ObjectValue>;
}

// Returns its argument. TypeScript then infers the `body` type of `sanitize` from `response`.
export function protocol<Body>(protocols: SafetyProtocols<Body>): SafetyProtocols<Body>;

// RFC A declares RouteHandler. This RFC types the three reserved members.
export interface RouteHandler<P extends string = string> {
  request?(ctx: ProgramContext<P>, request: Request): HandlerResult | Promise<HandlerResult>;
  protocols?: SafetyProtocols<any> | Record<string, SafetyProtocols<any>>;
  requestProtocol?: (request: Request) => string;
  responseProtocol?: (request: Request, response: { status: number; headers: Headers; body: unknown }) => string;
}
```

This RFC makes `request` optional. RFC A keeps it required and names this change (see
[Unresolved questions](#unresolved-questions), item 1). A static relay reads the protocols of a
handler and does not call `request`. A program and a dynamic relay fail a request with a message
when its handler has no `request` function.

```ts
// tests/holodeck/handlers/user.ts
import type { RouteHandler } from '@warp-drive/holodeck/program';
import { protocol } from '@warp-drive/holodeck/relay';
import * as v from 'valibot';

const user = v.object({
  data: v.object({
    type: v.literal('user'),
    id: v.string(),
    attributes: v.object({ firstName: v.string(), lastName: v.string(), email: v.string() }),
  }),
});

export const GET: RouteHandler<'/api/users/:id'> = {
  request(ctx) {
    return { body: { data: ctx.find('user', ctx.params.id) } };
  },
  protocols: protocol({
    response: user,
    sanitize(body) {
      body.data.attributes.email = `user-${body.data.id}@example.com`;
      return body;
    },
  }),
};

// tests/holodeck/router.ts
import { Router } from '@warp-drive/holodeck/program';
import { GET } from './handlers/user';

export const router = new Router((r) => {
  r.GET('/api/users/:id', GET);
});
```

`protocols` is one `SafetyProtocols`, or a record of named ones for an endpoint with more than one
shape. With a record, the selectors return a name for each request:

```ts
protocols: {
  found: protocol({ response: user, sanitize }),
  missing: protocol({ response: errors }),
},
responseProtocol: (request, response) => (response.status === 404 ? 'missing' : 'found'),
```

For a relayed response, `response.headers` holds `Content-Type` only.

Holodeck checks a handler when a router method receives it. For a handler that a function
returns, the check runs when that function first returns it. A failed check throws an error that
names the route:

- A record of protocols needs `responseProtocol`.
- A record needs `requestProtocol` only if one of its protocols has a `request` schema.
- The names `request`, `response`, and `sanitize` are not protocol names.
- `protocols` is an object with one member at least. A `request` and a `response` each have a
  `~standard` member with a `validate` function. `sanitize` and each selector are functions.
- A selector needs a record of protocols. With one protocol or with none, it never runs.

When a protocol runs:

| Request | `request` schema | `response` schema | `sanitize` |
| --- | --- | --- | --- |
| Program-served, in record mode | On the parsed body, before the handler | On the body that the handler returns | Never |
| Relayed, in record mode | On the parsed body, before the upstream | On the upstream body. Its output value replaces the body | After the schema, before the fixture |
| Dynamic relay | As relayed | As relayed for the upstream answer, then as program-served for the handler body | As relayed |
| Answered by a mock helper | Never | Never | Never |
| Answered by an `error` behavior | On the parsed body | Never | Never |
| Each request, in replay mode | Never | Never | Never |

When a schema returns issues, the request of the application rejects with an error, and holodeck
records nothing. The error prints the path and the message of each issue, and no other part of it.
A bad request does not reach the upstream, and a bad response does not reach a fixture.

Some libraries put the received value in the message, also a part of it or the value after a
transform such as a trim. Holodeck therefore replaces the value at the path of the issue, and each
quoted part of it, with `<value>`. The value can be inside a JSON string that the schema parses, so
the nearest string on the path counts as well. A path key that is not a plain name, such as the key
of a record, is data, and the path prints `<key>` in its place.

A selector that returns a name that is not one of its protocols fails the request in the same way,
`undefined` included. An empty body, or one of white space only, is `null` for a schema.
Validation can be asynchronous. `sanitize` returns a JSON object or `null`. For another value, the
request fails with a message that names the route.

Three rules follow from measurements in the proof of concept:

- **The output value of a `response` schema replaces a relayed body.** A schema that lists the
  allowed members then removes each other member. A transform in the schema sanitizes. The library
  decides what the output holds: an ArkType `type` keeps a member that it does not list, unless
  the schema says `"+": "delete"`. See
  [Decision 1](#decision-1-the-output-value-of-a-response-schema).
- **The output value does not replace a body that a route handler built.** The schema only checks
  that body. This is the rule of the vision: a transform is active only for a response of the real
  API.
- **A `request` schema does not change a request.** Holodeck ignores its output value.

A mock helper is an override. Its author states the exact response, so no protocol checks it.

Replay mode runs no protocol, so CI does not find a fixture that fails a protocol today. The
record run is the check, and the fixture on disk is the checked result.

### Static relay

The server learns the upstream from its launch options, in the launch file that
[Server setup](/guides/the-manual/testing/server-setup.md) describes. The credentials come from the
environment of the process that launches holodeck.

```js
// diagnostic.js
await holodeck.launchProgram({
  port: options.port + 1,
  relay: process.env.API_TOKEN
    ? { target: 'https://api.example.com', headers: { Authorization: `Bearer ${process.env.API_TOKEN}` } }
    : undefined,
});
```

| Option | Rule |
| --- | --- |
| `target` | An absolute `http` or `https` origin, with no path, query, or credentials. |
| `headers` | Header values that the server adds to each forwarded request. Each value is a string. |
| `allowMutations` | `true` lets the server forward a mutation, for each test of the launch. The default is `false`. |
| `origins` | More page origins that can use the relay. See the server rules. |

The options cross to the server worker as data, so no option is a function. `launchProgram` rejects
each other key of `relay` before the worker starts. It rejects a header value that is not a string
or not a valid HTTP header value, such as a value with a line break inside it. No launch message
prints the value of `target`, of a header, or of `origins`, or a part of one, because a developer
can put a credential in each of them. The launch banner prints the header names and `[redacted]` in
place of each value.

```ts
export interface RelayOptions {
  router: Router;
  allowUnguarded?: boolean;
  capture?: CaptureOptions; // dynamic relay, below
}

export function startRelay(context: object, options: RelayOptions): void;
```

`startRelay` is synchronous and starts nothing, in either mode. It throws in these cases:

- The context has no test id.
- The test already started a program or a relay.
- The test already issued a request.
- `options.router` is not a `Router`, or `options.capture` is malformed.

In record mode, the relay does these steps for each request that no mock owns:

1. It matches the request against the router and loads the handler for its protocols.
2. It validates the request body. On a failure, nothing goes to the upstream.
3. It refuses a request that is not guarded, unless the test passed `allowUnguarded: true`. Nothing
   goes to the upstream. See [Decision 2](#decision-2-a-request-with-no-guard).
4. It sends `{ method, url, headers, body }` to `/__relay`, where `url` is the path and the
   query, and `body` is the request text or `null`. The server answers with
   `{ status, statusText, headers, body }`. `statusText` is the standard text of the status, and
   `headers` holds the media type of `Content-Type` only.
5. It validates and sanitizes the answer, and sends the fixture to the record endpoint.

#### Server rules

The server applies these rules. No option turns a rule off. `allowMutations` widens a rule, and
`origins` narrows one.

- **One upstream.** The server resolves the URL against `target` and forwards only if the origin is
  the same. It follows a redirect only inside the target, only for `GET` and `HEAD`, only to a URL
  with no user info, and at most 5 times. The configured headers do not go to another origin.
- **Local pages.** On a server with a relay, the server answers `/__relay`, `/__generate`, and
  the record endpoint only for a local page. A page is local when its host is `localhost`,
  `127.0.0.1`, `[::1]`, a name that ends in `.localhost`, or the `hostname` launch option of
  holodeck. With `relay.origins`, the list is the whole rule: a page of another local server, such
  as the dev server of another project, is refused. A request with no `Origin` header passes. See
  [Decision 8](#decision-8-which-page-can-use-the-relay).
- **Mutations.** The server refuses a mutation, unless `allowMutations` is `true`. It forwards
  `GET`, `HEAD`, `QUERY`, and the four mutation methods, and no other method.
- **Request headers.** The server does not forward `Cookie`, `Origin`, `Referer`, `Host`, a
  hop-by-hop header, a header that `Connection` names, `Proxy-Connection`, `Forwarded`, or an
  `X-Forwarded-*` header. A configured header replaces a header of the same name from the test.
- **Response headers.** The answer keeps the media type of `Content-Type`, with no parameter. The
  server drops each other upstream header, so a `Set-Cookie` header or a rate-limit header reaches
  neither the browser nor a fixture. The answer and the fixture hold the standard text of the
  status, and not the reason phrase of the upstream: that phrase is free text that no protocol sees.
- **JSON only.** The server refuses a body whose `Content-Type` is not a JSON type. An empty body
  passes. Holodeck stores JSON bodies only.
- **Rejected credentials.** When `headers` is not empty and the upstream answers 401, the server
  refuses the answer. A recorded 401 would replace a good fixture with a refusal.
- **No credential in a file.** While a relay is configured, the server refuses a fixture or a
  capture whose text contains a relay credential of 8 or more characters, in each field of
  `meta.json` and in the body. The match is literal, and it also finds the form that JSON escapes.
  It does not find another encoded form.
- **No upstream text in a message.** A refusal names the request, the status, and the media type. It
  does not print a `Content-Type` parameter, a `Location`, or the error text of `fetch`, because
  each one can hold data of the upstream. Each refusal of a relay route also replaces a relay
  credential in its text with `[redacted]`. The browser prints the path of a refused fixture without
  its query.
- **Capture files are data.** `/__generate` writes JSON only. Each behavior entry needs a method
  of a program, a string `route`, and an array `each`.
- **CORS.** The server accepts the method override headers from the browser.

A refusal is a JSON:API error document, `{ errors: [{ status, code, title, detail }] }`, with one
of these codes. An upstream answer is always inside a `200` response, so an upstream status and a
refusal do not look the same.

| Code | Status | Cause |
| --- | --- | --- |
| `RELAY_NOT_CONFIGURED` | 400 | The server has no `relay` |
| `RELAY_BAD_REQUEST` | 400 | A method that the relay does not forward, or a request with no `url` |
| `RELAY_ORIGIN_REFUSED` | 403 | The page is not local, or not in `relay.origins` when it is set |
| `RELAY_TARGET_REFUSED` | 400 | The URL has another origin than `target` |
| `RELAY_MUTATION_REFUSED` | 405 | A mutation, and `allowMutations` is not `true` |
| `RELAY_REDIRECT_REFUSED` | 502 | A redirect that the server does not follow, or a `Location` that is not a URL or that has user info |
| `RELAY_BODY_NOT_JSON` | 502 | The upstream body is not JSON |
| `RELAY_UPSTREAM_UNAUTHORIZED` | 502 | The upstream answered 401 to the configured headers |
| `RELAY_UPSTREAM_UNREACHABLE` | 502 | No answer from the upstream |
| `RELAY_SECRET_IN_FIXTURE` | 422 | A fixture or a capture contains a relay credential |
| `RELAY_BAD_CAPTURE` | 400 | A capture name that `CaptureOptions.name` does not allow, or a capture of a wrong shape |
| `RELAY_CAPTURE_OWNED` | 409 | A capture name that another test of this server run already wrote |

Each refusal fails the request of the application with the message of the server, and holodeck
records nothing. The exception is `RELAY_NOT_CONFIGURED`: the relay test then reads its committed
fixtures, as it does in replay mode. Holodeck prints one note for the page. A dynamic relay then
writes no capture. With this rule, a developer with no credentials can run the suite. See
[Decision 6](#decision-6-a-relay-test-on-a-server-with-no-relay).

Each local run of a relay test contacts the upstream while the launch has a `relay`. After the
upstream changes, run the suite locally with the credentials, commit the `.mock-cache`
difference, and confirm with `CI=1 pnpm test`.

### Dynamic relay

```ts
export interface CaptureOptions {
  /**
   * The file name of the capture: 1 to 100 lower-case letters, digits, and hyphens. The first
   * character is a letter or a digit.
   */
  name: string;
  /** Returns a new store with the schemas of the application. */
  store: () => Store;
}
```

With `capture`, the relay is a program whose store the upstream fills. The store starts empty.
One test owns a capture name. The server keeps the owner of each name while it runs, and it refuses
a second test that writes the same name, also from another page of a split run. For each request,
the relay first gets the validated and sanitized answer of the upstream, as a static relay does.
The resources of an answer are the `data` and the `included` members of a JSON:API document.
Then:

- **Before the first mutation**, each resource that the store does not have goes into the capture
  store, as the test first read it. The seed holds it in that form. A later read that changes a
  stored resource gets a `patch` with the changed members, so a program from the capture answers
  each read with the state of its moment.
- **From the first mutation on**, the seed is closed. Each answer becomes behaviors for its
  request. For a mutation, the `patch` holds each resource of the answer with each of its members,
  and the `id` holds the id of each new resource, for each type. For a read, the `patch` holds
  each resource that is new, and the changed members of each resource that the store has. A read
  gets no `id`.
- **An upstream answer with status 400 or more** becomes an `error` behavior for its request, with
  the status and the sanitized body. A refusal of the server is not an answer: it fails the
  request.

With no mutation, the seed is each resource that the test read, as the test first read it.

The capture store holds what the schemas of the application have, as each program store does. An
upstream resource with an attribute or a relationship that the schema does not have fails the
request, and the message names the member. The fix is in the safety protocol: remove the member in
the `response` schema or in `sanitize`. The `meta` and the `links` of a resource are free objects
in RFC A, so only the safety protocol guards them. See
[Decision 10](#decision-10-a-member-that-the-capture-store-has-no-schema-for).

Then the route handler builds the response from the capture store, as for a program. Its
`response` schema checks that response, and holodeck records it with `source: "relay"`. The test
therefore runs against what the program will answer, while the real API is there to compare with.
See [Decision 5](#decision-5-what-a-dynamic-relay-records).

A scene with a mutation needs `relay.allowMutations: true`, and therefore an upstream whose data
the team can lose.

RFC A reserves two behaviors for this RFC. They are data, so a capture can hold them:

```ts
export interface Behavior {
  // RFC A: requestDelay, responseDelay, error, after

  /** The ids that `ctx.mintId` returns for this request, in the order of its calls. */
  id?: string | string[] | Record<string, string | string[]>;
  /** What the upstream answered for this request, as resources. */
  patch?: Seed;
}
```

- `id`. `ctx.mintId(type)` returns the scripted ids first, then its usual next id. One id or a
  list applies to each type. A record gives the ids of each type, such as
  `{ user: '3', pet: ['7', '8'] }`. A capture writes the record, so a handler that mints the id of
  another type first still gets the ids of the upstream.
- `patch`. For this request the patch wins over the route handler. For a read, holodeck writes the
  patch to the program store before the handler runs. For a mutation, it writes the patch after each
  `ctx.push` of the handler, and when the handler returns. A captured mutation has each member of
  the answer in its patch, so a member that the handler writes and the upstream keeps gets the value
  of the upstream.
- A patch is a write of RFC A, as `ctx.push` is. It changes only the members that it names, and a
  member that the schema does not have fails the request.
- An `id` that is not a string, a list of strings, or a record of them, and a `patch` that is not
  an array of resource objects, each throw when the program boots.

A route handler needs no change to work with them, if it answers a mutation from the store after
its `ctx.push`, as RFC A teaches. A handler that answers a mutation with no write returns what the
store held before the patch. A dynamic relay fails a request whose handler has no `request`
function before it sends the request to the upstream. See
[Decision 7](#decision-7-the-id-and-patch-behaviors).

After each request, the relay sends `{ name, capture }` to a new server route, `/__generate`. The
server writes `holodeck/generated/<name>.json` in the directory that holds `.mock-cache`. A capture
is source that the test application imports, so it is not a fixture.

```ts
export interface Capture {
  seed: Seed;
  behaviors: { method: ProgramMethod; route: string; each: Behavior[] }[];
}

export function fromCapture(load: () => unknown): {
  seed: () => Promise<Seed>;
  behaviors: (r: BehaviorMap) => void;
};
```

`route` is a route pattern of the router. `each` is an array behavior of RFC A: `each[n]` applies
to program-served request `n` of the test on that route. A request with no behavior has `{}`, and
a route with no behavior has no entry.

`fromCapture` turns the file into the `seed` and the `behaviors` of a program. `load` returns the
capture, or a module whose `default` is the capture. The file loads only when a test boots the
program in record mode. A file that is not a capture fails that test with a message. `fromCapture`
depends on the boot order that RFC A states: boot awaits the seed, then runs the `behaviors`
callback.

```ts
// 1. tests/integration/users-test.ts: record the scene against the real API.
//    This run writes holodeck/generated/users-scene.json.
test('creates a user', async function (assert) {
  startRelay(this, { router, capture: { name: 'users-scene', store: () => createStore() } });
  // two reads and one create
});

// 2. Commit the capture. Then define the program in tests/holodeck/programs.ts.
export const usersScene = createProgram({
  name: 'users scene',
  store: () => createStore(),
  router,
  ...fromCapture(() => import('../../holodeck/generated/users-scene.json')),
});

// 3. In the test, start the program in place of the relay.
test('creates a user', async function (assert) {
  startProgram(this, usersScene);
  // the same requests, with no upstream
});
```

```json
{
  "seed": [
    { "type": "user", "id": "1", "attributes": { "firstName": "Chris", "lastName": "Thoburn", "email": "user-1@example.com" } },
    { "type": "user", "id": "2", "attributes": { "firstName": "Wesley", "lastName": "Thoburn", "email": "user-2@example.com" } }
  ],
  "behaviors": [
    {
      "method": "POST",
      "route": "/api/users",
      "each": [
        { "id": "3", "patch": [{ "type": "user", "id": "3", "attributes": { "firstName": "Rey", "lastName": "Skybarker", "email": "user-3@example.com" } }] }
      ]
    }
  ]
}
```

To check a capture, run the test locally after step 3 and read `git diff .mock-cache`. The body
files do not change. Each `meta.json` has `program` in place of `source`, and it gains the request
text. A body that changes shows a route handler that does not answer as the real API answers.

Limits:

- A capture reads JSON:API documents. An API with another format needs a hand-written seed.
- A removal gives no patch. The route handler removes the resource.
- A bundler resolves the `import()` of step 2 at build time. Do step 1 first.

### The fixture contract

A relayed fixture has the layout, the file names, and the body encoding of each other fixture.
Three things differ:

- Its `meta.json` has `source: "relay"`, and no `program` member. Its data came from a real API,
  directly or through the capture store. `git grep -l '"source":"relay"'` finds each such fixture.
- It keeps one response header, `Content-Type`, next to the headers that the server computes. A
  fixture holds no request header, as today.
- It does not store the request text. The name of the fixture file holds the MD5 of that text, and
  replay needs no more. See [Decision 4](#decision-4-the-request-text).

The URL of the request is in the fixture path and in `meta.json`. Do not put a secret or personal
data in the URL of a relayed request.

A program fixture stores the request text, as today. After the change from a relay to a program,
the request text of the test is therefore in git. Use an account that the team can lose for a test
that sends a password.

### Error messages

```
Holodeck: GET /api/users/1 has no safety protocol in this relay, so nothing was sent to the
upstream. Add `protocols` with a `response` schema to the route handler for GET /api/users/:id, or
pass `allowUnguarded: true` to startRelay.

Holodeck: the response to GET /api/users (status 200) failed its safety protocol and was not
recorded.
  data.0.type: Invalid key: Expected "type" but received undefined

Holodeck: The relay refused PATCH /api/users/2 because it is a mutation. Launch the server with
`relay.allowMutations: true` to record mutations against the upstream.

Holodeck: The upstream answered GET /api/users/1 with status 401, so the value of a relay header
is wrong or expired (authorization). Nothing was recorded. Correct `relay.headers` and launch the
server again.
```

When no route matches, the first message names the request and says to add a route for it. On a
server with no `relay`, holodeck prints this note once for the page:

```
Holodeck: the server was launched without `relay`, so each test that starts a relay reads its
committed fixtures.
```

### Phased delivery

Each phase ships alone and ends in a gate. The proof of concept passes each gate.

**Phase 1. Safety protocols.** The copied Standard Schema interface, `SafetyProtocols`,
`protocol`, the three `RouteHandler` members, the optional `request`, the rules for named
protocols, and validation of program-served requests and responses. Needs RFC A Phase 1.

Gate: a program-served request with a body that its `request` schema rejects fails, and holodeck
records nothing. A handler body that its `response` schema rejects fails, and holodeck records
nothing. `sanitize` does not run, and the output value of the schema does not replace the handler
body. A handler with a record of protocols and no `responseProtocol` fails. The same tests replay
under `CI=1` and no schema runs.

**Phase 2. Static relay.** The `relay` launch option, `/__relay`, `startRelay`, the server rules,
and the fixture contract. Needs Phase 1.

Gate: against an upstream that the test harness runs locally, a relayed `GET` records a sanitized
fixture and replays under `CI=1` with the upstream stopped. No upstream header except
`Content-Type`, no relay credential, and no unsanitized body is in a file under `.mock-cache`. The
server refuses a `PATCH` without `allowMutations` and records it with the option. A request that
is not guarded fails with its message and sends nothing to the upstream. The server refuses a page
of another origin.

**Phase 3. Dynamic relay.** `CaptureOptions`, the capture store, the `id` and `patch` behaviors,
`/__generate`, and `fromCapture`. Needs Phase 2 and the behaviors of RFC A Phase 2. It does not
need `serializeCache`, which is Phase 3 of RFC A.

Gate: with `allowMutations`, a test relays two reads and one create against the local upstream.
The capture has both read resources in the seed and one `id` behavior. A second test starts the
program from the capture, with no upstream, and records the same response bodies byte for byte.

### Changes from the vision

- The server holds the credentials. The vision does not say where they live.
- Schemas implement Standard Schema v1. The vision has a Valibot dependency.
- The mutation rule is data (`allowMutations`). The vision has an `isMutationRequest` hook.
- A request with no safety protocol fails. The vision does not have this rule.
- A protocol has a `sanitize` function next to its schemas, so that a schema with no transform can
  still sanitize. A transform of a `response` schema sanitizes too, as in the vision.
- A `patch` needs no call in the handler. The vision has `commitDesiredPatch()`.
- An `id` behavior can hold a list. The vision gives an id only for one new record.
- A generated program is a JSON file. The vision does not give its format.
- New rules: local pages, JSON only, rejected credentials, no credential in a file, and no request
  text in a relayed fixture.

[Alternatives](#alternatives) gives the reason for each.

### Proof of concept

Branch `poc/holodeck-relay` holds the design on top of the proof of concept of RFC A (#11644). It
is not a candidate for merge.

- `tests/holodeck-relay` runs the real holodeck server and the built holodeck client in Node. The
  upstream is a local JSON:API server that needs a bearer token, and that leaks headers and
  personal data. The tests cover each gate above and each server rule.
- The threat-model test reads each byte that a commit of `.mock-cache` adds. It finds no upstream
  header except `Content-Type`, no credential, and no unsanitized value. A control test proves that
  the scan can fail.
- Valibot, Zod, and ArkType pass the same tests through the copied interface, at run time and at
  type level. The ArkType schemas of these tests say `"+": "delete"`.
- An adversarial review by five agents, one of them on the threat model only, attacked the text
  and the branch. A second round attacked the fixes. Each finding that a run proved has a test in
  `tests/holodeck-relay/tests/adversarial.test.mjs` or in a `review-*.test.mjs` file of that folder.
- Two test applications run the relay in Chrome, in record mode and in replay mode.
- `tests/holodeck-relay/EVIDENCE.md` holds the measurements that [Alternatives](#alternatives)
  cites. `pnpm evidence` writes it.

### Ecosystem implications

- No lint rule and no deprecation. Holodeck checks each protocol at run time, with a message.
- The holodeck server makes an outbound request only to the configured `target`, and only while a
  relay test records.
- Each test framework works, as for programs.

## How we teach this

The "VCR Style" page of the vision becomes a guide page, "Recording against a real API", in the
[Testing section](/guides/the-manual/testing/index.md) of the manual. It teaches, in this order:

1. Put the upstream and its credentials in `launchProgram` from environment variables. Do not
   commit them. Set the variables only for a recording session.
2. Guard each route that you relay with a protocol. List only the members that the application
   uses, and add a sanitizer for personal data.
3. Start the test with `startRelay(this, { router })`. Read the `.mock-cache` difference before
   you commit it.
4. Leave `allowMutations` off, unless the team can lose the data of the upstream.
5. Turn a recorded scene into a program with `capture` and `fromCapture`.

The [server setup page](/guides/the-manual/testing/server-setup.md) gets the `relay` option. The
[troubleshooting page](/guides/the-manual/testing/troubleshooting.md) gets the messages above,
indexed by their text. The [HoloPrograms page](/guides/the-manual/testing/holo-programs.md) links
to the new page for safety protocols and recording. The holodeck skills index gets a row for a
skill that covers three tasks: guard a route, relay a test, and review the fixture difference.

## Drawbacks

- Secrets are one mistake away from git. The sanitizer is the code of the author. The server check
  finds a relay credential in its literal form, and no other secret. The `.mock-cache` difference
  is the last defense.
- The server cannot verify that a body passed a protocol. Code on the test page that calls
  `/__relay` or the record endpoint directly goes around the protocol.
- A schema library decides what its output value holds. ArkType keeps unlisted members unless the
  schema says `"+": "delete"`. The guide must say this.
- A schema library can put a received value in the message of an issue. Holodeck removes the value
  at the path of the issue. A message that quotes another part of the body keeps it. The message
  goes to the test output, and not to a fixture.
- The mutation gate reads the method and the four method override headers. A `GET` that changes
  data passes it. A `POST` with the `QUERY` override header passes it, also when the upstream
  ignores the header. An upstream that reads the method from a header with another name, or from
  the body, gets a mutation that the gate did not see.
- Without `relay.origins`, each local page can use the relay, also a page of the dev server of
  another project. The default keeps a new setup simple. The guide tells a team to set
  `relay.origins` to the origin of its test page.
- The holodeck server listens on `localhost` by default. A launch with another `hostname` lets
  each process on that network use the relay, because a request with no `Origin` header passes.
- A sanitizer can change a value that a test or a relationship depends on. Nothing checks this.
- `allowMutations` applies to each test of a launch, and not to one test or one route.
- A live API makes brittle tests. Values change between recordings, and a new recording changes
  fixtures unless the upstream serves a controlled dataset.
- The server gets an outbound route. A recording session needs network access and can reach a rate
  limit.
- A route has two sources of a fixture, a program or a relay. The author selects one.
- A capture is source that nobody wrote. It needs review, as each generated file does.

## Alternatives

### Decisions that the proof of concept measured

Each table is a measurement from `tests/holodeck-relay/EVIDENCE.md`. "A" is the selected option.

#### Decision 1. The output value of a `response` schema

The upstream answers with `firstName`, `lastName`, `email`, `passwordHash`, `ssn`, and
`lastLoginAt`. Each schema lists the first three. The route has no sanitizer.

| Schema | A. The output replaces the relayed body | B. The schema validates only |
| --- | --- | --- |
| Valibot `object`, Zod `object` | `passwordHash`, `ssn`, `lastLoginAt` are not in the fixture | All three are in the fixture |
| ArkType `type` | All three are in the fixture | All three are in the fixture |
| ArkType `type` with `"+": "delete"` | None is in the fixture | All three are in the fixture |
| Valibot `strictObject`, Zod `strictObject` | The request fails. No fixture | The request fails. No fixture |
| `object` with a transform on `email` | The real `email` is not in the fixture | The real `email` is in the fixture |

Option B makes a transform do nothing, with no error. Option A is the safer default, so it applies
to a relayed body. For a body that a route handler built, the output value would remove each
member that the schema does not list, such as `relationships`. There the schema validates only.

#### Decision 2. A request with no guard

The test relays `GET /api/users/1` with a router that has no route for it.

| Default | Requests that the upstream received | Fixture | Real `email`, `passwordHash`, `ssn` in the fixture |
| --- | --- | --- | --- |
| A. The request fails | 0 | None | - |
| B. The relay records the answer | 1 | Written | All three |

The message of option A names both fixes. `allowUnguarded: true` selects option B for one test.

#### Decision 3. The format of the generated program

A dynamic relay captures two reads and one create. A second test starts a program from the capture.

| Format | Bodies that differ from the recording | `oxfmt --check` on the file | Loads of the capture in replay mode | Manual steps |
| --- | --- | --- | --- | --- |
| A. One JSON file and `fromCapture` | 0 of 3 | Passes | 0 | None |
| B. One generated TypeScript module | 0 of 3 | Fails | Each time the test file loads | None |
| C. The console | No file to start a program from | - | - | Copy 45 lines from the log |

A JSON file is data: `git diff` shows a new recording, and the file loads only when a program
boots. A module needs a static import, so its seed loads with each test file. TypeScript accepts
`fromCapture(() => import('./users-scene.json'))` with no cast.

#### Decision 4. The request text

The test sends a `PATCH` with a password in the body. The name of a fixture file holds the MD5 of
the request text, and replay does not read the stored text.

| Option | Password in the fixture | Replay finds the fixture |
| --- | --- | --- |
| A. A relayed fixture stores no request text | No | Yes |
| B. Store the request text, as each other fixture does | Yes | Yes |
| C. A `sanitizeRequest` hook changes the text | No | No: the server has no fixture for the request, and answers 400 |

Option C breaks replay, because the application still sends the original text. The MD5 of a short
text can be guessed, so the guide still says to keep a real password out of a relayed test.

#### Decision 5. What a dynamic relay records

The upstream answers a list with a `meta.total` member, and the protocol keeps it. The route
handler returns `{ data: ctx.findAll('user') }`, with no `meta`.

| The dynamic relay records | `meta.total` in the capture run | Program records the same body | A test that reads `meta.total` fails |
| --- | --- | --- | --- |
| A. The response that the route handler builds | No | Yes | In the capture run, with the upstream there to compare with |
| B. The sanitized answer of the upstream | Yes | No | After the change to `startProgram` |

Option A is the rule of the vision: "Responses are generated from this store using the configured
route handlers."

#### Decision 6. A relay test on a server with no relay

A local run records. One developer records a relay test and commits the fixtures. A second
developer has no credentials, so that server has no `relay`.

| Option | Requests that pass for the second developer | Requests to the upstream | Fixtures unchanged |
| --- | --- | --- | --- |
| A. The test reads its committed fixtures | 2 of 2 | 0 | Yes |
| B. Each relayed request fails | 0 of 2 | 0 | Yes |

With option A, the launch option decides who records from the real API.

#### Decision 7. The `id` and `patch` behaviors

The route handlers of this experiment are those of a hand-written program. Each cell shows if the
response of the handler is the same as the sanitized answer of the upstream.

| Holodeck writes the patch | A create. The upstream adds `email` | An update. The upstream trims `firstName` | An update. The handler writes `email`, and the upstream keeps it | A create. The handler answers 409 for an id that exists | A read after a mutation, of a user that the test did not read before |
| --- | --- | --- | --- | --- | --- |
| A. For a read, before the handler. For a mutation, after each `ctx.push` and when the handler returns | Yes | Yes | Yes | Yes | Yes |
| B. After each `ctx.push` of the handler, and when it returns | Yes | Yes | Yes | Yes | No |
| C. Before the handler runs | Yes | No | No | No | Yes |
| D. After the handler returns | No | No | No | No | No |

The adversarial review found the read case. A read does not write, so with option B its handler
reads the store before the patch arrives, and records a 404 for a user that the upstream has.

The review also found the case of a member that the upstream keeps. The patch must then hold that
member, although it did not change. The capture uses the timing of option A in both rows.

| The patch of a mutation holds | A create. The upstream adds `email` | An update. The upstream trims `firstName` | An update. The handler writes `email`, and the upstream keeps it |
| --- | --- | --- | --- |
| A. Each member of the answer | Yes | Yes | Yes |
| B. Each member that differs from the store before the handler runs | Yes | Yes | No |

The vision lets the handler call `commitDesiredPatch()`. RFC A removed that member, so that a
shared handler needs no line for a generated program. Option A gives the same result with no call.

A test reads user 1, then creates two users in one request. The upstream gives the ids 3 and 4.

| The capture takes | `id` behavior | Ids in the recorded response |
| --- | --- | --- |
| A. The id of each new resource, for each type | `{"user":["3","4"]}` | 3, 4 |
| B. An id only for one new resource, as in the vision | None | None: `mintId` gives 2 and 3, and the response fails its protocol |

#### Decision 8. Which page can use the relay

The relay adds the credentials to each request that it forwards. The CORS policy of the mock
server lets a page of each origin read a response. A page of `https://evil.example`, open in the
browser of the developer while the server runs, sends `POST /__relay` for `GET /api/users/1`.

| Option | Status for that page | Requests that the upstream received | Real `email` in the answer | Status for a page on `https://localhost:4200` |
| --- | --- | --- | --- | --- |
| A. The relay answers a local page only | 403 | 0 | No | 200 |
| B. The relay answers each page, as the mock routes do | 200 | 1 | Yes | 200 |

With `relay.origins`, the list is the whole rule. A page of `https://localhost:3999`, such as the
dev server of another project, then gets 403, and the upstream receives 0 requests. Without the
option, that page gets 200 and the real email, because it is local.

The server reads the `Origin` header, which a browser sends with each `POST`. The server answers
a request with no `Origin`. Such a request comes from a process that can reach the server, and
holodeck listens on `localhost` by default.

#### Decision 9. A `POST` with a method override header

WarpDrive teaches a query with a long body as a `POST` with `X-HTTP-Method-Override: QUERY`. The
upstream of this experiment ignores the header. Each row sends a query with the header, a
`DELETE`, and a create with the header.

| Rule | `allowMutations` | The query | The `DELETE` | The create with the header |
| --- | --- | --- | --- | --- |
| A. A `POST` with the `QUERY` override is not a mutation | `false` | Answered | Refused | The upstream creates a user |
| B. Each `POST` is a mutation | `false` | Refused | Refused | Refused |
| B. Each `POST` is a mutation | `true` | Answered | The upstream deletes the user | The upstream creates a user |

With rule B, a team that queries through `POST` sets `allowMutations: true`, and that setting
opens the `DELETE` too. With rule A the gate stays closed for that team. Rule A is also the rule
of the vision. Its cost is the last cell: a test that puts the header on a write passes the gate.
Each other override value is a mutation, so a `GET` with `X-HTTP-Method-Override: DELETE` does
not pass.

#### Decision 10. A member that the capture store has no schema for

RFC A makes `ctx.push` reject a member that the schema of the type does not have. A capture from a
real API meets that rule. The upstream answers with `passwordHash`, `ssn`, and `lastLoginAt`. The
schema of the capture store has `firstName`, `lastName`, and `email`. The safety protocol is an
ArkType `type`, which keeps each member that it does not list.

| Option | The request of the capture run | The message names `passwordHash` | `passwordHash` in the capture or in a fixture |
| --- | --- | --- | --- |
| A. The request fails and names the member | Fails | Yes | No |
| B. The relay drops the member | Passes | No | No |

Neither option puts the attribute in a file. Only option A tells the author that the protocol lets
the attribute through. Decision 1 shows that the same protocol puts it in the fixture of a static
relay. The check covers attributes and relationships, and not the `meta` and the `links` of a
resource.

### The mutation rule as a function

The vision has an `isMutationRequest` hook. A function does not cross to the server worker: the
launching process throws `DataCloneError`, and the launch does not settle. The rule is therefore
fixed on the server, with `allowMutations` as data. `launchProgram` rejects an unknown `relay` key
with a message that says why.

### Valibot as the schema library

The vision writes protocols in Valibot and ships it as a dependency. A copy of the Standard Schema
interface adds no dependency, and each team keeps its library. Valibot stays the documented
example.

### A sanitizer on the server

The server holds the credentials, so it could also sanitize the response. Rejected for the reason
that RFC A gives for programs: the server runs in a worker that receives options as data. A
sanitizer from the test application does not reach it.

### A relay from the `fetch` of the application

A test could call the real API directly and give the response to a mock helper. Rejected: the
credentials would be in the browser bundle, and nothing would validate the fixture.

### No mutation gate

The server could forward each method and trust the author. Rejected: one recording session against
a production API with a `DELETE` in it deletes real data.

### Prior art

- The VCR gem for Ruby has `filter_sensitive_data` and `before_record` hooks, which are the
  sanitizer. Its `:none` record mode is Decision 6: a cassette replays and nothing new is recorded.
- Polly.js has `passthrough` and `beforePersist`, which map to relay and `sanitize`.
- Playwright has `routeFromHAR` with `update: true`. It records again from the live server and has
  the brittleness that this RFC names.
- WireMock records through a proxy to a target and saves stub mappings. Its stubs are generated
  source, as a capture is.

## Unresolved questions

Each question needs a maintainer. The first option is the recommendation. The text above
specifies it, and the proof of concept implements it.

1. **`RouteHandler.request` optional.** RFC A keeps `request` required, and it states that this RFC
   makes it optional. Options: (a) `request` is optional, and a program fails a request with a
   message when its handler has none; (b) `request` stays required. A handler that only guards a
   static relay then has a function that never runs. In a trial of RFC A with `request?`, each
   handler of its proof of concept compiles. The cost of (a) is the compile error for a program
   handler with no `request`.
2. **The directory of a capture.** Options: (a) `holodeck/generated/`, fixed; (b) a `directory`
   launch option. A fixed directory keeps the write path out of the hands of the browser.
3. **A capture for an API that is not JSON:API.** Options: (a) not supported, until a program has a
   cache with another format; (b) a `capture.resources(body)` function that returns the resources
   of a body. The function must agree with what each route handler builds.
4. **A program that relays one route.** A handler could call `ctx.relay(request)`, so that a
   program mixes real and simulated endpoints. Options: (a) not in this RFC; (b) add it after
   Phase 3. Such a program needs the upstream in each local run of each test that starts it.
5. **Bodies that are not JSON, and streams.** Options: (a) the relay refuses them, and a later RFC
   can add a fixture format for them; (b) this RFC adds that fixture format.
6. **Credentials that expire during a run.** The headers are static. Options: (a) the 401 rule,
   and a new launch for a new token; (b) a later RFC adds a way to get a new value. A function is
   not an option, because it does not cross to the worker.
7. **The scope of `allowMutations`.** Options: (a) one option for the launch; (b) a list of URL
   patterns, as data, that the server matches before it forwards a mutation.
