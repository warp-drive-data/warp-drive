---
url: https://canary.warp-drive.io/pr-preview/pr-11256/guides/the-manual/cookbook/migrate-from-mirage-to-holodeck.md
description: >-
  Add holodeck next to ember-cli-mirage or miragejs, convert the test suite one
  module at a time on legacy adapters or request builders, and replay the
  committed .mock-cache fixtures in CI.
---

# Migrating from Mirage to Holodeck

This recipe is for a team whose tests use ember-cli-mirage or miragejs and who wants to move them
to [holodeck](/guides/the-manual/testing/index.md). It adds holodeck next to Mirage, converts one
test, and then maps the Mirage patterns you meet next onto holodeck mocks. At the end, holodeck
answers the requests that Mirage answered, the recorded fixtures are committed under
`.mock-cache`, and CI replays them.

:::warning Checked against the canary channel
Each step and each error text on this page comes from a real run with
`@warp-drive/holodeck@0.1.0-alpha.102`, the `canary` channel: two migrations, and a prototype app
for the failures that a migration does not meet. One migrated app is a classic app on
ember-cli 4.12, ember-data 4.12.8, ember-cli-mirage 3.0.4, and legacy adapters. The other is a
Vite app on ember-cli 7.4, **_War&#x70;_&#x44;rive** 5.8, miragejs 0.1.48, and request builders.

The `latest` channel has `0.1.1`, an older build that does not report an unused mock. This page
does not describe it. Where this page says "a defect in holodeck
`0.1.0-alpha.102`", a newer canary can have the correction. To find out, remove the workaround,
delete the fixtures of that test, and record again.
:::

## Before you start

Check these before you change a file.

* Your tests run on Node 26.13 or newer. Testem starts holodeck in its own process, and the canary
  declares `node >= 26.13.0`. On Node 26, ember-cli 4.12 prints a warning that it is not tested
  against that version. It then builds and runs the tests. Its production build fails on Node 26
  with `util.isRegExp is not a function`, so run only the test job on Node 26.

