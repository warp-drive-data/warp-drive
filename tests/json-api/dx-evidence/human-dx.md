# HoloPrograms API: human DX comparison of three shapes

Goal: settle the public API of the HoloPrograms RFC (PR #11205) by evidence. Three API shapes were built on the proof of concept, with the same four tests in each shape. This report gives the numbers, the error texts, the surprises, and a recommendation per decision.

Each statement has one of these labels: **measured** (a run or the script produced it), **inferred** (I read the code and did not run it), or **judgment** (my opinion).

## Where everything is

- The shape code is in `__testfixtures__/human-dx-shapes/{vision,direct,fetch}/`. Each folder has `router.ts`, the handlers, `program.ts`, `shape-test.ts` (the four tests), `errors-test.ts` (runtime errors), and `wrong-calls.ts`.
- Shared client helpers: `client.ts`. Shared param typing: `params.ts`. Script: `measure.mjs`.
- The code is a snapshot. It compiles against commit `b3056f98771` of this branch, which has the API of the vision: `ctx.desiredId()`, the `id` and `patch` behaviors, and a router that accepts only a function. To rerun it, check out that commit, copy the folder to `tests/json-api/tests/dx-shapes/`, and run `node tests/dx-shapes/measure.mjs` in `tests/json-api`.
- Shape 1 uses the proof of concept with no adapter. Shapes 2 and 3 each have an adapter, `api.ts`, that wraps the proof of concept.
- The selected shape is now the API of `packages/holodeck/src/program.ts`. The section "What the proof of concept took from this report" at the end lists the changes.

## Final suite runs (measured)

| run | mode | total | pass | todo | fail |
| --- | --- | --- | --- | --- | --- |
| last record | record | 181 | 175 | 6 | 0 |
| last replay | replay (`shouldRecord = false` in the bundle) | 181 | 175 | 6 | 0 |

The 6 todo tests are in the base. The shape tests add 23 tests: 13 shape tests and 10 runtime-error tests. The runtime-error tests assert only while the suite records. The last record run changed no fixture bytes. I ran the suite 6 times.

## The four tests

1. Read: GET user 1, and assert its attributes and its pets.
2. Mutation chain: PATCH user 1 to own both pets, then GET user 2. User 2 has no pets.
3. Create: POST a user with no id. The program assigns the id. GET the user by that id.
4. Error and override: GET user 99 gives 404. A mock answers the next PATCH with 409. The program answers the identical PATCH after it.

Shape 2 runs test 3 two times: one time with `ctx.mintId('user')`, and one time with an id from state.

## Numbers (measured, by `measure.mjs`)

Lines are non-blank, non-comment lines after `oxfmt`.

| | vision | direct | fetch |
| --- | --- | --- | --- |
| program-side lines (router, handlers, program) | 46 | 47 | 34 |
| sub-option lines (ids from state: second router, handler, program) | - | 22 | - |
| adapter lines (library code, not author code) | 0 | 102 | 94 |
| test file header (imports, `module`) | 7 | 7 | 7 |
| test 1 read | 7 | 7 | 7 |
| test 2 mutation chain | 15 | 15 | 15 |
| test 3 create | 8 | 8 | 8 |
| test 4 error and override | 12 | 12 | 12 |
| casts (`as`) in author code | 2 | 0 | 0 |
| non-null assertions (`!`) | 0 | 0 | 0 |
| explicit annotations | 3 | 3 | 0 |
| type arguments | 1 | 3 | 0 |
| module augmentations (`declare module`) | 0 | 0 | 1 |
| narrowing guards that the author writes (counted by hand) | 1 (3 lines) | 2 (6 lines) | 0 |
| expressions typed `any` in program code | 0 | 0 | 4 |
| expressions typed `unknown` in program code | 2 | 0 | 0 |

- In Shape 2, each annotation carries its type argument: `RouteHandler<'/api/user/:id'>`. The script counts it in both columns. The author writes the route pattern a second time, as a type.
- Shape 1 casts: `ctx.body as { data: SeedResource }` and `ctx.body as { data: Omit<SeedResource, 'id'> }`. Nothing checks either cast.
- Shape 1 narrowing: `if (id === null) throw` after `ctx.desiredId()`.
- Shape 2 narrowing: `if (!data || Array.isArray(data)) return 400` in PATCH and POST. `ctx.body.data` is `resource | resource[] | null`.
- Shape 3 `any`: `await request.json()` two times, and each `{ ...data, id }` built from it. The `any` flows into `ctx.push()` with no error.
- The test side has three `unknown` reads per shape, from the shared client helper types. They are the same in each shape.

Where the line gap comes from (measured from the files): Shape 3 has no `export const X: RouteHandler = { request(ctx) { ... } }` wrapper per handler, no behaviors block, and no narrowing guard. Shape 1 and Shape 2 are near equal. Shape 2 trades the behaviors block for the narrowing guards.

The test side is identical in all shapes, except the start line and one import. Test cost does not choose the shape (measured).

## Compile-time errors of the wrong calls (measured)

The script removes each `@ts-expect-error`, compiles the whole app with the repo's `tsc` (TypeScript 7.1.0-beta), and records the errors. `check:types` passes with the directives in place. So each caught wrong call stays caught.

| wrong call | vision | direct | fetch |
| --- | --- | --- | --- |
| (i) start a program with a typo | caught | caught | caught |
| (ii) handler returns the document without the wrapper | caught | caught | caught |
| (iii) handler reads a param that the pattern does not have | **not caught** | caught | caught |
| (iii-b) same, handler typed with no pattern | n/a | **not caught** | n/a |
| (iii-c) handler typed for one pattern, registered on another | n/a | caught | n/a |
| (iv) seed resource with no `id` | caught | caught | caught |
| (v) route or behavior for a method that does not exist | caught | caught | caught |

### vision

(i) `startProgram(context, usersAndPet)`:
```
TS2552: Cannot find name 'usersAndPet'. Did you mean 'usersAndPets'?
```
(ii) `request(ctx) { return { data: ctx.find('user', ctx.params.id) }; }`:
```
TS2322: Type '(ctx: ProgramContext) => { data: SeedResource | null; }' is not assignable to type '(ctx: ProgramContext, request: Request) => HandlerResult | Promise<HandlerResult>'.
  Type '{ data: SeedResource | null; }' is not assignable to type 'HandlerResult | Promise<HandlerResult>'.
```
(iii) `ctx.params.userId`: no error. `params` is `Readonly<Record<string, string>>`.

(iv) `seed: () => [{ type: 'user', attributes: { firstName: 'Chris' } }]`:
```
TS2741: Property 'id' is missing in type '{ type: string; attributes: { firstName: string; }; }' but required in type 'SeedResource'.
```
(v) `r.get(...)` in the router and `r.post(...)` in `behaviors`:
```
TS2551: Property 'get' does not exist on type 'RouteMap'. Did you mean 'GET'?
TS2551: Property 'post' does not exist on type 'BehaviorMap'. Did you mean 'POST'?
```

### direct

(i) the same as vision:
```
TS2552: Cannot find name 'usersAndPet'. Did you mean 'usersAndPets'?
```
(ii):
```
TS2322: Type '(ctx: DirectContext<"/api/user/:id">) => { data: SeedResource | null; }' is not assignable to type '(ctx: DirectContext<"/api/user/:id">, request: Request) => HandlerResult | Promise<HandlerResult>'.
  Type '{ data: SeedResource | null; }' is not assignable to type 'HandlerResult | Promise<HandlerResult>'.
```
(iii) with `RouteHandler<'/api/user/:id'>`:
```
TS2339: Property 'userId' does not exist on type 'Readonly<{ id: string; }>'.
```
(iii-b) with a bare `RouteHandler`: no error.

(iii-c) `r.GET('/api/pet/:petId', handlerTypedForUserId)`:
```
TS2345: Argument of type 'RouteHandler<"/api/user/:id">' is not assignable to parameter of type 'Registration<"/api/pet/:petId">'.
  Type 'RouteHandler<"/api/user/:id">' is not assignable to type 'RouteHandler<"/api/pet/:petId">'.
    Types of property 'request' are incompatible.
      Type '(ctx: DirectContext<"/api/user/:id">, request: Request) => HandlerResult | Promise<HandlerResult>' is not assignable to type '(ctx: DirectContext<"/api/pet/:petId">, request: Request) => HandlerResult | Promise<HandlerResult>'.
        Types of parameters 'ctx' and 'ctx' are incompatible.
          Type 'DirectContext<"/api/pet/:petId">' is not assignable to type 'DirectContext<"/api/user/:id">'.
            Types of property 'params' are incompatible.
              Property 'id' is missing in type 'Readonly<{ petId: string; }>' but required in type 'Readonly<{ id: string; }>'.
```
(iv) and (v): the same text as vision, without the behavior line.

### fetch

(i) `startProgram(context, 'dx-fetch-user-and-pets')`:
```
TS2345: Argument of type '"dx-fetch-user-and-pets"' is not assignable to parameter of type 'ProgramName'.
```
(ii) `(request, ctx) => ({ data: ctx.find('user', ctx.params.id) })`:
```
TS2322: Type '{ data: SeedResource | null; }' is not assignable to type 'Promise<Response> | Response'.
```
(iii) inline handler:
```
TS2339: Property 'userId' does not exist on type 'Readonly<{ id: string; }>'.
```
(iv) the same text as vision.

(v) `r.get('/api/user/:id', (request, ctx) => ...)`:
```
TS2551: Property 'get' does not exist on type 'RouteMap'. Did you mean 'GET'?
TS7006: Parameter 'request' implicitly has an 'any' type.
TS7006: Parameter 'ctx' implicitly has an 'any' type.
```

## Runtime error text (measured, record mode)

The `errors-test.ts` files assert these exact strings while the suite records.

(vi) A request with no matching route. The text is the same in all shapes, except the program name:
```
Holodeck: program "dx vision" has no route for GET api/user/1/pets (request #0). Add the route to the program's Router, or declare an override for this request with GET(this, 'api/user/1/pets', ...). The router defines: GET /api/user/:id, PATCH /api/user/:id, POST /api/user.
```

(vii) A handler that throws. The text is the same in all shapes, except the program name:
```
Holodeck: the route handler for GET /api/pet/:id in program "dx vision broken" threw while recording request #0. Cannot read properties of null (reading 'attributes')
```

The wrong calls that TypeScript does not catch:

- vision (iii), `ctx.params.userId`: **no error**. The request succeeds. The program records a 200 with `{"data":null}` into `.mock-cache`. The test gets `null` for the user.
- direct (iii-b): not run. The adapter passes the same `params` object, so the result is the same as vision (iii) (inferred).

Other runtime cases that the types let through:

- fetch, a name in the `ProgramRegistry` type that no module registered:
  ```
  Holodeck: startProgram() found no program registered as "dx-fetch-never-registered". Import the module that calls registerProgram() before the test runs. Registered: "dx-fetch-users-and-pets", "dx-fetch-broken".
  ```
- fetch, a PATCH body with no `data` key. `await request.json()` is `any`, so the handler compiles. The error comes from deep in the store:
  ```
  Holodeck: the route handler for PATCH /api/user/:id in program "dx-fetch-broken" threw while recording request #0. Holodeck: a program resource needs a string "type" and a string "id". Received {"id":"1"}. Use the shape { type: 'user', id: '1', attributes: { ... } }.
  ```
- direct, a GET handler that reads `ctx.body`. The adapter validates the body when the handler reads it:
  ```
  Holodeck: the route handler for GET /api/user/:id in program "dx direct broken" threw while recording request #0. Holodeck: the handler for GET /api/user/:id read ctx.body, and the request has no JSON:API document body. Received null. Send a body such as { "data": { "type": "user", ... } }.
  ```

## Failure reading (measured, one record run)

I forced two failures in each shape. Test 1 asserted the wrong last name. The PATCH handler had a realistic bug: `const user = ctx.find('users', ctx.params.id)!; ... user.attributes`. The run had 9 failures, not 6. Test 4 also reaches the broken PATCH handler. The output is the same in all three shapes, except the program name. This is the vision output, copied from the reporter:

```
	💥 Failed: 5.4ms DX | vision:read: a user has its attributes and its pets
		💥 Fail the attributes

		expected: {
          "firstName": "Chris",
          "lastName": "Dale"
}
		actual: {
          "firstName": "Chris",
          "lastName": "Thoburn"
}

	Error: the attributes
	    at Diagnostic.deepEqual (https://localhost:7357/assets/tests-CpRhdd10.js:7058:11)
	    at Object.<anonymous> (https://localhost:7357/assets/tests-CpRhdd10.js:32382:10)
	    at async runTest (https://localhost:7357/assets/tests-CpRhdd10.js:7369:3)
	    at async runModule (https://localhost:7357/assets/tests-CpRhdd10.js:7435:50)
	    at async start$1 (https://localhost:7357/assets/tests-CpRhdd10.js:7578:3)
	    at async start (https://localhost:7357/assets/tests-CpRhdd10.js:58136:2)
		✅ Pass the pets



	💥 Failed: 0.6ms DX | vision:mutation chain: a pet moves to another owner
		💥 Fail Unexpected Test Failure: Holodeck: the route handler for PATCH /api/user/:id in program "dx vision" threw while recording request #0. Cannot read properties of null (reading 'attributes')

		expected: true
		actual: false

	Error: Holodeck: the route handler for PATCH /api/user/:id in program "dx vision" threw while recording request #0. Cannot read properties of null (reading 'attributes')
	    at ProgramRun.answer (https://localhost:7357/assets/tests-CpRhdd10.js:31411:11)
```

The direct and fetch handler failures print the same lines, with `program "dx direct"` and `program "dx-fetch-users-and-pets"`. I removed the forced failures. The next record run passed and changed no fixture.

## Surprises

These came up while I wrote the code. Each one has its label.

1. **The handler's location is lost in all shapes** (measured). The proof of concept wraps the handler error in a new `Error` with `cause`. The reporter prints only the wrapper's stack, `at ProgramRun.answer`. The author sees the route and the message, but not the handler file and line. The fix is the same for each shape: keep the original stack.
2. **`ctx.find()` with an unknown type returns `null`** (measured). `ctx.find('users', '1')` did not throw. The bug surfaced one line later as a `TypeError`.
3. **A wrong param name records a wrong fixture in vision** (measured). `ctx.params.userId` gives `undefined`. The program answers 200 with `{"data":null}` and writes it to `.mock-cache`. Replay then serves the wrong data with no error.
4. **Typed params need `NoInfer`** (measured). My first Shape 2 adapter inferred the pattern type from the pattern and from the handler. A handler typed for `/api/user/:id` then passed on `/api/pet/:petId`. `NoInfer<Registration<P>>` fixed it. A shipped router must do the same.
5. **Typed params cost a repeated pattern when the handler lives in another module** (measured). Shape 2 needs `RouteHandler<'/api/user/:id'>` on each handler. Without it (iii-b), nothing is caught. Inline handlers (Shape 3, or an inline object in Shape 2) get typed params with no annotation.
6. **`Response.json()` adds a second content-type header to the fixture** (measured). The fetch fixture has `"content-type":"application/json"` and `"Content-Type":"application/vnd.api+json"`. The server adds its header with a different case. The client did not break here. A shipped adapter must normalize headers.
7. **A web `Response` drops the default statuses** (measured from the code I had to write). `Response.json()` is always 200. The author must write `{ status: 201 }` for a create. The `{ body }` result gets 201 and 204 from the proof of concept for free.
8. **`Response.json(data: any)` checks nothing** (measured). Any value compiles as a body.
9. **The registered-name check depends on what the compiler sees** (measured). My first wrong-call compile included only the wrong-call files. The `declare module` augmentation in `program.ts` was then not in the program, and `ProgramName` became `never`. The full app compile works. The type error also does not list the valid names, as the vision error does with "Did you mean".
10. **A registered name needs a bare side-effect import** (measured). The fetch test file must have `import './program';`, or `startProgram` fails at runtime. `oxfmt` moved that import to line 1 of the file.
11. **A typed body still needs a guard** (measured). Shape 2 removed both casts. But `data` is `resource | resource[] | null`, so each single-resource handler has a 3-line guard. The guard is real work: it returns a 400 on a bad body. The vision cast does nothing at runtime.
12. **The `id` behavior is a program-wide constant** (inferred from `program.ts` line 523, not run). `r.POST('/api/user', { id: '3' })` gives id 3 to every POST in every test that uses the program. A second POST in one test upserts into user 3. The test asserts `'3'`, but the cause is in the program definition, two files away.
13. **Ids from `findAll().length + 1` can collide** (inferred, not run). After a remove, the next id can equal an existing id. `ctx.push` merges, so the collision is silent. `ctx.mintId()` uses the highest numeric id plus one, so a remove cannot cause a collision.
14. **Lazy thunks do keep handlers out of the main bundle** (measured from `dist-test/assets`). Vision's handlers are a separate 711-byte chunk. Direct's handlers and fetch's inline handlers are in the main bundle. Replay does not call the thunk, so it does not fetch the chunk (inferred from `ProgramRun.load`). The saving is small for one handler file.
15. **The RFC's `HandlerResult.body: ObjectValue` rejects `{ data: ctx.find(...) }`** (from the proof of concept's own comment). The proof of concept widened it to `Record<string, unknown> | null`. The RFC text still says `ObjectValue`.
16. **The test side has no shape cost** (measured). The four tests have the same line counts in every shape. Only the start line changes.

