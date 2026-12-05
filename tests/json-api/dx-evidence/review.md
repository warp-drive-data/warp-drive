# HoloPrograms proof of concept: measurements and the adversarial review

This file holds the measurements that the RFC (#11205) refers to and does not print. Each statement has one of these labels: **measured** (a run produced it) or **inferred** (read from the files, not run).

## The two pagination fixtures of `tests/framework-ember`

Question: a record run of `tests/framework-ember` with the proof of concept gives new bytes to four fixture files. Does the proof of concept change what a suite without a program records?

Answer: no. The four files are stale on `main`.

- The files are `tests/framework-ember/.mock-cache/875af255/GET::users_1::0/res.{body.br,meta.json}` and the same two under `GET::users_2::0`. #11203 committed them.
- The spec helper `bare` in `specs/src/paginate-component.spec.ts` builds a document with the keys `data`, `meta`, `links`, in that order. The committed body has `data`, `links`, `meta`. So the committed bytes do not come from the spec that is on `main` (inferred from the two files).
- A record run of `tests/framework-ember` with the holodeck of `main` changes the same four files, and no other file. 99 tests pass (measured).
- The four files of that run and the four files of the run with the proof of concept are the same, byte for byte (measured with `cmp`).
- A record run of the five suites that have no program (512 fixture files) adds no fixture directory and removes none (measured).

## A request waits for an earlier request to the same URL

Question: the first text of the RFC said that Chrome holds a request until an earlier request to the same URL has its response. Is that true?

Answer: it was true for one case, and the proof of concept removes the case.

- Holodeck gives each request a number for its method and URL. A `GET` and a `PATCH` of one path can both have the number 0. The two requests then have the same URL, with the same test id and the same request number.
- The HTTP cache of the browser holds the second request until the first one has its response headers. With a delay of 600 ms on the `GET`, the `PATCH` took 608 ms. A `PATCH` of another URL took 8 ms. The numbers are the same in record mode and in replay mode (measured, one probe test, each mode).
- With `cache: 'no-store'` on the request, the `PATCH` of the same URL takes the same time as the one of another URL (measured).
- The proof of concept sets `cache: 'no-store'` on each request. Test: `a delayed response does not hold a request for the same URL`.

## `RouteHandler.request` as an optional member

Question: RFC B (#11286) makes `request` optional. Does that break a handler of this RFC?

Answer: no. With `request?` in the type, each route handler in `tests/json-api` and each handler of the agent DX kits compiles (measured with `pnpm check:types`). Two places change: one call site inside holodeck needs a check, and one `@ts-expect-error` line in a test has no error to expect. This RFC keeps `request` required. RFC B owns the change.

## The links in "Prior art"

Each link was opened, and each claim was compared with the page.

| Link | Result |
| --- | --- |
| Mirage JS | The page exists. It says that Mirage "intercepts any XMLHttpRequest or fetch requests". The claim about Pretender was not on the page, and the RFC does not make it. |
| MSW | The first URL had a trailing slash and gave a 404. The URL is corrected. The claim that MSW has no recording was not proved, and the RFC does not make it. |
| Polly.JS | The page exists and says what the RFC says. |
| VCR | The page exists. The claim about the record modes `:all` and `:none` was not on a primary page, and the RFC does not make it. |
| WireMock | The page exists and says what the RFC says. |
| Playwright issue 32272 | The issue exists. It supports the claim that the first matching HAR entry answers each request. It is closed as not planned. |
| Playwright issue 28167 | The issue does not say what the RFC said. The RFC does not cite it. |

## The adversarial review

Four reviewers (Claude Haiku, Sonnet, Opus, and Fable) each got the RFC and the diff of the proof of concept, with one instruction: find a rule that the code breaks, and prove it with a test that runs. A finding counts only if a second run in this branch shows the same result.

### Findings that hold, each with its correction

| # | Finding | Correction | Test |
| --- | --- | --- | --- |
| 1 | `blog` + `post-1` and `blog-post` + `1` got one lid, so one resource replaced the other. | The lid has the encoded type and the encoded id, with a `/` between them. | `a type and an id that join to the same text name two resources` |
| 2 | `serializeCache` gave the default id `pet-1` to a record when the store held a `pet-1`. | The default id skips a used id. A `mintId` option that returns a used id fails. | `serializeCache does not give an id that the store already has` |
| 3 | An `after` behavior that throws ran two times. | It runs one time, and the request fails. | `an after behavior that throws runs one time and fails the request` |
| 4 | In record mode a request waited for `requestDelay` two times. Two requests could end in another order than in replay. | The browser reports its wait, and the server waits for the rest. | `requests with delays end in the same order in record mode and in replay mode` |
| 5 | `ctx.mintId` gave one id two times after an id above 2^53. | The count uses a `BigInt`. | `mintId gives a new id after an id with more digits than a number holds` |
| 6 | `ctx.find` lost the `links` and the `meta` of a resource. The JSON:API cache does not keep them. | Holodeck keeps them for each program store. | `a read gives the links and the meta of a resource, and a write keeps them` |
| 7 | A write with a name that the schema does not have was accepted, and the fixture held it. | The write fails with a message that lists the valid names. | `a write with a name that the schema does not have fails while recording` |
| 8 | An attribute with the value `undefined` erased the stored value. | The stored value stays. | the same test as 6 |
| 9 | A `content-type` header in lower case got a second content type. | The server checks the name in each letter case. | `a content-type header in lower case stays the one content type of the response` |
| 10 | The type of `ctx.params` did not agree with `URLPattern` for `/api/file/:name.json` and `/api/:from-:to`. | The type reads a name as `URLPattern` does. | `a param keeps the text of a percent escape that is not valid, and a pattern can end a name with a dot or a dash` |
| 11 | A percent escape that is not valid threw `URI malformed`. | The param keeps the text as it is. | the same test as 10 |
| 12 | A behavior array with an entry that is not an object failed with a `TypeError`. | Boot fails with a message that names the entry. | `a behavior entry that is not an object, and a status out of range, each fail with a message` |
| 13 | A handler status of 99 or 600 reached the server. | A status is an integer from 200 to 599. | the same test as 12 |
| 14 | A request that missed the fixture of its override got the hint to start a program, in a test that started one. | The hint shows only if the test started no program. | `a request that misses the fixture of its override gets no hint to start a program` |
| 15 | `serializeCache` left out a created record with no field. | It keeps a new record. | `serializeCache keeps a created record that has no field` |
| 16 | `updateProgram` threw for a context with no test id. The RFC says that it rejects. | It rejects. | `updateProgram rejects each wrong call with a message that names the fix` |
| 17 | The start banner said `program:`. The RFC says `project:`. | The banner says `project:`. | none: a line of server output |
| 18 | One write with a relationship write and an attribute write to the related resource lost the relationship write, or threw. | A write sends only the relationships that it names. | `one write to two resources keeps a relationship write and an attribute write` |
| 19 | The report of an unused mock counted the requests that the program served: `mocked 3, requested 2` for one mock. | The report counts the mocks of the test. | `the report of an unused mock counts the mocks, and not the requests that the program served` |
| 20 | The message for a `QUERY` request with no route named a `QUERY` mock helper. Holodeck has none. | The message says that an override is not possible. | `a message names the member that the handler called, and no helper that holodeck does not have` |
| 21 | `ctx.mintId('users')` and a write with an empty id each named `ctx.find` in the message. | Each message names the member that the handler called. | the same test as 20 |
| 22 | An error of the store in `updateProgram` had no `Holodeck:` prefix. | The message starts with `Holodeck: updateProgram() did not write the resources.` | the same test as 20 |
| 23 | `serializeCache` kept a reference to a deleted record. | The seed has no such reference. | `serializeCache leaves out a reference to a deleted record` |
| 24 | A second behavior for one route replaced the first, with no message. A reader of the RFC found that the text did not cover it. | Boot fails with a message. | `a program that sets two behaviors for one route fails while recording` |

Seven more findings were statements of the RFC that the code contradicted. The RFC is corrected for each one: the Chrome drawback, the order of `updateProgram` against a request that waits for its `requestDelay`, "a DEBUG build validates each write", the statuses 205 and 304, the count of Phase 0 items, the printed `RouteParams` type, and the "not proved" mark at the banner label.

### Findings that are rejected, each with the reason

| Finding | Reason |
| --- | --- |
| `api/p/a_b` and `api/p_a/b` share one fixture directory, because the server writes `/` as `_`. | The holodeck of `main` has this defect for mocks. The correction is a new path format, which renames each fixture directory of each suite. That is a change of its own. The RFC lists the defect under "Drawbacks". |
| A handler result with the status 205 fails with `Failed to construct 'Response'`. | The server part works. The `Fetch` handler of `@warp-drive/core` builds a `Response` with a body for a status that takes none. That is a defect of core, outside this RFC. The RFC now says that only 204 works. |

### What the reviewers tried and could not break

The four reports list 60 or more attempts that held. They include the suite in both modes, the same tracked fixtures after five record runs, the order of requests that start in one tick, the override order with a mock that the test declares late, the counters of each test, and the numbers that the RFC prints.
