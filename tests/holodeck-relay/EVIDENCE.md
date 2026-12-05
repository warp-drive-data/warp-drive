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
simulates the program path, because this branch has no program runtime.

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

## Decision 4. The request text

The test sends `PATCH /api/users/2` with a body that holds a password. A fixture matches a request
on the text of its body, in the name of the fixture file.

| Option | Fixture written | Password in fixture | Replay finds the fixture |
| --- | --- | --- | --- |
| A. Store the request text as it is | yes | yes | yes |
| B. `sanitizeRequest` rewrites the request text before it is recorded | yes | no | no: `[400] PATCH https://localhost:53166/api/users/2` |
| A, and the request text holds the relay credential | no: `Holodeck: the server did not record PATCH api/users/2 (422). The fixture for PATCH api/users/2 contains the value of the relay header "authorization", so it was not written. Remove the value in `sanitize`, or do not send it in the request.` | no | - |