## Per-decision evidence

### Handler registration

| | lazy thunk only (vision) | handler object or thunk (direct) | inline function (fetch) |
| --- | --- | --- | --- |
| route line | `r.GET(p, async () => (await import('./handlers/user')).GET)` | `r.GET(p, User.GET)` | `r.GET(p, (request, ctx) => ...)` |
| wrong param (iii) | not caught | caught, if the handler repeats the pattern as a type | caught, with no annotation |
| handler on the wrong route (iii-c) | not caught | caught | n/a |
| bundle | own chunk, not loaded in replay | main bundle | main bundle |
| handler file and line on a throw | lost | lost | lost |

### Handler result

| | `{ body, status?, headers? }` (vision, direct) | web `Response` (fetch) |
| --- | --- | --- |
| default status | 200, 201 for a create, 204 for no body | always 200 unless the author sets it |
| body type | `Record<string, unknown> \| null` | `any` |
| fixture headers | one `Content-Type` | two content-type headers |
| (ii) error | 2-line TS2322 | 1-line TS2322 |
| reserved RFC B members on the handler | fit on the object | no object to put them on |

### Request body access

| | `unknown` and a cast (vision) | typed document (direct) | `await request.json()` (fetch) |
| --- | --- | --- | --- |
| casts | 2 | 0 | 0 |
| guards | 0 | 2 (6 lines) | 0 |
| loose types in handlers | 2 `unknown` | 0 | 4 `any` |
| a bad body | error from deep in the store (inferred: same path as fetch) | clear error that names the handler | error from deep in the store (measured) |