* `mkcert` is installed. You make the local certificate after step 1 of the setup, as
  [Trust a local certificate](/guides/the-manual/testing/server-setup.md#trust-a-local-certificate)
  shows. With npm, see [`ensure-cert` prints nothing](#ensure-cert-prints-nothing) first. CI
  starts holodeck too, so CI needs the same Node version, `mkcert`, and the certificate step.

* You know how each request leaves your app. Holodeck answers only the requests that carry its
  test id, which is the `__xTestId` query parameter.

  | How the app sends the request | What gives the request its test id |
  | --- | --- |
  | `store.request`, or a [`RequestManager`](/api/@warp-drive/core/classes/RequestManager) | [`MockServerHandler`](/api/@warp-drive/holodeck/classes/MockServerHandler) in the chain |
  | A legacy adapter: `store.findRecord`, `store.query`, `record.save()` | [`installAdapterFor`](/api/@warp-drive/holodeck/functions/installAdapterFor) |
  | `fetch` called directly (also the one from `ember-fetch`), or a service that wraps `fetch` | Nothing. See [Requests outside the store](#requests-outside-the-store) |

* This page replaces Mirage in tests. If Mirage also serves your app under `ember serve`, that
  stays as it is for now. A replacement there is in the scope of the HoloPrograms RFC
  ([#11205](https://github.com/warp-drive-data/warp-drive/pull/11205)).

Mirage has no such list. Its Pretender interceptor replaces `XMLHttpRequest` and `window.fetch`
inside the page, so it catches each request the page makes.

## How a holodeck mock differs from a Mirage route

A Mirage route handler runs on each request, in each run, and computes its response from an
in-memory database. A holodeck mock is declared inside one test, for one request. Its response
function runs only while the suite records, and the result is written to disk as a fixture. Replay
serves that fixture and never calls the function. Holodeck has no route table and no database, and
none of your code runs per request.

Two rules follow from that. First, the fixture key counts the earlier requests with the same
method and URL. Two requests to the same URL in one test need two mocks, declared in the order the
requests happen. Second, a mock that the test declares but never requests fails the test. Mirage
let unused routes stay in `mirage/config.js`. Holodeck treats an unused mock as a mistake.
[Recording and replaying](/guides/the-manual/testing/record-and-replay.md) covers the two modes,
and [Writing mocks](/guides/the-manual/testing/writing-mocks.md) covers the rules for a match.

## Set up holodeck next to Mirage

Do these five steps one time. They change no Mirage test, and the whole suite stays green.

### 1. Install the packages

```sh
pnpm add -D -E @warp-drive/holodeck@canary
```

[Server setup](/guides/the-manual/testing/server-setup.md#install-the-package) has the command
for other package managers. The canary declares exact peer versions on `@warp-drive/core`,
`@warp-drive/legacy`, and `@warp-drive/utilities`. For `0.1.0-alpha.102` that version is
`5.10.0-alpha.26`. Holodeck's own code does not import those packages, so an app on ember-data 4
does not add them to its `package.json`. To install the version this page was checked against, use
`@warp-drive/holodeck@0.1.0-alpha.102` in the command.

If your app already uses **_War&#x70;_&#x44;rive** 5, your package manager reports an unmet peer when the
versions differ. The Vite app on this page stayed on 5.8.2, and its build and its tests passed
with that warning. Move your `@warp-drive/*` packages to the matching canary to remove it.

If your app is on ember-data 4 and has no `@warp-drive/*` package, add the build config too.
Holodeck's browser code reads build-time flags that a **_War&#x70;_&#x44;rive** build sets.

```sh
pnpm add -D -E @warp-drive/build-config@canary
```

Then call its `setConfig` in `ember-cli-build.js`, after `new EmberApp(...)` and before
`return app.toTree()`. This is not the `setConfig` of holodeck that step 4 uses.

```js
const { setConfig } = require('@warp-drive/build-config/cjs-set-config.cjs');
setConfig(app, __dirname, {});
```

Without that call the test build fails with
`TypeError: .../holodeck/dist/index.js: Cannot read properties of undefined (reading 'env')`. This
page was checked with `@warp-drive/build-config@5.10.0-alpha.26`.

Make the local certificate now, as
[Trust a local certificate](/guides/the-manual/testing/server-setup.md#trust-a-local-certificate)
shows.

### 2. Start the mock server with the test run

Change `testem.js` (`testem.cjs` in a Vite app) to export an async function that starts holodeck
and then returns the config you already have. If the file has an `if (typeof module ...)` block
around `module.exports`, you can keep that block around the new export.

```js
const config = {
  // ... the testem config you already have
};

module.exports = async function () {
  const holodeck = (await import('@warp-drive/holodeck')).default;
  await holodeck.launchProgram({ port: 7358 });

  process.on('beforeExit', async () => {
    await holodeck.endProgram();
  });

  return config;
};
```

[Server setup](/guides/the-manual/testing/server-setup.md#with-testem) explains the launcher. The
examples on this page use port `7358`. Holodeck listens only on the port you give it.

### 3. Serve the mock server from the origin of the test page

Mirage answered inside the page. Your app's requests in tests are thus relative URLs such as
`/api/posts`, and they can carry any header. Keep both properties: put holodeck behind the server
that serves the test page. The Mirage tests and the converted tests then use the same URLs. The
browser sends no CORS preflight, and a header such as `Authorization` causes no failure.

1. Copy `forward-to-holodeck.mjs` from
   [Common setups](/guides/the-manual/testing/common-setups/index.md#the-forwarder) into the root
   of the app. It is a middleware of about 30 lines. It sends each request that has `__xTestId`,
   and each recording, to `https://localhost:7358`. All other requests continue as before. Its
   `tls` line makes Node trust the certificate from `mkcert`. For a different port, call
   `forwardToHolodeck({ host: 'https://localhost:<port>' })` where you mount it in the next item.
   The new files are Node code for the test server, and the lint of your app can report them.
   * In an app from the Vite blueprint, ESLint reports `forward-to-holodeck.mjs` with the rules
     `n/no-unsupported-features/node-builtins` and `warp-drive/no-external-request-patterns`.
     Turn those rules off for that file, and format it with Prettier.
   * In a classic app on ember-cli 4.12, ESLint skips `.mjs` files. It reports
     `lib/holodeck-forwarder/index.js` and `ember-cli-build.js` with the rules
     `n/no-unsupported-features/es-syntax`, `n/no-unpublished-import`, and `n/no-missing-require`.
     Turn those rules off for those two files.
2. Mount the forwarder in the server that serves the test page.

In a Vite app, where the `test` script runs `vite build` and then `testem ci`, use the
`middleware` option as [Testem](/guides/the-manual/testing/common-setups/testem.md) shows. Change
the last line of the function from step 2.

```js
  const { forwardToHolodeck } = await import('./forward-to-holodeck.mjs');
  return { ...config, middleware: [(app) => app.use(forwardToHolodeck())] };
```

In a classic app, `ember test` ignores the `middleware` option of `testem.js`, because ember-cli
sets that option from its addons. Use an in-repo addon. Run
`ember generate in-repo-addon holodeck-forwarder`, then replace `lib/holodeck-forwarder/index.js`.
In ember-cli 4.12 the generator also runs the `lint:fix` script of the app. Revert the changes that
the script makes to other files.

```js
'use strict';

module.exports = {
  name: require('./package').name,

  testemMiddleware(app) {
    const forwarder = import('../../forward-to-holodeck.mjs').then((m) => m.forwardToHolodeck());
    app.use((req, res, next) => {
      forwarder.then((forward) => forward(req, res, next), next);
    });
  },
};
```

If you cannot put holodeck behind the test server, see
[If the mock server stays on its own origin](#if-the-mock-server-stays-on-its-own-origin).

### 4. Give each test an id

Add the holodeck hooks to `tests/test-helper.js`, at module level, so that they run before
`start()`. In a Vite app that file only defines `start()`, and `tests/index.html` calls it.

```js
import * as QUnit from 'qunit';
import { setConfig, setTestId } from '@warp-drive/holodeck';

setConfig({ host: '' });
QUnit.hooks.beforeEach(function (assert) {
  setTestId(this, assert.test.testId);
});
QUnit.hooks.afterEach(function () {
  setTestId(this, null);
});
```

If the file already imports `QUnit`, keep one import.

The empty host makes [`setConfig`](/api/@warp-drive/holodeck/functions/setConfig) send each
recording to `/__record` on the origin of the test page.
[`setTestId`](/api/@warp-drive/holodeck/functions/setTestId) runs for the Mirage tests too and
does not change them.
[Test framework integration](/guides/the-manual/testing/test-framework-integration.md) explains
both calls.

### 5. Run the suite

Run your usual test command. Holodeck prints its banner, with
`Serving Holodeck HTTP Mocks from https://localhost:7358`, and each Mirage test passes as
before. No test uses holodeck yet.

## Convert one test

Start with a rendering test that seeds data with `server.createList` and renders a component that
makes one [`GET`](/api/@warp-drive/holodeck/mock/functions/GET). Here is the Mirage version.

```js
import { setupMirage } from 'ember-cli-mirage/test-support';

module('Integration | Component | post-list', function (hooks) {
  setupRenderingTest(hooks);
  setupMirage(hooks);

  test('pagination reports the true total', async function (assert) {
    this.server.createList('post', 25, { authorId: '42' });
    await render(hbs`<PostList @authorId="42" />`);
    assert.dom('[data-test-pagination]').includesText('of 25 entries');
  });
});
```

The total in that test comes from a Mirage handler that filters the database, slices one page, and
computes `meta`. Holodeck does none of that. The holodeck version declares the page that the
component requests, already filtered, with its `meta` written out.

```js
import { installAdapterFor } from '@warp-drive/holodeck';
import { GET } from '@warp-drive/holodeck/mock';

function post(i) {
  return { type: 'posts', id: String(i), attributes: { 'author-id': '42', title: `Post ${i}` } };
}

module('Integration | Component | post-list', function (hooks) {
  setupRenderingTest(hooks);
  hooks.beforeEach(function () {
    installAdapterFor(this, this.owner.lookup('service:store'));
  });

  test('pagination reports the true total', async function (assert) {
    await GET(this, 'api/posts?author=42&page=1&per_page=10', () => ({
      data: Array.from({ length: 10 }, (_, i) => post(i + 1)),
      meta: { total: 25 },
    }));
    await render(hbs`<PostList @authorId="42" />`);
    assert.dom('[data-test-pagination]').includesText('of 25 entries');
  });
});
```

The module does not call `setupMirage`, so no Mirage server starts for it. If
`ENV['ember-cli-mirage'].autostart` is set, Mirage starts for each test, so turn that option off for
the test environment first. The `beforeEach` hook is for an app on legacy adapters. For
`store.request`, replace that hook as [With request builders](#with-request-builders) shows.

Three parts of the mock must agree with your app.

* **The URL** is the path the app requests, without the origin and without a leading slash.
  The `namespace` of your adapter, which is also Mirage's `namespace`, is part of that path. An
  app whose requests go to `/api/posts` declares `api/posts`.
* **The query string** is the exact text the app sends. Legacy adapters and request builders both
  sort the parameters by name. See [Query strings](#query-strings).
* **The payload** is what your API sends, and what your Mirage serializer sent. The `post`
  function above writes `posts` and `author-id`, the default of Mirage's `JSONAPISerializer`. If
  your Mirage serializer wrote `post` and `authorId`, write those.

The mock helpers `GET`, [`POST`](/api/@warp-drive/holodeck/mock/functions/POST),
[`PATCH`](/api/@warp-drive/holodeck/mock/functions/PATCH),
[`PUT`](/api/@warp-drive/holodeck/mock/functions/PUT),
[`DELETE`](/api/@warp-drive/holodeck/mock/functions/DELETE), and
[`HEAD`](/api/@warp-drive/holodeck/mock/functions/HEAD) come from `@warp-drive/holodeck/mock`.
`setConfig`, `setTestId`, `installAdapterFor`, and `MockServerHandler` come from
`@warp-drive/holodeck`.

Now record, replay, and commit.

1. Run the test with `CI` unset, for example `ember test --filter "post-list"`. Make sure that your
   shell does not set `CI`. In a Vite app, `testem ci` has no filter option, so run the whole suite.
   That run records, and the Mirage tests record nothing. The `GET` call posts its response to the
   mock server, and the test passes.
2. Look in `.mock-cache/` in the root of the app. The server wrote one directory per request,
   with the status and the headers in `res.meta.json` and the compressed payload in `res.body.br`.

   ```
   .mock-cache/
     <test id>/
       GET::api_posts?author=42&page=1&per_page=10::0/
         res.meta.json
         res.body.br
   ```

   The test id is the QUnit id of the test, a hash of the module name and the test name.
   `git status` shows the directory that a record run adds. For a mock with a `body` option, the
   two files have a hash of the body in place of `res`.
3. Run the test in replay mode. The mode is compiled into the test build, so set `CI=1` on a
   command that builds. `CI=1 ember test` builds each time. So does `CI=1 pnpm test` in an app
   from the Vite blueprint, where the `test` script starts with `vite build`. In replay the
   response function does not run, and the server answers from the fixture.
   [Recording and replaying](/guides/the-manual/testing/record-and-replay.md) explains the flag.
4. Commit `.mock-cache` in the same change as the test.

Holodeck does not delete a fixture when you change or remove its mock. The request of the app
still finds the old fixture on disk, and the test passes although the mock is now wrong. After you
change the URL or the `body` option of a mock, or remove a mock, delete the directory of that test
in `.mock-cache`. Then record again. A change to a response function needs no delete, because a
record run writes that fixture again.

If the module has more tests, convert them in the same change. A module without `setupMirage`
has no Mirage server for the tests that still need one. To convert a module in parts, move the
converted tests to a second `module()` in the same file.

### With request builders

A request from `store.request` goes through the store's `RequestManager`, and `installAdapterFor`
does nothing for it. The handler chain of the store needs a `MockServerHandler` that holds the
test context. The app builds its store service one time, when the file loads, with no test
context. Thus each test of a converted module registers its own store.

Export the options of your store from `app/services/store.js`.

```js
import { JSONAPICache } from '@warp-drive/json-api';
import { useLegacyStore } from '@warp-drive/legacy';

export const storeOptions = {
  cache: JSONAPICache,
  handlers: [],
  schemas: [],
};

export default useLegacyStore(storeOptions);
```

Then add `tests/helpers/holodeck.js`.

```js
import { MockServerHandler } from '@warp-drive/holodeck';
import { useLegacyStore } from '@warp-drive/legacy';
import { storeOptions } from 'my-app/services/store';

export function setupHolodeck(hooks) {
  hooks.beforeEach(function () {
    this.owner.register(
      'service:store',
      useLegacyStore({
        ...storeOptions,
        handlers: [new MockServerHandler(this), ...storeOptions.handlers],
      })
    );
  });
}
```

A converted module calls `setupHolodeck(hooks)` where it called `setupMirage(hooks)`. The store
of the app is not changed, and a production build has no holodeck code.
[Client setup](/guides/the-manual/testing/client-setup.md) explains the handler.

## Patterns

### Lists and factories

A factory becomes a plain function that returns a JSON:API resource object, like `post` above,
or one of your app's own payload builders. `server.createList` becomes a response function that
maps over the ids you need. `server.create` for a record that the test then changes becomes a
`GET` mock and a `findRecord`. An assertion that read `server.db` reads the constants the test
declared instead, so the seed and the assertion share one value. A value that a factory took from
faker or from the current date is recorded one time and replays unchanged, so write fixed values.

### Query strings

Mirage routes matched a path and let the handler read `request.queryParams`. Holodeck matches the
path and the query string together, as text. Declare one mock per query the test makes, and return
data that is already filtered.

```js
await GET(this, 'api/posts?author=42&sort=-created-at', () => ({
  data: [1, 2, 3].map((i) => ({ type: 'posts', id: String(i), attributes: { 'author-id': '42' } })),
}));
```

Legacy adapters and request builders sort the parameters by name, so `{ sort, author }` is sent as
`author=42&sort=-created-at`. A URL that your own code builds keeps the order of that code.

Write the query the way the mock server reads it. The server reads the query through
`URLSearchParams`, which percent-encodes square brackets and commas. A JSON:API filter is thus
`filter%5Btitle%5D=Hello`, and an include list is `include=author%2Ccomments`. See
[Write the URL the way the server will see it](/guides/the-manual/testing/writing-mocks.md#write-the-url-the-way-the-server-will-see-it).

:::warning A space in a value
`URLSearchParams` writes a space as `+`. Request builders send `+` too, so `Hello+world` in the
mock matches. A legacy adapter sends `%20`. Holodeck then finds no fixture for a mock that says
`%20`, and it reports a mock that says `+` as never requested. This is a defect in holodeck
`0.1.0-alpha.102`. Until there is a correction, declare the mock with `+`, and add these lines to
the test that makes the request.

```js
const adapter = this.owner.lookup('service:store').adapterFor('post');
const send = adapter._fetchRequest;
adapter._fetchRequest = (options) => send({ ...options, url: options.url.replaceAll('%20', '+') });
```

`installAdapterFor` wraps an adapter when the store looks it up, so `adapterFor('post')` returns
the adapter with the wrapper of holodeck. The lines must run after `installAdapterFor`. Your
wrapper is then the outer one. It changes the URL before holodeck counts that URL in its own
wrapper of `_fetchRequest`, a private method of the adapter. To
keep an assertion on the URL that the adapter built, read `options.url` in the wrapper.

:::

### A POST or a PATCH with a body

A Mirage handler that parsed `request.requestBody` becomes a mock that matches on the body. The
`body` option must be the exact string the app sends. The JSON:API serializer of ember-data 4.12
sends `attributes` before `type`, and `id` first for an update. It sends each attribute of the
model, with `null` for an attribute that has no value and `false` for an empty boolean attribute.

```js
import { POST } from '@warp-drive/holodeck/mock';

const body = JSON.stringify({
  data: { attributes: { title: 'Hello holodeck', body: 'First post' }, type: 'posts' },
});

await POST(this, 'api/posts', () => ({
  data: { type: 'posts', id: '999', attributes: { title: 'Hello holodeck', body: 'First post' } },
}), { body });
```

A test that captured the body to assert on it no longer needs to. A request with a different body
has no fixture and fails, so the mock is the assertion. Assert on the state of the record, or on
what the page shows, after the save.

The failure for a wrong body names a hash, not the body the app sent. Copy the body from the
Mirage request log, as [Migrating a whole suite](#migrating-a-whole-suite) shows.

When the body is not the subject of the test, let the record write it. With a legacy adapter,
`JSON.stringify(record.serialize())` is the body of a create, and
`JSON.stringify(record.serialize({ includeId: true }))` is the body of an update. `PATCH` comes
from `@warp-drive/holodeck/mock`, as `POST` does.

```js
post.title = 'Changed';
await PATCH(this, 'api/posts/1', () => ({
  data: { type: 'posts', id: '1', attributes: { title: 'Changed', body: 'First post' } },
}), { body: JSON.stringify(post.serialize({ includeId: true })) });
await post.save();
```

With request builders, the body of an update from `serializePatch` has no random part, so you can
write it by hand. Both serializers come from `@warp-drive/utilities/json-api`. For a create,
`serializeResources` puts the `lid` of a new record in the body. **_War&#x70;_&#x44;rive** makes that `lid`
with `crypto.randomUUID()`, so the body is different in each run. Make the `lid` fixed in the tests
that create a record. Add this to a test helper, for example `tests/helpers/holodeck.js`, and call
`setupFixedLids(hooks)` in those modules.

```js
export function lid(n) {
  return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

export function setupFixedLids(hooks) {
  const original = crypto.randomUUID;
  hooks.beforeEach(function () {
    let count = 0;
    crypto.randomUUID = () => lid(++count);
  });
  hooks.afterEach(function () {
    crypto.randomUUID = original;
  });
}
```

The body of the first new record of a test is then
`JSON.stringify({ data: { type: 'post', id: null, lid: lid(1), attributes: { ... }, relationships: {} } })`,
with the attributes that the app set.

[Match a request that has a body](/guides/the-manual/testing/writing-mocks.md#match-a-request-that-has-a-body)
explains how holodeck compares the bodies.

### A DELETE

Give a `DELETE` mock a status of 200 and a small body.

```js
await DELETE(this, 'api/posts/1', () => ({ meta: {} }), { status: 200 });
await post.destroyRecord();
```

A mock that returns `null` records a 204, and holodeck `0.1.0-alpha.102` cannot serve a 204.
This is a defect. See
[A 500 for a mock that returns nothing](#a-500-for-a-mock-that-returns-nothing).

### Error responses

`new Response(422, headers, body)` becomes a `status` option on the mock. The response function
returns the error document, and `invalidBody` is the exact string the app sends for the invalid
record.

```js
await POST(this, 'api/posts', () => ({
  errors: [{ status: '422', detail: 'Title cannot be blank', source: { pointer: '/data/attributes/title' } }],
}), { status: 422, body: invalidBody });
```

A Mirage handler that had a success branch and an error branch becomes two tests, one per branch.

For a status of 500 or more, assert on the status only. Holodeck `0.1.0-alpha.102` sends an empty
body for those, in the record run and in replay. This is a defect. Behind the forwarder, the test
gets a plain `500` response, whatever 5xx status the mock declared. A test that must read an error
body can do that with a 4xx status.

### Asserting that a request was made

Tests that read `server.pretender.handledRequests` do not need a request log. A request with no mock
fails with `No meta was found`, or with `returned a 400` through a legacy adapter. A mock that is
never requested fails the test from `afterEach`. To assert that a request happens, declare that
mock. To assert that no other request happens, declare no other mock.

You cannot assert on a request header this way. Holodeck matches the method, the URL, and the body
only. To assert on a header, read `context.request.headers` in a handler ahead of
`MockServerHandler`, like the logger below. For a legacy adapter, read `options.headers` in a
wrapper of `_fetchRequest`, such as the one in
[`TypeError: Failed to fetch`](#typeerror-failed-to-fetch).

To check the order of requests, add a handler ahead of `MockServerHandler` that records each one
with `assert.step`.

```js
class Logger {
  constructor(assert) {
    this.assert = assert;
  }
  request(context, next) {
    this.assert.step(`request: ${context.request.method ?? 'GET'} ${context.request.url}`);
    return next(context.request);
  }
}
```

For `store.request`, register a store for that test with
`handlers: [new Logger(assert), new MockServerHandler(this), ...storeOptions.handlers]`, as
[With request builders](#with-request-builders) shows. Do that in place of `setupHolodeck(hooks)`,
not in addition to it. For a `RequestManager` of your own, the
chain is `[new Logger(assert), new MockServerHandler(this), Fetch]`.

The logger runs before holodeck appends its test id, so `assert.verifySteps` sees the URL the app
built. Requests from legacy adapters do not go through a chain, so use the mock accounting for
them.

In an app on ember-data 4.12, import `RequestManager` from `@ember-data/request` and `Fetch` from
`@ember-data/request/fetch`. The holodeck handler works in that chain too. In 4.12, `use()`
returns nothing, so call `manager.use([...])` as its own statement.

### The same endpoint twice in one test

A Mirage test that posted a record and then listed it used the database to connect the two
requests. In holodeck, declare each response. Holodeck numbers the requests per method and URL.
The first `GET` mock answers the first `GET` to that URL, and the second mock answers the second.

```js
const created = { type: 'posts', id: '7', attributes: { title: 'Second draft' } };

await GET(this, 'api/posts', () => ({ data: [] }));
await POST(this, 'api/posts', () => ({ data: created }), { body });
await GET(this, 'api/posts', () => ({ data: [created] }));
```

`body` is the serialized record, built as in
[A POST or a PATCH with a body](#a-post-or-a-patch-with-a-body).

The same approach replaces a `requestCount` counter in a reload test. Declare the URL two times,
with a different response each time. See
[Mock the same URL more than once](/guides/the-manual/testing/writing-mocks.md#mock-the-same-url-more-than-once).

### Requests outside the store

Mirage answered a direct `fetch` call. Holodeck does not see one, because the call has no test
id. Without Mirage, such a request gets a `404` from the test server.

The long-term answer is to send those requests through a `RequestManager`, in app code. A test
then puts `MockServerHandler` ahead of `Fetch` in that chain, as in
[Asserting that a request was made](#asserting-that-a-request-was-made). For an endpoint that does
not return JSON:API, call `store.requestManager.request(...)`, which does not use the cache. Pass
the headers as a `Headers` object. A `Headers` object makes each header name lower case, so
convert a Mirage test that reads `requestHeaders.Authorization` in the same change.

To convert the tests first, wrap `fetch` in the test. Add `tests/helpers/holodeck-fetch.js`.

```js
import { waitForPromise } from '@ember/test-waiters';
import { MockServerHandler } from '@warp-drive/holodeck';

async function readBody(response) {
  const body = await response.arrayBuffer();
  return new Response(body.byteLength ? body : null, response);
}

export function holodeckFetch(testContext, send = window.fetch.bind(window)) {
  const handler = new MockServerHandler(testContext);

  return function (url, init = {}) {
    const context = { request: { ...init, url: String(url) }, setStream() {} };

    return waitForPromise(
      handler.request(context, (request) => {
        const future = send(request.url, request).then(readBody);
        future.getStream = () => null;
        return future;
      })
    );
  };
}
```

The helper gives the handler the two things it uses from a `RequestManager`: a context with the
request, and a `next` function. The function it returns has the signature of `fetch`.

`waitForPromise` and `readBody` keep `settled()` correct. Mirage answered inside the page, so a
rendering test saw the result as soon as `render` resolved. A request to holodeck takes real time.
The helper tells the test waiters about the request. It also reads the body before it resolves,
so the later `response.json()` in your code resolves immediately. `@ember/test-waiters` comes with
`@ember/test-helpers`. Add it to your `devDependencies` if your build does not find it.

Your service needs one place where a test can replace the function. A class field is enough. If
your lint has the rule `warp-drive/no-external-request-patterns`, it reports the field. Add a
disable comment for that line.

```js
export default class ApiService extends Service {
  fetch = (...args) => fetch(...args);

  async stats() {
    const response = await this.fetch('/api/stats');
    return response.json();
  }
}
```

The test replaces the field and mocks the request like any other.

```js
hooks.beforeEach(function () {
  this.owner.lookup('service:api').fetch = holodeckFetch(this);
});

test('it loads the stats', async function (assert) {
  await GET(this, 'api/stats', () => ({ posts: 25, authors: 3 }), {
    headers: { 'Content-Type': 'application/json' },
  });
  assert.deepEqual(await this.owner.lookup('service:api').stats(), { posts: 25, authors: 3 });
});
```

To assert on a request header, wrap the function that `holodeckFetch(this)` returns, and read
`init.headers` in the wrapper before you call it.

`Content-Type` defaults to `application/vnd.api+json`. Set it when the endpoint is not JSON:API
and your code reads the header. A request without a mock resolves with a `400` response, as any
`fetch` does, and its body holds the `MOCK_NOT_FOUND` explanation.

## What has no equivalent

Each item below is a Mirage feature with no holodeck counterpart, and what to do instead.

* The database, `schema`, and the models discovered from your Ember Data models. Holodeck stores
  no state. Write the documents each test needs.
* Factories with traits, `association()`, and `afterCreate`. Write one builder that returns
  `{ data, included }` for the whole graph, with fixed ids, and use the same ids in URLs and
  assertions.
* Serializers. You write the wire format yourself. Logic that was in a serializer, such as
  pagination `meta`, goes into each response.
* Scenarios. Replace `defaultScenario(this.server)` with the requests the page under test makes.
  Tests can share a helper that declares the requests a page always makes, if each test that
  calls it makes all of those requests. An unused mock fails the test.
* `passthrough`. It is not necessary. Holodeck answers only the requests that carry its test id,
  and each other request goes where it always went.
* `timing`. Holodeck has no delay option. Mirage already set `timing` to zero in tests.

A store-backed mock that runs like a program, closer to Mirage's model, is proposed in the
HoloPrograms RFC ([#11205](https://github.com/warp-drive-data/warp-drive/pull/11205)). That
proposal is under review and is not part of holodeck today.

## Migrating a whole suite

Convert one module at a time. Mirage and holodeck run in the same suite. Mirage starts its server
from `setupMirage(hooks)` in `beforeEach`, so a module that does not call `setupMirage` gets no
Mirage server. The same is true for a helper of your own that calls `createServer`. If
`ENV['ember-cli-mirage'].autostart` is set, Mirage starts for each test and catches the requests of
a converted test. A record run then fails with `Mirage: Your app tried to POST '/__record?...', but
there was no route defined`. A replay run gets the answer of the Mirage route for that URL, or a
`404` if there is no route. Turn the option off for the test environment first.

Let Mirage tell you what each test requests before you convert it. Pass `trackRequests: true` to
`createServer` in the Mirage config, and add this hook to the module, after `setupMirage(hooks)`.

```js
hooks.afterEach(function (assert) {
  const log = this.server.pretender.handledRequests.map((request) => ({
    method: request.method,
    url: request.url,
    body: request.requestBody,
    status: request.status,
    response: request.responseText,
  }));
  assert.strictEqual(JSON.stringify(log, null, 2), '', 'the requests of this test');
});
```

The assertion fails on purpose. The test runner prints the values of a failed assertion, and it
does not print the console of a passed test. The list is the set of mocks to declare, in
order, with the bodies to copy. Remove the leading slash from each URL, and see
[Query strings](#query-strings) for a URL that has a space. Remove the hook when the module is
converted.

After the first test, work in this order.

1. Store and adapter tests. They assert on URLs, query parameters, and bodies, which holodeck's
   exact match expresses directly.
2. Component tests. Some need [Requests outside the store](#requests-outside-the-store) first.
3. Acceptance tests. A page load makes many requests that no test listed before. Declare each one,
   or delete a test that only proves that a page renders.

When no module calls `setupMirage`, the tests do not use Mirage. If Mirage also serves your app
under `ember serve`, keep it for development. If nothing uses Mirage, uninstall
`ember-cli-mirage` and `miragejs`, delete the `mirage/` directory and each test helper that
imports Mirage, and remove the `ENV['ember-cli-mirage']` settings.

Commit the fixtures with each converted test. CI sets `CI`, so it replays, and a test whose
fixture is missing fails there although it passed on your machine. A new name for a module or a
test changes its test id, which leaves the old fixture directory behind. See
[What lands on disk](/guides/the-manual/testing/record-and-replay.md#what-lands-on-disk).

## If the mock server stays on its own origin

Without the forwarder, the test page and holodeck have two origins, and each mocked request is
cross-origin. Three things change.

* **The host.** Pass the origin of the mock server to `setConfig`. Send the app's requests to that
  origin too, because holodeck does not change the host of a request. For request builders, call
  `setBuildURLConfig({ host: MockHost, namespace })` in the `beforeEach` of each converted module,
  and put the old values back in `afterEach`. For a legacy adapter, set
  `store.adapterFor('application').host = MockHost` in the `beforeEach`.
  `owner.lookup('adapter:application')` is a different instance, and a host set there has no
  effect. While Mirage tests share the suite, do not change the host for the whole app. A Mirage
  route matches only the `urlPrefix` that Mirage has.
* **The headers.** The CORS preflight of the mock server allows only `Accept` and `Content-Type`.
  A request with `Authorization` or `Cache-Control` fails in the browser. See
  [`TypeError: Failed to fetch`](#typeerror-failed-to-fetch).
* **A direct `fetch`** that has no test id gets a `400` with the code `MISSING_X_TEST_ID_HEADER`
  from the mock server, not a `404` from the test server.

[Test framework integration](/guides/the-manual/testing/test-framework-integration.md#point-requests-at-the-mock-server)
shows how to compute `MockHost` from the port of the test page. If the test server gets a random
port, as with `testem ci --port 0`, give holodeck a fixed port and write that port in `MockHost`.

## Frequent issues

### `No meta was found`, or `returned a 400`, for a request you mocked

The mock and the request are not the same string, and the mock server answers with the code
`MOCK_NOT_FOUND`. The usual causes are a missing namespace, a different order or encoding of the
query parameters, and a `body` that differs from the serialized record. One more cause is typical
after Mirage: the app makes the same request two times, and Mirage answered both. Declare the mock
two times, or correct the app. Through `MockServerHandler`, the failure names the URL the app
requested and the fixture path that holodeck looked for. Through a legacy adapter, the failure is
`Ember Data Request GET /api/posts returned a 400`, without the query string, and its payload line
is `[object Object]`. The full text is in `error.errors[0].detail`, and in the response of that
request in the network panel. If app code makes the request, the test cannot read that error. Make
the same request in the test, in a `try` block, and log the detail with `console.log`, because
testem prints the browser log of a failed test. The detail names the next request number for that
URL, not the number of the request that failed. See [A mocked request failed with a
400](/guides/the-manual/testing/troubleshooting.md#a-mocked-request-failed-with-a-400).

### `this test declared mocks it never requested`

The test has a mock for a route of the Mirage config that this test never requests. Delete the
mock. If the test did make the request, compare the two URLs: see the warning in
[Query strings](#query-strings). See also
[The test declared a mock it never requested](/guides/the-manual/testing/troubleshooting.md#the-test-declared-a-mock-it-never-requested).

### `Holodeck failed to record ... (404 Not Found)`

The recording went to the test server, and nothing forwarded it. In a classic app, the
`middleware` option in `testem.js` has no effect under `ember test`. Use the in-repo addon from
[step 3](#_3-serve-the-mock-server-from-the-origin-of-the-test-page).

### `MockServerHandler is not configured with a testId`

The global hooks are missing, or a test is an arrow function, so `this` is not the test context.
See [The test id is missing](/guides/the-manual/testing/troubleshooting.md#the-test-id-is-missing).

### The test passes locally and fails in CI

The fixture was recorded but not committed. In replay mode the request then fails as a request
with no mock does, with the code `MOCK_NOT_FOUND`. If app code catches that error, the output has
only the assertion that fails after it. Commit `.mock-cache`, and run in replay mode before you
push. See [Commit the fixtures](/guides/the-manual/testing/record-and-replay.md#commit-the-fixtures).

### `GET is not a function`, or `"GET" is not exported`

The test imported the helper from `@warp-drive/holodeck`. In a classic app the test fails with
`TypeError: (0 , _holodeck.GET) is not a function`. In a Vite app the build fails with
`[MISSING_EXPORT] "GET" is not exported by ".../@warp-drive/holodeck/dist/index.js"`. Import
`GET`, `POST`, and the other helpers from `@warp-drive/holodeck/mock`.

### A 500 for a mock that returns nothing

A mock whose response function returns `null` records a 204. The request for it gets a `500`,
and the terminal that runs the tests prints
`TypeError: Response constructor: Invalid response status code 204`. It fails in the record run
too. A function that returns `undefined`, such as `() => {}`, fails earlier:
`Holodeck failed to record DELETE api/posts/1 (500 Internal Server Error). The "buffer" argument
must be of type string`. Both are defects in holodeck `0.1.0-alpha.102`. Until there is a
correction, give the mock a status of 200 and a small body, as in [A DELETE](#a-delete).

### `TypeError: Failed to fetch`

On its own origin, the mock server got a header that its CORS preflight does not allow. It allows
only `Accept` and `Content-Type`, so an adapter that sends `Authorization: Bearer ...` fails in
the browser. In a rendering test the test can end before the rejection arrives, and the only
symptom is an empty page. This is a limit of holodeck `0.1.0-alpha.102`, and
[step 3](#_3-serve-the-mock-server-from-the-origin-of-the-test-page) removes it. If the mock server
must stay on its own origin, delete the header in the `beforeEach`. This wrapper can go before
`installAdapterFor`, because it does not change the URL.

```js
const store = this.owner.lookup('service:store');
const adapter = store.adapterFor('application');
const send = adapter._fetchRequest.bind(adapter);
adapter._fetchRequest = (options) => {
  const headers = new Headers(options.headers);
  headers.delete('Authorization');
  return send({ ...options, headers });
};
installAdapterFor(this, store);
```

For a `RequestManager` chain, delete the header in a handler ahead of `MockServerHandler`.

Do not remove the header in app code with the `TESTING` flag. That flag is also true in a
development build, so the app would send no token under `ember serve`.

### `ensure-cert` prints nothing

With npm, `npx ensure-cert` and `npx @warp-drive/holodeck ensure-cert` print nothing, exit with
code 0, and make no certificate. This is a defect in holodeck `0.1.0-alpha.102`. Run the file
directly: `node node_modules/@warp-drive/holodeck/server/ensure-cert.js`. With pnpm, the command
from [Trust a local certificate](/guides/the-manual/testing/server-setup.md#trust-a-local-certificate)
works.

### `EADDRINUSE: address already in use`

Holodeck uses one fixed port. A second holodeck on that port prints
`Port in use, retrying bind` and then fails with this error. Stop the other process, or
give each suite its own port. See
[The port was taken](/guides/the-manual/testing/troubleshooting.md#the-port-was-taken).
