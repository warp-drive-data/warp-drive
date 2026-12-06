---
url: https://canary.warp-drive.io/pr-preview/pr-11291/upgrading/ember-data/in-place.md
description: >-
  Replace ember-data 4.12 with the latest @warp-drive/* packages in one change.
  The app keeps its single store and its Models, adapters and serializers. The
  conversion to schemas and request builders comes later.
---

# Replacing ember-data in place

&#x20;  authored 2026-09-26, revised 2026-12-06

This guide is for an app on `ember-data` 4.12 that moves to the latest WarpDrive in one change.
The app keeps the single store that it has today. At the end of the guide, nothing is converted
yet. Your Models, adapters, serializers and `store.findRecord` calls work on the new version. You
convert them to [schemas](/guides/the-manual/schemas/index.md) and
[request builders](/guides/the-manual/requests/builders.md) later, one piece at a time.

Use this guide when the app can ship one change that touches every `ember-data` import. To move
one route at a time, with the old version and the new version side by side, see
[Migrating from ember-data](/upgrading/ember-data/index.md). To stay on 4.12 and adopt only the
request APIs, see [Adopting the Request APIs on 4.12](/upgrading/ember-data/incremental-adoption.md).

## Before you start

* **Be on 4.12 with its deprecations resolved.** 5.x removes each API that 4.x deprecated. Run
  the app and its tests in a development build, and resolve each `ember-data` deprecation that
  they print. [deprecations.emberjs.com](https://deprecations.emberjs.com/) has a guide for each
  ID. If the app is on an earlier release, upgrade it to 4.12 first.
* **Run `ember-source` 3.28.12 or later.** That is the lowest version that the latest WarpDrive
  supports (see the [compatibility table](https://github.com/warp-drive-data/warp-drive/blob/main/README.md#ember-compatibility)).
* **Know which release you install.** This guide describes WarpDrive 5.10, and `@latest` in
  Step 1 installs the newest release. On 5.9, two things are different: the options of the lint
  rule and the generators. [What is different on 5.9](#what-is-different-on-5-9) describes both.
  The other sections are the same on 5.9.
* **Plan time for type errors in a TypeScript app.** WarpDrive ships its own types, so the
  DefinitelyTyped packages for `ember-data` go away. [TypeScript apps](#typescript-apps) lists
  each change.

## Step 1 - Swap the packages

Remove `ember-data`. Then install the five packages of WarpDrive for Ember as devDependencies.
`ember-data` and `@warp-drive/*` share no package name, so nothing overlaps. You do not need the
`@warp-drive-mirror/*` packages that the 4.x → 5.x guide installs.

::: code-group

```sh [pnpm]
pnpm remove ember-data
pnpm add -D -E @warp-drive/core@latest @warp-drive/json-api@latest @warp-drive/ember@latest @warp-drive/legacy@latest @warp-drive/utilities@latest
```

```sh [npm]
npm remove ember-data
npm add -D -E @warp-drive/core@latest @warp-drive/json-api@latest @warp-drive/ember@latest @warp-drive/legacy@latest @warp-drive/utilities@latest
```

```sh [yarn]
yarn remove ember-data
yarn add -D -E @warp-drive/core@latest @warp-drive/json-api@latest @warp-drive/ember@latest @warp-drive/legacy@latest @warp-drive/utilities@latest
```

```sh [bun]
bun remove ember-data
bun add --dev --exact @warp-drive/core@latest @warp-drive/json-api@latest @warp-drive/ember@latest @warp-drive/legacy@latest @warp-drive/utilities@latest
```

:::

If your `package.json` also lists `@ember-data/*` packages, add them to the `remove` command.
A TypeScript app also removes the DefinitelyTyped packages. See [TypeScript apps](#typescript-apps).

Those five packages are the whole install. `@warp-drive/build-config`, which Step 2 uses, comes
as a dependency of `@warp-drive/core`. Two more packages are optional:

* `@ember-data/debug` keeps the Data pane of the Ember Inspector. `ember-data` installed it for
  you. Without `ember-data`, the app has no data adapter for the Inspector. To keep the pane,
  install `@ember-data/debug@latest` as a devDependency.
* `ember-inflector` is not a part of this swap, so leave it for now. WarpDrive does not read its
  rules. Step 6 moves your imports and your custom rules to WarpDrive. After that, you can
  remove the package.

### Check that ember-data is gone

Run `pnpm why ember-data`, `npm ls ember-data`, `yarn why ember-data` or `bun why ember-data`.
The command must find no `ember-data`.

An addon that lists `ember-data` as an optional peer dependency, such as `ember-cli-mirage` or
`ember-changeset`, can keep 4.12 in the lockfile. The package manager resolved that peer while
`ember-data` was installed, and it keeps the resolution after the `remove` command. pnpm, npm
and bun do this. Yarn 1 does not.

The output of the command names those addons. Remove them, then add them again at the versions
that you had. For example, run `pnpm remove ember-cli-mirage` and then
`pnpm add -D -E ember-cli-mirage@3.0.4`. The package manager then resolves them without the peer.

With bun, also delete `node_modules` and run `bun install`. Bun leaves the old `ember-data`
folder there.

Do not continue with that copy in place. `ember-changeset` 5 imports `@ember-data/model` when it
can resolve `ember-data`. The app then fails with
``Could not find module `@ember-data/model` imported from `ember-changeset` ``.

If `ember-data` is still there after that, an addon lists it as a dependency or as a required
peer dependency. That addon imports `ember-data` when the app runs. Replace the addon before you
use this guide.

## Step 2 - Configure the build

WarpDrive reads its build configuration from [`setConfig`](/api/@warp-drive/core/build-config/functions/setConfig).
`compatWith` names the newest version whose deprecations your app has resolved. Set it to `4.12`.
Each deprecation that WarpDrive added after 4.12 then stays supported. The deprecated code still
runs and prints its message, and the build does not remove it.

```js [ember-cli-build.js]
'use strict';
const EmberApp = require('ember-cli/lib/broccoli/ember-app');

module.exports = async function (defaults) {
  const { setConfig } = await import('@warp-drive/core/build-config'); // [!code focus]
  const app = new EmberApp(defaults, {});

  setConfig(app, __dirname, { // [!code focus:8]
    // the most recent <major>.<minor> version for which
    // all deprecations have been resolved
    compatWith: '4.12',
    deprecations: {
      // ... list individual deprecations that have been resolved here
    },
  });

  return app.toTree();
};
```

Keep the options that your file already gives to `new EmberApp(...)`. The function must be
`async`, because it loads `setConfig` with `await import(...)`.

This form is for a classic build, and it needs no Embroider. `setConfig` registers the flags
through `@embroider/macros`, and a classic build runs those macros too. An Embroider build or a
Vite build calls `setConfig` in a different place. For those builds, use the form from
[Step 2](/upgrading/v5/index.md#step-2-configure-the-build) of the 4.x → 5.x guide. Import from
`@warp-drive/core/build-config` where that guide shows `@warp-drive-mirror/core/build-config`.

## Step 3 - Configure reactivity

Add this import as the first line of `app/app.js` or `app/app.ts`. The import has no bindings. It
connects the reactivity of WarpDrive to the tracking system of Ember.

```ts [app/app.ts]
import '@warp-drive/ember/install';
```

## Step 4 - Own the store service

On 4.12 the `ember-data` package registered the `store` service for you. Now the app provides
it. Create `app/services/store.js` or `app/services/store.ts`:

```ts [app/services/store.ts]
import { useLegacyStore } from '@warp-drive/legacy';
import { JSONAPICache } from '@warp-drive/json-api';

export default useLegacyStore({
  linksMode: false,
  legacyRequests: true,
  cache: JSONAPICache,
  schemas: [
    // schemas for anything migrated off of Model, none yet
  ],
  handlers: [
    // your additional handlers, if any; Fetch, LegacyNetworkHandler
    // and CacheHandler are provided automatically
  ],
});
```

[`useLegacyStore`](/api/@warp-drive/legacy/functions/useLegacyStore) builds the store that
`ember-data` configured for you:

* `legacyRequests: true` puts the request methods back on the store: `findRecord`, `findAll`,
  `query`, `queryRecord`, `saveRecord` and `getReference`. `record.save()` and
  `record.destroyRecord()` then work too.
* `linksMode: false` keeps `LegacyNetworkHandler` in the request pipeline. That handler sends
  each request through your adapters and serializers. The store also keeps `adapterFor`,
  `serializerFor`, `pushPayload`, `normalize` and `serializeRecord`. The value must stay `false`
  while `legacyRequests` is `true`.
* `cache: JSONAPICache` is the cache that 4.12 used internally.
* `schemas` gets an entry for each Model that you convert later. Until then, the store reads the
  fields of each Model from the Model class.

### If the app already has a store service

An app that followed [Adopting the Request APIs on 4.12](/upgrading/ember-data/incremental-adoption.md)
has an `app/services/store.js` that extends `ember-data/store` and adds request handlers. Keep the
members of that class, and change what the class extends. `useLegacyStore` returns a class:

```ts [app/services/store.ts]
import { useLegacyStore } from '@warp-drive/legacy';
import { JSONAPICache } from '@warp-drive/json-api';

const AppStore = useLegacyStore({
  linksMode: false,
  legacyRequests: true,
  cache: JSONAPICache,
  schemas: [],
  handlers: [
    // move the handlers you registered in the constructor here
  ],
});

export default class Store extends AppStore {
  // your members
}
```

Remove the constructor that built a [`RequestManager`](/api/@warp-drive/core/classes/RequestManager)
by hand. `useLegacyStore` builds it. It puts `LegacyNetworkHandler` first, then your handlers,
then `Fetch`, and it adds `CacheHandler`. A handler in `handlers` cannot use `this`, because the
list is outside the class. If a handler needs the store, give `handlers` a function that gets
the store and returns the list: `handlers: (store) => [myHandler(store)]`.

## Step 5 - Own the transforms

`ember-data` also registered the four default transforms: `string`, `number`, `boolean` and
`date`. Each `attr('string')` finds its transform through the container, so the app provides the
four transforms now. Create one file for each transform in `app/transforms/`:

```js [app/transforms/string.js]
export { StringTransform as default } from '@warp-drive/legacy/serializer/transform';
```

Write `number.js`, `boolean.js` and `date.js` the same way. They export `NumberTransform`,
`BooleanTransform` and `DateTransform` from the same module. In a TypeScript app, use the `.ts`
extension. Your own transforms stay where they are. Step 6 rewrites their import.

## Step 6 - Rewrite the imports

Each module that came from `ember-data` has a new home in `@warp-drive/*`. Two more things
change. `Model` keeps its default export, but the adapter, serializer and transform base classes
are named exports in 5.x. The store, the request manager and the [`Fetch`](/api/@warp-drive/core/variables/Fetch)
handler all come from `@warp-drive/core`.

| On 4.12 | On 5.x |
| --- | --- |
| `import Model, { attr, belongsTo, hasMany } from '@ember-data/model'` | `import Model, { attr, belongsTo, hasMany } from '@warp-drive/legacy/model'` |
| `import Adapter from '@ember-data/adapter'` | `import { Adapter } from '@warp-drive/legacy/adapter'` |
| `import JSONAPIAdapter from '@ember-data/adapter/json-api'` | `import { JSONAPIAdapter } from '@warp-drive/legacy/adapter/json-api'` |
| `import RESTAdapter from '@ember-data/adapter/rest'` | `import { RESTAdapter } from '@warp-drive/legacy/adapter/rest'` |
| `import AdapterError, { InvalidError } from '@ember-data/adapter/error'` | `import { AdapterError, InvalidError } from '@warp-drive/legacy/adapter/error'` |
| `import Serializer from '@ember-data/serializer'` | `import { Serializer } from '@warp-drive/legacy/serializer'` |
| `import JSONAPISerializer from '@ember-data/serializer/json-api'` | `import { JSONAPISerializer } from '@warp-drive/legacy/serializer/json-api'` |
| `import RESTSerializer, { EmbeddedRecordsMixin } from '@ember-data/serializer/rest'` | `import { RESTSerializer, EmbeddedRecordsMixin } from '@warp-drive/legacy/serializer/rest'` |
| `import JSONSerializer from '@ember-data/serializer/json'` | `import { JSONSerializer } from '@warp-drive/legacy/serializer/json'` |
| `import Transform from '@ember-data/serializer/transform'` | `import { Transform } from '@warp-drive/legacy/serializer/transform'` |
| `import Store, { CacheHandler } from '@ember-data/store'` | `import { Store, CacheHandler } from '@warp-drive/core'` |
| `import RequestManager from '@ember-data/request'` | `import { RequestManager } from '@warp-drive/core'` |
| `import Fetch from '@ember-data/request/fetch'` | `import { Fetch } from '@warp-drive/core'` |
| `import { LegacyNetworkHandler } from '@ember-data/legacy-compat'` | `import { LegacyNetworkHandler } from '@warp-drive/legacy/compat'` |
| `import Store from 'ember-data/store'` | your own `app/services/store` from Step 4 |
| `import DS from 'ember-data'` | one named import for each `DS` member that the file uses |
| `import { pluralize } from 'ember-inflector'` | `import { pluralize } from '@warp-drive/utilities/string'` |

### Let the linter rewrite most of them

Install `eslint-plugin-warp-drive@latest` as a devDependency. Then add `'warp-drive'` to the
`plugins` list of the ESLint config, and add the `no-legacy-imports` rule. An ember-cli 4.12 app
has a `.eslintrc.js` file:

```js [.eslintrc.js]
module.exports = {
  // ... the rest of your config
  plugins: ['ember', 'warp-drive'],
  rules: {
    'warp-drive/no-legacy-imports': ['error', { from: '4.12' }],
  },
};
```

For a flat config, the [Linting](/guides/linting/index.md) guide shows how to add the plugin.

`from` is the release that the imports were written for. The rule rewrites them for the version
of `@warp-drive/core` that the app has installed. To rewrite them for a different release, also
set the `to` option, as in `{ from: '4.12', to: '5.9' }`.

Run ESLint with `--fix` on the whole app, for example `pnpm exec eslint . --fix`. The rule
rewrites the first fourteen rows of the table. It keeps your local names, so `import
ApplicationAdapter from '@ember-data/adapter/json-api'` becomes `import { JSONAPIAdapter as
ApplicationAdapter } from '@warp-drive/legacy/adapter/json-api'`.

### Change the rest by hand

* **`ember-data/store`.** The rule reports this import and does not change it, because no
  module of WarpDrive replaces it. Import your own service from Step 4, such as
  `import Store from 'my-app/services/store';`.
* **`import DS from 'ember-data'`.** The rule reports this import and does not change it. Write
  one named import for each `DS` member that the file uses. For `DS.InvalidError`, that is
  `import { InvalidError } from '@warp-drive/legacy/adapter/error';`. If the table does not show
  a member, write its 4.12 import and run ESLint with `--fix` again. If 4.12 has no public
  import for the member, find its module in the [API docs](/api/index.md).
* **Re-exports.** The rule reads `import` declarations only. It does not change a line such as
  `export { default } from '@ember-data/serializer/json-api';`, and it gives no report. Change
  that line to `export { JSONAPISerializer as default } from '@warp-drive/legacy/serializer/json-api';`.
  Search the app for `@ember-data/` to find each one.
* **`ember-inflector`.** The rule does not change it, because it is not an `ember-data` package.
  Import `pluralize` and `singularize` from `@warp-drive/utilities/string`. WarpDrive does not
  read the rules of `ember-inflector`, so register your custom rules with the functions of that
  same module. Keep the calls in the file that has them today, such as an initializer:

  ```js [app/initializers/custom-inflector-rules.js]
  import { irregular, uncountable } from '@warp-drive/utilities/string';

  export function initialize() {
    irregular('person', 'people');
    uncountable('sheep');
  }

  export default { name: 'custom-inflector-rules', initialize };
  ```

  The module also exports `plural(regex, replacement)` and `singular(regex, replacement)`. If a
  rule is missing, WarpDrive uses the default plural for the URL.

### What is different on 5.9

* The `no-legacy-imports` rule of `eslint-plugin-warp-drive` 5.9 has no options. It ignores
  `from` and `to`, and the config above still loads. It rewrites
  `import Store from 'ember-data/store'` to the bare `Store` of `@warp-drive/core` and gives no
  report. Change that import to your own service by hand.
* `@warp-drive/legacy` 5.9 has no blueprints, so `ember g model` stops with
  `Unknown blueprint: model`. From 5.10, `ember g model`, `ember g adapter`, `ember g serializer`
  and `ember g transform` come from `@warp-drive/legacy`. A new Model imports from
  `@warp-drive/legacy/model`.

## Step 7 - Run the app and the tests

Build the app, start it, and run the tests. The app behaves as it did on 4.12, because
`compatWith: '4.12'` keeps each deprecated API in the build.

Expect new deprecation messages in the console, one for each 5.x deprecation that the app
uses. [After the move](#after-the-move) names the two that a 4.12 app usually prints. Leave
them for now. If your test setup fails on an unhandled deprecation, let it accept the new IDs
until you resolve them.

Tests need no new setup, unless they use Mirage. The test helpers of `ember-qunit` find the
store service as they did before.

### Find the step that is not complete

The error tells you which step is not complete:

| What you see | What is missing |
| --- | --- |
| The build stops with `Cannot read properties of undefined (reading 'env')` | Step 2, the `setConfig` call |
| `Signal hooks not configured` | Step 3, the `@warp-drive/ember/install` import |
| `Attempting to inject an unknown injection: 'service:store'` | Step 4, the store service |
| ``Unable to find the transform for `attr('string')` ``, or the same text with `number`, `boolean` or `date` | Step 5, the default transforms |
| ``Could not find module `@ember-data/...` `` | Step 6, an import that still names an `ember-data` module, or Step 1, an `ember-data` copy that an addon kept |

A test run can also stop without a result when a test file imports a module that is gone. If
the run does not end, look for `Could not find module` in the browser console.

### If the tests use Mirage

An app with `ember-cli-mirage` needs a change. The `discoverEmberDataModels()` function finds no
Models after Step 1, because the addon reads them only when `ember-data` is installed. The Mirage
schema then has no models. A shorthand route answers with status 500 and `The route handler for
/api/authors is trying to access the author model, but that model doesn't exist`. A function
handler fails when it reads `schema.authors`.

With bun, the local build cache can hide this error until a clean build, such as a CI run. Make
the change below even if the local tests pass.

Write the Mirage models by hand in `mirage/models/`, one file for each Model. Give each file
the same `belongsTo` and `hasMany` fields as the Model. Where the Model gives an `inverse`
option, copy it:

```js [mirage/models/book.js]
import { Model, belongsTo, hasMany } from 'miragejs';

export default Model.extend({
  author: belongsTo('author', { inverse: 'books' }),
  chapters: hasMany('chapter', { inverse: 'book' }),
});
```

Then remove the `discoverEmberDataModels(...)` call from `mirage/config.js`. An app that
already has its Mirage models in `mirage/models/` needs no change.

## TypeScript apps

WarpDrive ships its own types, and they replace the types from DefinitelyTyped. This section
lists the changes that an app with the DefinitelyTyped packages needs. `tsconfig.json` needs no
entry for WarpDrive.

### Remove the DefinitelyTyped packages

In Step 1, also remove `@types/ember-data` and each `@types/ember-data__*` package that your
`package.json` lists. Remove your own `.d.ts` files that declare `@ember-data/*` modules.

### Replace the registries

The DefinitelyTyped types found a Model, an adapter, a serializer and a transform through four
registries: `ember-data/types/registries/model`, `adapter`, `serializer` and `transform`.
WarpDrive does not use them. Remove each block of this form:

```ts
declare module 'ember-data/types/registries/model' {
  export default interface ModelRegistry {
    author: AuthorModel;
  }
}
```

Then give each Model its resource type with the `Type` symbol. The resource type is the name
that you give to `store.findRecord`. Also give each store call the Model as a type argument.
TypeScript then checks that the name and the Model agree. Without the type argument, a result
that you assign to a variable has the type `unknown`.

```ts [app/models/author.ts]
import Model, { attr } from '@warp-drive/legacy/model';
import type { Type } from '@warp-drive/core/types/symbols';

export default class AuthorModel extends Model {
  declare [Type]: 'author';

  @attr('string') declare name: string;
}
```

```ts
const author = await store.findRecord<AuthorModel>('author', '1');
```

`findRecord`, `findAll`, `query`, `queryRecord`, `peekRecord`, `createRecord` and `push` all take
the type argument.

### Type the store service

Add the store to the service registry of Ember, in the file from Step 4. If the file exports
the result of `useLegacyStore` directly, give the result a name first:

```ts [app/services/store.ts]
import { useLegacyStore } from '@warp-drive/legacy';
import { JSONAPICache } from '@warp-drive/json-api';
import type { LegacyStoreCompat } from '@warp-drive/legacy/compat';

const Store = useLegacyStore({
  linksMode: false,
  legacyRequests: true,
  cache: JSONAPICache,
  schemas: [],
  handlers: [],
});
type Store = InstanceType<typeof Store>;

export default Store;

declare module '@ember/service' {
  interface Registry {
    store: Store & LegacyStoreCompat;
  }
}
```

[`LegacyStoreCompat`](/api/@warp-drive/legacy/compat/types/LegacyStoreCompat) adds the
types of `adapterFor`, `serializerFor`, `pushPayload`, `normalize` and `serializeRecord`. Without
it, TypeScript reports error TS4111 (`Property 'adapterFor' comes from an index signature`) for
each of those calls.

The second form of Step 4 exports a class that extends the result of `useLegacyStore`. For that
form, the entry is the same `store: Store & LegacyStoreCompat`, with your class as `Store`.

`adapterFor` returns the minimum adapter interface. To call a member of your own adapter
class, cast the result: `store.adapterFor('application') as unknown as ApplicationAdapter`.

### Change the type imports

The lint rule of Step 6 rewrites the value imports of a file. It does not rewrite these type
names, which only the DefinitelyTyped packages exported. It reports them, and you change them
by hand:

| On 4.12 with DefinitelyTyped | On 5.x |
| --- | --- |
| `AsyncBelongsTo`, `AsyncHasMany` from `@ember-data/model` | the same names from `@warp-drive/legacy/model` |
| `SyncHasMany` from `@ember-data/model` | `HasMany` from `@warp-drive/legacy/model` |
| `Snapshot` from `@ember-data/store` | `Snapshot` from `@warp-drive/legacy/compat/-private`, the only module that exports it |
| `Handler`, `NextFn` from `@ember-data/request` | the same names from `@warp-drive/core/request` |

Three types also change shape:

* `Snapshot` takes the Model class, not the name of the Model: `Snapshot<'author'>` becomes
  `Snapshot<AuthorModel>`. `snapshot.attr(...)` returns `unknown`, and `snapshot.id` is
  `string | null`, so cast each value where the code needs a narrower type.
* `Transform` takes no type arguments: `extends Transform<number, number>` becomes
  `extends Transform`.
* A method that overrides an adapter or serializer method follows the 5.x signature. For
  example, `headers` is a property of the adapter, so `get headers() {}` becomes a class field.
  The compiler reports each such method.

## After the move

The app is on the latest WarpDrive, and its Models, adapters and serializers are unchanged.
Each of the next steps is independent, and each can ship alone:

* **Resolve the 5.x deprecations** that the app prints, one at a time. Each deprecation has a
  flag. When one is resolved, set its flag to `false` in the `deprecations` block of Step 2, as
  in `DEPRECATE_NON_STRICT_TYPES: false`. When each deprecation up to a version is resolved, you
  can raise `compatWith` to that version instead. The
  [Deprecations API docs](/api/@warp-drive/core/build-config/deprecations/) list each flag. A
  4.12 app usually meets these two:
  * `warp-drive:deprecate-legacy-request-methods`, flag `ENABLE_LEGACY_REQUEST_METHODS`.
    `record.save()`, `record.destroyRecord()` and `record.reload()` print it. `findRecord`,
    `findAll`, `query` and `queryRecord` on the store do not print it while `legacyRequests` is
    `true`. The message goes away when the app makes each request through `store.request()`.
    That is the work of "Move requests to builders" below, so leave it until then.
  * `ember-data:deprecate-non-strict-types`, flag `DEPRECATE_NON_STRICT_TYPES`. A resource type
    that is not in dasherized form prints it, such as `hasMany('coreComponent')`. 4.12 accepted
    that form without a message. Add `'warp-drive/no-invalid-resource-types': 'error'` to the
    `rules` of Step 6. That rule corrects the type in relationship decorators and in
    `store.findRecord`, `store.query` and `store.peekRecord` calls when you run ESLint with
    `--fix`. It does not change `store.createRecord` calls or the `type` in a payload. The rule
    also changes a plural type to the singular form, so rename a Model file with a plural name
    before you apply the fix.
* **Convert Models to schemas** with the [`migrate-to-schema` codemod](/upgrading/v5/codemods.md#migrate-to-schema).
  Add its output to the `schemas` option of Step 4. [Step 5](/upgrading/v5/index.md#step-5-convert-profit)
  of the 4.x → 5.x guide explains what the codemod generates.
* **Move requests to builders** with the [`legacy-compat-builders` codemod](/upgrading/v5/codemods.md#legacy-compat-builders).
  The requests still go through your adapters and serializers, so the data on the network does
  not change.
* **Turn off what is left.** When no adapter and no serializer is in use, set `linksMode: true`
  and remove `legacyRequests`. You can also move to [`useRecommendedStore`](/api/@warp-drive/core/functions/useRecommendedStore)
  from `@warp-drive/core`. The [useLegacyStore](/api/@warp-drive/legacy/functions/useLegacyStore)
  docs describe each option.