### Program start

| | program object (vision, direct) | registered name (fetch) |
| --- | --- | --- |
| typo error | `Cannot find name 'usersAndPet'. Did you mean 'usersAndPets'?` | `not assignable to parameter of type 'ProgramName'` |
| extra author code | none | a `declare module` block and a side-effect import |
| a name with no registration | cannot happen | compiles, fails at runtime |
| go to definition | works | lands on the registry type |

### Server-assigned ids

| | `id` and `patch` behaviors (vision) | from state (direct) | `ctx.mintId` (direct) |
| --- | --- | --- | --- |
| author code | 3 lines of behaviors and a 3-line null guard | 1 expression | 1 call |
| where the id comes from | the program definition, apart from the handler | the handler | the handler |
| two creates in one test | same id (inferred) | distinct ids | distinct ids |
| create after a remove | n/a | can collide (inferred) | no collision |
| test side | asserts `'3'` | asserts `'3'` | asserts `'3'` |

## Recommendation, per decision (judgment)

1. **Handler registration: accept a handler object or a lazy thunk (Shape 2), with typed params.** The router takes `RouteHandler<P>`, with `NoInfer` on the handler. An inline handler object gets typed params with no annotation. A handler in its own module repeats the pattern as a type argument, or it falls back to string params. Keep the thunk for authors who want handlers out of the main bundle. The measured saving is small, so the thunk should not be the only form.
2. **Handler result: keep `{ body, status?, headers? }`.** It gives the default statuses, one content-type header, a partly typed body, and a place for the RFC B members. The only gain of `Response` is that MSW users know it.
3. **Request body: typed JSON:API document, validated when read.** It removes the casts and gives a clear error for a bad body. Add one helper for the single-resource case, so a PATCH or POST handler does not repeat the 3-line guard. Keep the raw `Request` as the second argument.
4. **Program start: the program object.** It needs no registration, no side-effect import, and no `declare module`. Its typo error names the right program. The registered name lets a missing import through to runtime.
5. **Server-assigned ids: `ctx.mintId(type)` as the default.** The id comes from the handler that creates the record, and two creates in one test get two ids. Drop the `id` behavior from Phase 2, unless a test needs a fixed, non-sequential id. That use case did not come up in these four tests.

