# HoloPrograms API: agent DX measurement

Goal: find out if a coding agent can use the HoloPrograms API correctly on the first try, from the teaching text alone. Where agents guess wrong in the same way, change the API, the error text, or the teaching text, and measure again.

Each statement has one of these labels: **measured** (a run produced it), **inferred** (read from the files, not run), or **judgment**.

## Method

- A subject is one fresh agent with no conversation history. The models are Claude Haiku, Sonnet, and Opus.
- A subject gets one kit: the teaching text, one task, and the application's schemas. It cannot run code, read the repository, or search the web. It writes its files and lists each guess it made.
- The teaching text of the last round is the draft skill, `warp-drive-packages/memory-alpha/skills/holodeck/use-holoprograms-in-tests.md`.
- `score.sh` copies the files of a subject into the test app, adds an acceptance test that the subject did not see, type-checks the app, and runs the suite in record mode and in replay mode.
- A subject passes when each acceptance test passes in both modes. The subject's own tests and its type errors are counted apart.

The kits are in `__testfixtures__/agent-dx/`. To score a folder of files: `tests/json-api/dx-evidence/score.sh <A|B|C|D> <folder>`.

## Tasks

| task | what the subject does | acceptance |
| --- | --- | --- |
| A | Converts a test with three mocks to a program. | `acceptance/A.ts`: 1 test |
| B | Adds two routes to a program: the pets of a user, and the create of a pet. | `acceptance/B.ts`: 2 tests |
| C | Adds a delete route, a second program with an `error` behavior, a mock override, and an `updateProgram` call. | `acceptance/C.ts`: 2 tests |
| D | Repairs nine failing tests. It gets the failure output of a real run and no teaching text. | its own nine tests |

Each of the nine defects of task D is one wrong call: a name in `startProgram`, a route handler that returns a bare document, a wrong param name, a wrong resource type, a behavior for a pattern that the router does not have, a request before `startProgram`, an object as a request body, a mock that no request reaches, and a request with no route.

## Results (measured)

| round | API and teaching text | subjects | pass, record and replay | subjects with each own test green | type errors |
| --- | --- | --- | --- | --- | --- |
| 1 | the API of the vision, first teaching text | 18 (A: 9, B: 9) | 18 of 18 | 17 of 18 | 4, in 3 subjects |
| 2 | the selected API, revised text | 30 (A: 6, B: 6, C: 9, D: 9) | 30 of 30 | 28 of 30 | 7, in 3 subjects |
| 3 | the same API, the draft skill | 6 (B: 3, C: 3) | 6 of 6 | 6 of 6 | 2, in 1 subject |
| 4 | the draft skill with `ctx.findRelated` | 3 (B: 3) | 3 of 3 | 3 of 3 | 0 |

- Task D: 9 of 9 subjects repair all nine tests, with no teaching text. Each subject of each model gets 9 of 9.
- No type error and no failed test is in a program file. Each one is in the client code of a test:
  - a plain object for `headers`, which `RequestManager` rejects (2 subjects, both Haiku, 1 failed test each);
  - `assert.strictEqual`, which `@warp-drive/diagnostic` does not have (1 subject, 2 failed tests);
  - `response` is possibly `null` (5 subjects);
  - `method: string` in a shared request object (1 subject).

## Guesses that repeat, and what changed

The counts are subjects that made the guess, of the subjects whose task could show it.

| guess | round 1 | after the change | change |
| --- | --- | --- | --- |
| Does `MockServerHandler` stay in the request manager? | 9 of 9 (A) | 1 of 6 (A, round 2) | The text says that the test keeps its request manager and changes one line. |
| How does a handler assign an id to a new resource? | 9 of 9 by hand (B): 7 use the highest id plus one, 2 use the count plus one | 0 of 12 by hand (B, rounds 2 to 4) | API: `ctx.mintId(type)`. |
| Does a write to one side of a relationship change the other side? | 8 of 9 do not rely on it (B) | 9 of 9 rely on it (C, round 2) | The text states the rule. The program store already did it. |
| How does a handler read the resource of the request body? | 9 of 9 cast `ctx.body` (B) | 0 casts for a single resource (rounds 2 to 4) | API: `ctx.bodyResource()`. |
| How does a handler list the related resources of a resource? | 6 of 9 cast the relationship data (B) | 2 of 3 cast (B, round 3), then 0 of 3 (B, round 4) | API: `ctx.findRelated(type, id, relationship)`. |
| Is `status: 201` needed for a create? | 6 of 9 set it (B) | 1 of 12 (B, rounds 2 to 4) | The text gives the default statuses. |
| Does `/api/user/:id` match `/api/user/1/pets`? Does the route order matter? | 4 of 9 (B) | 5 of 12 name it (B, rounds 2 to 4), 0 are wrong | The text gives the match rule and the rule for two patterns that match one URL. |
| Does a pattern need a leading slash? | 5 of 9 (B) | 1 of 6 (A, round 2) | The text says it. The router adds a missing slash. |
| What are the `links` of a `linksMode` relationship? | 18 of 18 invent a URL | see below | The text says when links are needed. |
| How does a test send a body, and read a status or an error? | 9 of 9 (B) | 15 of 15 (B and C, round 2), then 0 failed tests in rounds 3 and 4 | The text shows a write request, the status, and the error shape. |
| Which module exports `updateProgram` and the mock helpers? | not in a task | 6 of 9 (C, round 2), 0 of 3 (C, round 3) | The text shows each import. |
| Must a program name be unique? | not asked | 13 of 15 (A and C, round 2), 1 of 3 (C, round 3) | The text says what the name is for. |
| In which order does an inverse write add a resource? | not in a task | 5 of 9 sort the ids (C, round 2), 0 of 3 (C, round 3) | The text says: at the end. |

`links` stay the one doubt (measured). The program store needs no links. The application's store needs them for a `linksMode` relationship. In round 2, 5 of 6 subjects of task A copy links into the seed, 4 of 6 of task B add links to a created resource, and 3 of 9 of task C add links in `updateProgram`. Each choice passes. The draft skill now gives the rule with its condition. A subject cannot see from a kit if the application's store reads the response, so a subject with a `linksMode` schema adds links (3 of 3 in round 4). That is the correct reading of the rule.

## Error messages that changed (measured in task D)

- A request before `startProgram` got only the missing-fixture error of the mock server. It now also says: "This test did not start a program before this request. If a program answers the request, call startProgram(this, program) before the first request of the test."
- Two messages gave an example with names that the subject's code did not have (`usersAndPets`, `ctx.find('user', ...)`). 2 of 9 subjects named this. The examples are now `startProgram(this, program)` and `return { body: { data: resource } }`.
- The message for a bare document did not say which status `body: null` gives. 2 of 9 subjects named this. It now says: "Holodeck then records status 204 for a POST, PUT, PATCH, or DELETE."

Where a message gives two fixes, each subject selects the one that fits the test (measured): 9 of 9 remove the unused mock, and 9 of 9 add the missing route.

## Limits of this evidence

- The subjects are three models of one vendor.
- The tasks use one small world: users and pets.
- A subject lists its own guesses. A guess that a subject did not notice is not in the counts.
- Rounds 3 and 4 are small: 6 subjects and 3 subjects.
