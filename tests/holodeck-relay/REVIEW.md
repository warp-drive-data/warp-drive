# Adversarial review of the relay RFC and its proof of concept

Date: 2026-12-06. Scope: the text of `rfcs/0012-recording-mocks-against-a-real-api.md`, and the diff of
`poc/holodeck-relay` against `poc/holoprograms` (`ab8399132f7`), fixtures and the lock file left out.

## Panel

| Seat | Model | Scope | Result |
| --- | --- | --- | --- |
| 1 | Opus, effort high | The whole scope | 11 findings |
| 2 | Fable, then Opus, effort high | The whole scope | The Fable run stopped on the Fable rate limit. Its repro files held 2 findings, rows 18 and 19. An Opus run in its place attacked the fixes of the first round: 8 findings, rows 28 to 35 |
| 3 | Sonnet, effort high | The whole scope | 15 findings |
| 4 | Haiku, effort high | The whole scope | 17 findings |
| 5 | Opus, effort high | The threat model only | 10 findings |

Each seat worked in its own copy of the branch and proved each finding with a run. I ran each repro
again in the copy of its seat before I accepted it. A finding that several seats found is one row.

## Findings that hold, and their fixes

Each fix of rows 1 to 21 has a test in `tests/adversarial.test.mjs`, unless the row says otherwise. Each fix of
rows 28 to 34 has a test in a `tests/review-*.test.mjs` file: the repro of the seat, kept as it asserted.

| # | Finding | Kind | Seats | Fix |
| --- | --- | --- | --- | --- |
| 1 | The reason phrase of the upstream reached `meta.json`, with the credential and personal data. The credential check did not read `statusText`. The `Content-Type` parameters reached the fixture too. | Leak | 1, 3, 4, 5 | The server sends and writes the standard text of the status, and the media type only. The credential check reads each field of `meta.json`. |
| 2 | Two method override headers with different values passed the mutation gate. The last header won. The upstream deleted a user. | Bypass | 1, 3, 4, 5 | Each override header counts. One value other than `QUERY` or the method makes a mutation. The client and the server share the rule. |
| 3 | The gate did not read `X-HTTP-Method` or `X-Method-Override`. A `GET` that the upstream turned into a `DELETE` passed. | Bypass | 1, 5 | The gate reads four header names. The RFC defines "method override header", and Drawbacks names the limit. |
| 4 | `/__generate` took `format: "module"` from the page and wrote a TypeScript file. A behavior `method` went into the source with no check, so a local page wrote code that runs on import. | Bypass | 1, 3, 4, 5 | The page does not select the format. The server writes JSON only and checks each behavior entry. The module format of Decision 3 needs a launch experiment. |
| 5 | Messages printed a credential: a refused `relay.target` with credentials or a query, a header value that `fetch` refuses, and a fixture refused for a credential in its URL. | Leak | 1, 3, 4, 5 | No launch message prints the target or a header value. A header value must be a valid HTTP value. Each relay refusal replaces a credential with `[redacted]`. The browser prints a refused path without its query. |
| 6 | The credential check missed three forms: a header value with white space around it (a token from a file), a value with a quote (JSON escapes it), and the secret of a `Token token="..."` parameter. | Leak | 3, 5 | Holodeck trims each header value. The check also finds the JSON-escaped form and the value of each `name="value"` parameter. |
| 7 | `relay.__experiment` and `startRelay({ __experiment })` turned rules off: the origin check, the unguarded rule, and the schema output. | Bypass | 3, 4 | The experiment options need a flag that only the harness sets. A launch or a test without it gets a message. |
| 8 | With `relay.origins`, each other local page still used the relay, such as the dev server of another project. | Bypass | 4 | With `relay.origins`, the list is the whole rule. Without it, each local page passes, and Drawbacks says so. |
| 9 | `/__record` had no origin check. A page of another origin wrote a fixture with `source: "relay"`. | Bypass | 4, 5 | On a server with a relay, the record endpoint checks the origin. A server with no relay keeps the behavior of `main`. |
| 10 | Headers that `Connection` names, `Proxy-Connection`, `Forwarded`, and `X-Forwarded-*` reached the upstream. | Wrong behavior | 5 | The server drops them. |
| 11 | A `requestProtocol` that returned `undefined` skipped the `request` schema, and a password reached the upstream. | Bypass | 1 | A selector must return one of its names. `undefined` and `"constructor"` fail the request. |
| 12 | An empty request body was not `null` for a `request` schema. | Wrong behavior | 1, 3 | An empty body is `null`. |
| 13 | A Valibot message printed the received value: an SSN, or the echoed credential. | Leak | 1, 3, 4 | Holodeck replaces the value at the path of the issue with `<value>`. Drawbacks names what stays. |
| 14 | A `sanitize` with no `return` gave an opaque 500 after the upstream answered. | Wrong behavior | 3 | The request fails with a message that names the route. |
| 15 | A read after the first mutation of a capture did not see a resource that the test did not read before. The capture recorded a 404 for a user that the upstream had, and gave the read an `id` behavior. | Wrong behavior | 1, 2, 4 | For a read, holodeck writes the patch before the handler. A read gets no `id`. Decision 7 has a column for this case. |
| 16 | A dynamic relay sent a mutation to the upstream before it found a handler with no `request` function. | Wrong behavior | 4 | The check runs before the upstream. |
| 17 | Two tests with one capture name overwrote each other with no error. | Wrong behavior | 1, 2 | A second test with the name fails in one run. |
| 18 | An `id` behavior ignored the type. A handler that minted the pet id first swapped the ids of the upstream. | Wrong behavior | 2 | An `id` behavior can be a record for each type, and a capture writes that form. |
| 19 | A page that met a server with no relay kept the relay off after the server launched again with one. | Wrong behavior | 2 | The memo prints the note once, and it no longer stops a later request. |
| 20 | A malformed `Location`, and a capture name of 300 characters, gave a 500 with no relay code. | Wrong behavior | 5 | `RELAY_REDIRECT_REFUSED` and `RELAY_BAD_CAPTURE`. A capture name has 100 characters at most. |
| 21 | The control test of the threat model failed at random: the needle `41` was in a time stamp. | Flaky test | 4, 5 | The rate-limit value of the test upstream is a long number. No test in `adversarial.test.mjs`: 4 runs of the suite passed. |
| 22 | The RFC called a page local for "a loopback address". The code accepts an exact list. | RFC defect | 1, 3, 4 | The RFC names the list. |
| 23 | The refusal table had no `RELAY_BAD_REQUEST`, and the cause of `RELAY_BAD_CAPTURE` was too narrow. | RFC defect | 1, 3, 4 | The table is complete. |
| 24 | The quoted schema message said `data.type` for a list route. The output says `data.0.type`. | RFC defect | 3 | The quote matches the output. |
| 25 | "A route handler needs no change" and "the patch wins" did not hold for a handler that answers a mutation with no `ctx.push`. | RFC defect | 3, 4 | The RFC states the condition. |
| 26 | The `meta` and the `links` of a resource reached the capture and the fixture when the schema kept them. Decision 10 said "neither option puts the member in a file". | RFC defect | 3 | The RFC says that the check covers attributes and relationships, and that only the protocol guards `meta` and `links`. |
| 27 | The RFC rule "the output value replaces a relayed body" had no qualifier, but a default ArkType `type` keeps unlisted members. | RFC defect | 4 | The rule and the proof of concept section name the ArkType behavior. |
| 28 | A schema message kept a value after a transform (a trim, or a parsed JSON string), and a part of a value that `endsWith` quoted. | Leak | 2 | Holodeck also removes each quoted part of the value at the issue path, and of the nearest string on that path. |
| 29 | A record key of the upstream body, such as an email, reached the message through the issue path. | Leak | 2 | The path prints `<key>` for a key that is not a plain name, and the message loses the key. |
| 30 | Refusals printed upstream text: the `Content-Type` parameters, the path of a redirect, and the `fetch` error, which quoted a `Location` with user info. That redirect also got the wrong code. | Leak | 2 | A refusal prints the media type only, no redirect path, and the error code of `fetch` only. A redirect to a URL with user info gets `RELAY_REDIRECT_REFUSED`. |
| 31 | Launch messages printed a part of `relay.target` (the text before the first colon of a key) and a whole value of `relay.origins`. | Leak | 2 | No launch message prints a part of either value. |
| 32 | The patch of a mutation held only the members that differ from the store before the handler. A member that the handler wrote and the upstream kept got no patch, so the capture run and the program answered the value of the handler. | Wrong behavior | 2 | The patch of a mutation holds each member of the answer. Decision 7 measures both options. |
| 33 | A program from a capture answered an earlier read with the state of a later read: a resource read twice while the upstream changed it, or a list followed by a detail read. | Wrong behavior | 2 | The seed holds each resource as the test first read it. A later read that changes it gets a patch. |
| 34 | One test owned a capture name in one page only. A second page wrote the same name with no error. | Wrong behavior | 2 | The server keeps the owner of each name and answers `RELAY_CAPTURE_OWNED` (409). |
| 35 | The RFC text did not state the rules of the first round: the override headers, `relay.origins` as the whole rule, the record endpoint, the patch timing of a read, the local hosts, `RELAY_BAD_REQUEST`, and the capture name limits. | RFC defect | 2 | The RFC states each rule. |

