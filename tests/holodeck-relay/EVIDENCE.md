# Evidence for the provisional decisions

`pnpm evidence` in `tests/holodeck-relay` writes this file. Do not edit it.

Each table is a measurement. The real holodeck server of this branch runs in a worker, the built
holodeck client runs in Node with Node's `fetch`, and the upstream is the local JSON:API server in
`harness/upstream.mjs`.

- Node v26.13.0
- valibot 1.5.0, zod 4.6.7, arktype 3.0.0

## Decision 1. The output value of a `response` schema

The upstream answers `GET /api/users/1` with the attributes `firstName`, `lastName`, `email`,
`passwordHash`, `ssn`, and `lastLoginAt`. Each schema lists `firstName`, `lastName`, and `email`. The
route has no `sanitize` function, so each row shows what the schema alone does.

- Option A: the output value of the schema replaces the relayed body.
- Option B: the schema validates only. The upstream body proceeds.

| Schema | Option | Fixture written | Real `email` in fixture | `passwordHash` in fixture | `ssn` in fixture | `lastLoginAt` in fixture |
| --- | --- | --- | --- | --- | --- | --- |
| Valibot `object` | A. output proceeds | yes | yes | no | no | no |
| Valibot `object` | B. validate only | yes | yes | yes | yes | yes |
| Zod `object` | A. output proceeds | yes | yes | no | no | no |
| Zod `object` | B. validate only | yes | yes | yes | yes | yes |
| ArkType `type` | A. output proceeds | yes | yes | yes | yes | yes |
| ArkType `type` | B. validate only | yes | yes | yes | yes | yes |
| ArkType `type` with `"+": "delete"` | A. output proceeds | yes | yes | no | no | no |
| ArkType `type` with `"+": "delete"` | B. validate only | yes | yes | yes | yes | yes |
| Valibot `strictObject` | A. output proceeds | no: the response to GET /api/users/1 (status 200) failed its saf… | - | - | - | - |
| Valibot `strictObject` | B. validate only | no: the response to GET /api/users/1 (status 200) failed its saf… | - | - | - | - |
| Zod `strictObject` | A. output proceeds | no: the response to GET /api/users/1 (status 200) failed its saf… | - | - | - | - |
| Zod `strictObject` | B. validate only | no: the response to GET /api/users/1 (status 200) failed its saf… | - | - | - | - |
| Valibot `object` with a `transform` on `email` | A. output proceeds | yes | no | no | no | no |
| Valibot `object` with a `transform` on `email` | B. validate only | yes | yes | yes | yes | yes |
| Zod `object` with a `transform` on `email` | A. output proceeds | yes | no | no | no | no |
| Zod `object` with a `transform` on `email` | B. validate only | yes | yes | yes | yes | yes |

What a schema does to a body that a route handler built. The handler returns a user with a
`relationships` member that the schema does not list. This table calls each schema directly. It
shows the output value only. On the program runtime, the test "`sanitize` does not run, and the
output of the schema does not replace the handler body" in `tests/dynamic-relay.test.mjs` proves
the selected rule.

| Schema | Valid | `relationships` in the output value | `email` in the output value |
| --- | --- | --- | --- |
| Valibot `object` | yes | no | chris@example.com |
| Zod `object` | yes | no | chris@example.com |
| ArkType `type` | yes | yes | chris@example.com |
| ArkType `type` with `"+": "delete"` | yes | no | chris@example.com |
| Valibot `object` with a `transform` on `email` | yes | no | user@example.com |
| Zod `object` with a `transform` on `email` | yes | no | user@example.com |

## Decision 2. A request whose route has no guard

The test relays `GET /api/users/1` with a router that has no route for it.

| Default | Requests the upstream received | Fixture written | Real `email` in fixture | `passwordHash` in fixture | `ssn` in fixture | Credential in fixture | Error the test author sees |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A. fail | 0 | no | no | no | no | no | `Holodeck: GET /api/users/1 has no route in this relay, so nothing was sent to the upstream. Add the route to the router with a handler that declares `protocols`, or pass `allowUnguarded: true` to startRelay.` |
| B. relay and record | 1 | yes | yes | yes | yes | no | none |

## Decision 3. The format of the generated program

A dynamic relay captures two reads and one create against the upstream, in each format. A second
test then starts a program from the capture, on a holodeck server that has no relay, and issues the
same three requests.

