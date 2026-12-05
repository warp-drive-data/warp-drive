# Use HoloPrograms in Tests

Use this skill whenever a test makes several requests that depend on each other, and
`@warp-drive/holodeck` is already wired into the suite. A mock answers one request. A HoloProgram
answers every request a test makes, from a store that behaves like the API: a seed gives it the
starting data, and route handlers read and change that data. A test that reads a user, changes
it, and reads it again needs one program and no mock.

A program runs only while the suite records, which is what a local run does. Holodeck writes each
answer to `.mock-cache` like any fixture. A replayed suite, which is what CI runs, starts no
program and reads those fixtures.

The test itself does not change, except for one line. It keeps `new MockServerHandler(this)` in
its request manager, it builds its URLs as before, and it sends each request as before.

## Steps

1. Give the program a store. `store` is a function that returns a new `Store` with the
   application's own schemas. The program store is separate from the store under test.
2. Write the seed: an array of JSON:API resource objects, each with a `type` and an `id`, and no
   `lid`.

   ```ts
   import type { Seed } from '@warp-drive/holodeck/program';

   const seed: Seed = [
     { type: 'user', id: '1', attributes: { firstName: 'Chris' }, relationships: { pets: { data: [{ type: 'pet', id: '1' }] } } },
     { type: 'pet', id: '1', attributes: { name: 'Rey' }, relationships: { owner: { data: { type: 'user', id: '1' } } } },
   ];
   export default seed;
   ```

   The program store needs no `links`. Add `links` to a relationship only if the application's
   store reads the response and its schema puts that relationship in `linksMode`. In that case,
   write the links in the seed, as the real API sends them. A write keeps them. In the same
   case, a handler that creates a resource adds the links of that resource. In each other case,
   leave links out.
3. Write a route handler for each method and URL pattern. A handler is an object with a
   `request(ctx, request)` method. It returns `{ body }`, where `body` is the JSON document of the
   response, or `null` for a response with no content.

   ```ts
   import type { RouteHandler } from '@warp-drive/holodeck/program';

   export const GET: RouteHandler<'/api/user/:id'> = {
     request(ctx) {
       const user = ctx.find('user', ctx.params.id);
       if (!user) {
         return { status: 404, body: { errors: [{ status: '404', title: 'Not Found' }] } };
       }
       return { body: { data: user } };
     },
   };

   export const PATCH: RouteHandler<'/api/user/:id'> = {
     request(ctx) {
       ctx.push({ ...ctx.bodyResource(), id: ctx.params.id });
       return { body: { data: ctx.find('user', ctx.params.id) } };
     },
   };

   export const CREATE: RouteHandler = {
     request(ctx) {
       const id = ctx.mintId('user');
       ctx.push({ ...ctx.bodyResource(), id });
       return { body: { data: ctx.find('user', id) } };
     },
   };
   ```

   The type argument of `RouteHandler` is the route pattern. It types `ctx.params`. Leave it out
   and `ctx.params` is a record of strings.

   The context has:

   - `ctx.params`: the named groups of the URL pattern, such as `ctx.params.id`. A name that the
     pattern does not have throws.
   - `ctx.query`: the `URLSearchParams` of the request.
   - `ctx.bodyResource()`: the resource object in `data` of the request body, as
     `{ type, id?, attributes?, relationships? }`. It throws if the body has none. A resource in a
     create request has no `id`.
   - `ctx.body`: the parsed JSON of the request body, or `null`, for a body of another shape. Its
     type is `unknown`.
   - `ctx.find(type, id)`: one resource object, or `null`.
   - `ctx.findAll(type)`: every resource object of a type.
   - `ctx.findRelated(type, id, relationship)`: the resource objects that one relationship of a
     resource points to, as an array in the order of the relationship. A to-one relationship
     gives an array with one resource. The array is empty if the relationship is empty or the
     store does not have the resource. For the pets of a user, write
     `ctx.findRelated('user', ctx.params.id, 'pets')`.
   - `ctx.push(resource)` or `ctx.push([resources])`: writes resources. A write creates a
     resource that the store does not have. A write merges into a stored resource, so attributes
     and relationships it does not name keep their values. A write to one side of a relationship
     also changes the other side: after a pet with an `owner` is written, the `pets` of that user
     include it, at the end of the list.
   - `ctx.remove(type, id)`: deletes a resource, and removes it from each relationship. It does
     nothing for an id that the store does not have.
   - `ctx.mintId(type)`: the id for a resource that the handler creates. It is one more than the
     highest numeric id of that type, as a string, and it does not give an id again.
   - `ctx.store`: the program store itself.

   A resource object that `ctx.find` or `ctx.findAll` returns has the seed shape:
   `{ type, id, attributes?, relationships? }`. The `data` of a relationship is one
   `{ type, id }`, an array of them, or `null`.

   The default status is 200 for a `GET`, a `HEAD`, or a `QUERY`. For a `POST` it is 201. For a
   `PUT`, a `PATCH`, or a `DELETE` it is 200. For these four methods it is 204 when `body` is
   `null`. Set `status` only for another status.