Also fix these in the proof of concept, whichever shape wins:

- Keep the handler's stack when a handler throws (surprise 1).
- Decide if `ctx.find()` with an unknown type throws (surprise 2).
- Update the RFC's `HandlerResult.body` type (surprise 15).

## Limits of this evidence

- One author wrote all three shapes in one session, with the proof of concept fresh in mind. The line counts measure the shapes, not learning time.
- Four tests on one small world. Bulk operations, includes, and deletes were not part of the four tests.
- Surprises 12 and 13 are inferred from the code, not run.

## What the proof of concept took from this report

Each line names the test in `tests/integration/holodeck/program-test.ts` that proves the change.

- A router method accepts a route handler object or a function that returns one. `RouteHandler<P>` types `ctx.params` from the pattern, with `NoInfer` on the handler. Test: "a wrong call in a route handler fails while recording, with a message that names the fix" (two `@ts-expect-error` lines).
- The handler result stays `{ body, status?, statusText?, headers? }`.
- `startProgram` takes the program object. Test: "startProgram rejects each wrong call with a message that names the fix".
- `ctx.mintId(type)` replaces `ctx.desiredId()`. The `id` and `patch` behaviors are reserved names. Tests: "mintId gives each created resource the next id, and does not use an id again", "a program that sets a reserved behavior fails when it boots".
- `ctx.bodyResource()` gives the resource object of the request body, and `ctx.body` stays `unknown`. This is the helper that recommendation 3 asks for, without a typed `ctx.body`.
- Surprise 1: a handler error keeps its own stack. Surprise 2: `ctx.find()` throws for a type with no schema. Surprise 3: `ctx.params` throws for a name that the pattern does not have. Test: "a wrong call in a route handler fails while recording, with a message that names the fix".