| Format | File written | Response bodies that differ from the recording | `oxfmt --check` passes | Loads of the capture in replay | Manual steps |
| --- | --- | --- | --- | --- | --- |
| A. One JSON file, loaded by `fromCapture` | `holodeck/generated/experiment-format.json` | 0 of 3 | yes | 0 (1 while recording) | none |
| B. One generated TypeScript module | `holodeck/generated/experiment-format.ts` | 0 of 3 | no | each time the test file loads, because `behaviors` is synchronous and the import is static | none |
| C. The console | none | not measured: no file exists to start a program from | - | - | the author copies 47 lines from the log of the test runner, which printed the capture 3 times |

The capture in format A:

```json
{
  "seed": [
    {
      "type": "user",
      "id": "1",
      "attributes": {
        "firstName": "Chris",
        "lastName": "Thoburn",
        "email": "user-1@example.com"
      }
    },
    {
      "type": "user",
      "id": "2",
      "attributes": {
        "firstName": "Wesley",
        "lastName": "Thoburn",
        "email": "user-2@example.com"
      }
    }
  ],
  "behaviors": [
    {
      "method": "POST",
      "route": "/api/users",
      "each": [
        {
          "id": {
            "user": "3"
          },
          "patch": [
            {
              "type": "user",
              "id": "3",
              "attributes": {
                "firstName": "Rey",
                "lastName": "Skybarker",
                "email": "user-3@example.com"
              }
            }
          ]
        }
      ]
    }
  ]
}
```

The capture in format B:

```ts
// Generated by holodeck from the capture "experiment-format". Do not edit. Record again to change it.
import type { BehaviorMap, Seed } from '@warp-drive/holodeck/program';

export const seed: Seed = [
  {
    "type": "user",
    "id": "1",
    "attributes": {
      "firstName": "Chris",
      "lastName": "Thoburn",
      "email": "user-1@example.com"
    }
  },
  {
    "type": "user",
    "id": "2",
    "attributes": {
      "firstName": "Wesley",
      "lastName": "Thoburn",
      "email": "user-2@example.com"
    }
  }
];

export function behaviors(r: BehaviorMap): void {
  r.POST("/api/users", [
    {
      "id": {
        "user": "3"
      },
      "patch": [
        {
          "type": "user",
          "id": "3",
          "attributes": {
            "firstName": "Rey",
            "lastName": "Skybarker",
            "email": "user-3@example.com"
          }
        }
      ]
    }
  ]);
}
```

## Decision 4. The request text

The test sends `PATCH /api/users/2` with a body that holds a password. A fixture matches a request
on the MD5 of its body, in the name of the fixture file. Replay does not read the stored text.

| Option | Fixture written | Password in fixture | Replay finds the fixture |
| --- | --- | --- | --- |
| A. A relayed fixture stores no request text | yes | no | yes |
| B. Store the request text as it is | yes | yes | yes |
| C. `sanitizeRequest` rewrites the request text before it is recorded | yes | no | no: `[400] PATCH <holodeck>/api/users/2` |
| B, and the request text holds the relay credential | no: `MockError: Holodeck failed to record PATCH api/users/2 (422 ). The fixture for PATCH api/users/2 contains the value of the relay header "authorization", so it was not written. Remove the value in `sanitize`, or do not send it in the request.` | no | - |

## Decision 5. What a dynamic relay records

The upstream answers `GET /api/users` with a `meta.total` member, and the safety protocol keeps
it. The route handler returns `{ data: ctx.findAll('user') }`, with no `meta`. A test captures
the request with a dynamic relay. A second test starts the program from the capture.

| The dynamic relay records | `meta.total` in the capture run | `meta.total` from the program | Program records the same body | A test that reads `meta.total` fails |
| --- | --- | --- | --- | --- |
| A. The response that the route handler builds from the capture store | no | no | yes | in the capture run, while the upstream is there to compare with |
| B. The sanitized response of the upstream | yes | no | no | after the change to `startProgram`, when the upstream is not in use any more |

## Decision 6. A relay test on a server that has no relay

A local run of a suite records, because `CI` is not set. One developer has the credentials of the
upstream, records a relay test with two requests, and commits the fixtures. A second developer has
no credentials, so the server of that developer is launched without `relay`. The second developer
runs the suite.

| Option | Requests that pass | Requests the upstream received | Committed fixtures unchanged | Error the developer sees |
| --- | --- | --- | --- | --- |
| A. The test reads its committed fixtures | 2 of 2 | 0 | yes | none |
| B. Each relayed request fails | 0 of 2 | 0 | yes | `Holodeck: This test started a relay, but the server was launched without `relay`. Add `relay: { target, headers }` to launchProgram.` |

## Decision 7. The `id` and `patch` behaviors

The HoloPrograms RFC reserves these two behaviors for this RFC. A route handler assigns an id with
`ctx.mintId(type)`. The route handlers of this experiment are written as a hand-written program has
them: no line knows about a capture.