4. Map each route in a `Router`. The second argument is the handler, or a function that returns
   it. Use a function with `import()` for a handler in its own module, so that the module loads
   only when a request needs it.

   ```ts
   import { Router } from '@warp-drive/holodeck/program';

   export const router = new Router((r) => {
     r.GET('/api/user/:id', async () => (await import('./handlers/user')).GET);
     r.PATCH('/api/user/:id', async () => (await import('./handlers/user')).PATCH);
     r.POST('/api/user', async () => (await import('./handlers/user')).CREATE);
     r.DELETE('/api/user/:id', {
       request(ctx) {
         ctx.remove('user', ctx.params.id);
         return { body: null };
       },
     });
   });
   ```

   The methods are `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD` and `QUERY`. A pattern starts
   with a slash and matches the whole path of the request URL, and `:id` matches one path
   segment. So `/api/user/:id` does not match `/api/user/1/pets`. If two patterns match one URL,
   such as `/api/user/me` and `/api/user/:id`, the route that the router defines first answers,
   so put the more specific route first. The origin and the query string take no part in the
   match.
5. Create the program. The `name` appears in error messages and in the fixture metadata. It does
   not need to be unique, and it is not part of a fixture path.

   ```ts
   import { createProgram } from '@warp-drive/holodeck/program';

   export const usersAndPets = createProgram({
     name: 'users and pets',
     store: () => createStore(),
     seed: async () => (await import('./seeds/users-and-pets')).default,
     router,
   });
   ```
6. Start the program in the test, at any point before the first request. Pass the program object.
   `startProgram` is synchronous. Each test gets its own program store, which starts from the
   seed.

   ```ts
   import { startProgram } from '@warp-drive/holodeck/program';

   test('renames a user', async function (assert) {
     startProgram(this, usersAndPets);
     const manager = new RequestManager().use([new MockServerHandler(this), Fetch]);
     const url = buildBaseURL({ resourcePath: 'api/user/1' });

     const renamed = await manager.request<UserDocument>({
       url,
       method: 'PATCH',
       body: JSON.stringify({ data: { type: 'user', id: '1', attributes: { firstName: 'Christopher' } } }),
     });

     assert.equal(renamed.response?.status, 200, 'the status');
     assert.equal(renamed.content.data.attributes.firstName, 'Christopher', 'the new name');
   });
   ```

   A request body is a string, so use `JSON.stringify`. A response with a status of 400 or
   higher rejects the request, and the error has a `status` and a `content`.
7. Run the suite locally to record the fixtures, then commit the `.mock-cache` files it writes,
   per [Mock HTTP Requests in Tests](./mock-http-requests-in-tests.md). Prove replay with
   `CI=1 pnpm build:tests && CI=1 pnpm test`. After each change to a seed or a handler, do this
   step again, because CI replays the old fixtures until you do.

## Change one test

- To answer one request with a fixed response, declare a mock in the same test, after
  `startProgram` and before the request. The mock answers the next request with its method and
  URL, and the program answers the others. A request that a mock answers does not change the
  program store. A mock that no request reaches fails the test.

  ```ts
  import { GET } from '@warp-drive/holodeck/mock';

  startProgram(this, usersAndPets);
  await GET(this, 'api/user/1', () => ({ data: { type: 'user', id: '1', attributes: { firstName: 'Mocked' } } }));
  // the first GET of api/user/1 gets the mock, and the second GET gets the program's answer
  ```
- To change the data for one test, call `updateProgram` after `startProgram`. It takes a function
  that returns resource objects, and it writes them as `ctx.push` does.

  ```ts
  import { updateProgram } from '@warp-drive/holodeck/program';

  await updateProgram(this, () => [
    { type: 'pet', id: '3', attributes: { name: 'Muffin' }, relationships: { owner: { data: { type: 'user', id: '1' } } } },
  ]);
  ```

## Change one program

A program can adjust a route without a change to the shared handler. `behaviors` names the exact
method and pattern of a route.

```ts
export const slowAndFlaky = createProgram({
  name: 'slow and flaky',
  store: () => createStore(),
  seed: async () => (await import('./seeds/users-and-pets')).default,
  router,
  behaviors: (r) => {
    r.GET('/api/pet/:id', { responseDelay: 50 });
    r.PATCH('/api/user/:id', [{}, { error: { status: 409, body: { errors: [{ status: '409', title: 'Conflict' }] } } }]);
  },
});
```

- An object applies to every request that the program serves on the route.
- An array applies one entry to each request in turn, counted from the start of each test. An
  empty entry changes nothing. Here the first `PATCH` of a test succeeds, the second gets the 409,
  and each later one succeeds.
- `error` sends that response, and the handler does not run. Its status is 400 or higher.
- `requestDelay` and `responseDelay` are milliseconds. Replay waits for their sum.
- `after(ctx, request)` runs when the response reaches the application.

## If a test fails

Each error from a program starts with `Holodeck:` and names the fix. A request with no matching
route fails with a message that lists the routes of the program. A request that fails with
`No meta was found` in CI has no committed fixture: run the test locally and commit `.mock-cache`.