## Findings that I rejected

No finding of the second round was rejected.


| Finding | Seat | Reason |
| --- | --- | --- |
| The credential check misses a credential in base64, in upper case, in a split form, or shorter than 8 characters. | 5 | The RFC states this limit: the match is literal. The seat agreed. |
| The test apps commit a fallback token, `tok_live_BROWSERPOC_91c2e4a7d0b6`, and the `json-api` app sets `allowMutations: true`. | 4 | The token belongs to the local test upstream of the proof of concept, which runs on the machine of the test. The capture test of that app records a create, so it needs `allowMutations`. Neither ships. |
| The RFC entry point does not list each exported type by name. | 4 | The entry point says that it exports the types, and each type block of the RFC names them. |
| With `allowUnguarded`, a `responseProtocol` that returns no name records the raw body. | 2 (Fable run) | Its own run showed no fixture with the real data. The repro asserted the leak and failed. |
| `/__record` accepts a fixture from each origin on a server with no relay. | 4, 5 | The base branch and `main` do this, and the relay diff does not change it. On a server with a relay, row 9 closes it. |
| Without `relay.origins`, each local page can use the relay. | 4 | The default keeps a new setup working with no option. Row 8 makes the list strict when it is set, and Drawbacks names the default. |

## What the seats tested and found sound

The target rule (absolute, scheme-relative, backslash, and `user@host` URLs), the redirect rule (another origin, another
port or scheme, `file:`, a private address, a chain of 6, a 307 of a write), the 401 rule, the JSON-only rule, the drop
of `Cookie`, `Origin`, `Referer`, and `Host`, the launch banner, the origin forms (`null`, `localhost.`,
`localhost.evil.example`, `[::ffff:127.0.0.1]`, `0.0.0.0`, `file://`), DNS rebinding through `:authority`, CORS
preflight, method case forms, a `GET` with a body, gzip and a BOM, duplicate and `__proto__` keys, a 204 with a
`Content-Type`, the capture name checks, the quoted messages, the code samples, and the decision tables against
`EVIDENCE.md`.