### When holodeck writes the patch to the store

A dynamic relay captures a mutation. The patch of a mutation holds each resource of the answer of
the upstream. The patch of a read holds what the answer changes in the stored resources. Each
cell shows if the response that the route handler builds is the same as the sanitized answer of the
upstream.

| The patch is written | A create. The upstream adds `email` to the new user | An update. The upstream removes the spaces around `firstName` | An update. The handler writes `email`, and the upstream keeps it | A create. The route handler answers 409 when the new id exists | A read after a mutation. The test did not read user 2 before |
| --- | --- | --- | --- | --- | --- |
| A. For a read, before the handler. For a mutation, after each write of the handler and when it returns | yes | yes | yes | yes | yes |
| B. After each write of the handler, and when the handler returns | yes | yes | yes | yes | no |
| C. Before the handler runs | yes | no | no | no | yes |
| D. After the handler returns | no | no | no | no | no |

### What the patch of a mutation holds

The sanitizer of this experiment gives each user the email `user-<id>@example.com`, so the upstream
keeps the email that a test sends. The route handler writes the email of the request body.

| The patch holds | A create. The upstream adds `email` to the new user | An update. The upstream removes the spaces around `firstName` | An update. The handler writes `email`, and the upstream keeps it |
| --- | --- | --- | --- |
| A. Each member of the answer | yes | yes | yes |
| B. Each member that differs from the store before the handler runs | yes | yes | no |

### Which ids a capture takes

The test reads user 1, then creates two users in one request. The upstream gives them the ids 3 and
4. The capture store holds user 1 only, so `ctx.mintId('user')` gives 2 and 3 when no id is scripted.
The route handler then creates the users 2 and 3 from the request body, and the patch adds the users
3 and 4.

| The capture takes | `id` behavior of the request | Ids in the recorded response | Same as the upstream |
| --- | --- | --- | --- |
| A. The id of each new resource, in the order of the answer | `{"user":["3","4"]}` | 3, 4 | yes |
| B. An id only when the answer creates one resource | `null` | none: `Holodeck: the response of the route handler for POST /api/users/bulk to POST /api/users/bulk (status 201) failed its safety protocol and was not recorded.` | no |

## Decision 8. Which page can use the relay

The relay adds the credentials to each request that it forwards. The CORS policy of the mock server
lets a page of each origin read a response. A page of `https://evil.example`, open in the browser
of the developer while the server runs, sends `POST /__relay` for `GET /api/users/1`.

| Option | Status for the page of another origin | Requests the upstream received | Real email in the answer to that page | Status for a page on `https://localhost:4200` |
| --- | --- | --- | --- | --- |
| A. The relay answers a local page only | 403 | 0 | no | 200 |
| B. The relay answers each page, as the mock routes do | 200 | 1 | yes | 200 |

## Decision 9. A POST with a method override header

WarpDrive teaches a query with a long body as a `POST` with the header
`X-HTTP-Method-Override: QUERY`. The upstream of this experiment ignores the header, as an API
that does not know it does. Each row sends three requests to `/__relay`: the query
`POST /api/users/search` with the header, `DELETE /api/users/2`, and `POST /api/users` (a
create) with the header.

| Rule | `allowMutations` | The query | The `DELETE` | The create with the header |
| --- | --- | --- | --- | --- |
| A. A POST with the `QUERY` override is not a mutation | `false` | answered | refused (405) | the upstream creates a user |
| B. Each POST is a mutation | `false` | refused (405) | refused (405) | refused (405) |
| B. Each POST is a mutation | `true` | answered | the upstream deletes the user | the upstream creates a user |

With rule B, a team that queries through `POST` must set `allowMutations: true`, and that
setting opens the `DELETE` too. With rule A the gate stays closed for that team. A test that
puts the header on a write gets through, and no test does that by mistake.

## Decision 10. A member that the capture store has no schema for

The upstream answers `GET /api/users/1` with `passwordHash`, `ssn`, and `lastLoginAt`. The
schema of the capture store has `firstName`, `lastName`, and `email`. The safety protocol is an
ArkType `type`, which keeps each member that it does not list. Decision 1 shows that the same
protocol puts all three members in the fixture of a static relay.

| Option | The request of the capture run | The message names `passwordHash` | `passwordHash` in the capture or in a fixture |
| --- | --- | --- | --- |
| A. The request fails and names the member | fails | yes | no |
| B. The relay drops the member | passes | no | no |

Neither option puts the member in a file. Only option A tells the author that the protocol lets
the member through.
