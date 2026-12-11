---
url: https://canary.warp-drive.io/pr-preview/pr-11291/upgrading/ember-data.md
description: >-
  Move an app on ember-data 1.x through 4.12 to the latest WarpDrive one route
  at a time, running a second `@warp-drive/*` store beside ember-data until
  ember-data can be removed.
---

# Migrating from ember-data

&#x20;  authored 2026-09-24, revised 2026-12-05

This guide is for apps on any `ember-data` release from 1.x through 4.12 that want to move straight
to the latest WarpDrive, without stopping at the versions in between. The app itself must run
`ember-source` 3.28.12 or later, the lowest version the latest WarpDrive supports (see the
[compatibility table](https://github.com/warp-drive-data/warp-drive/blob/main/README.md#ember-compatibility)).

Each sample and each error message on this page was run in an Ember 5.12 app with a classic build,
on `ember-data` 4.12.8 and WarpDrive 5.9.1, the latest release on the revision date above.

::: tip On 4.13 or 5.x?
`ember-data` 4.13, published only under the `v4-canary` npm tag, and 5.3.1 or later depend on
`@warp-drive/*` packages themselves. This page relies on `ember-data` and WarpDrive having no
package name in common, so it does not fit those releases. Follow
[Migrating 4.x to 5.x](/upgrading/v5/index.md), which keeps the two installs apart with mirror
packages. It is also the guide for every other 5.x release.
:::

An app can run more than one store at once. Each store owns its own cache, its own schemas, and
its own request pipeline, so a second store is a place to put the setup you are moving toward
while the first one keeps serving the code you have not touched yet. You migrate one route at a
time instead of landing one enormous change.

To swap the packages in one change instead, keeping the single store and the Models, adapters
and serializers you have, see [Replacing ember-data in place](/upgrading/ember-data/in-place.md).
To adopt newer APIs inside the store you already have, without a second one, see
[Adopting the Request APIs on 4.12](/upgrading/ember-data/incremental-adoption.md) instead.

## Set up the second store

Releases up to 4.12 publish only `ember-data` and `@ember-data/*` packages, and the latest
WarpDrive publishes `@warp-drive/*` packages. No package name appears on both sides, so the two
versions install side by side, and the second store uses `@warp-drive/core`,
`@warp-drive/json-api`, `@warp-drive/ember`, `@warp-drive/legacy` and `@warp-drive/utilities`
directly. You don't need the mirror packages.

Then configure the second store. It needs a full configuration of its own: schemas, request
handlers, and a cache. The [Migration](/upgrading/v5/index.md#migration)
steps of the 4.x to 5.x guide install, build-configure and set up that store. They are written for
mirror packages, so wherever they name a `@warp-drive-mirror/*` package, in an install command, an
import, or the build config, use the matching `@warp-drive/*` package instead. The five packages
above are the whole install. `@warp-drive/build-config` arrives as a dependency of `@warp-drive/core`.

Use the "Coming from 4.12" tab of [Step 4](/upgrading/v5/index.md#step-4-configure-the-store),
which calls [`useLegacyStore`](/api/@warp-drive/legacy/functions/useLegacyStore) with
`legacyRequests: true`. Leave [`linksMode`](/guides/the-manual/misc/links-mode.md) off.
`useLegacyStore` rejects the two options together with
`If legacyRequests is true, linksMode must be false`, because `linksMode` assumes that no request
goes through an adapter or a serializer. On 5.9, `linksMode` without `legacyRequests` also makes
`store.createRecord` fail in a development build, with the assertion `useLegacyStore was setup in linksMode`
([#11230](https://github.com/warp-drive-data/warp-drive/pull/11230) fixes that in 5.10). Turn
`linksMode` on when the new store no longer makes a request through an adapter or a serializer.

The new store cannot use your `@ember-data/model` classes. It still resolves them, because Ember
resolves `model:<type>` for both stores, and then `store.push` and `store.createRecord` fail for
that type. A development build reports `A record in a disconnected state cannot utilize the store`. Give the new store a schema for each
resource type that a migrated slice loads. [Step 5](/upgrading/v5/index.md#step-5-convert-profit)
of the 4.x to 5.x guide shows the schema that replaces a Model, and the
[migrate-to-schema codemod](/upgrading/v5/codemods.md) generates it.

The existing `ember-data` install keeps providing the `store` service. The rest of this guide
calls the new one `v2-store`, in `app/services/v2-store.js`, matching the naming the 4.x to 5.x
guide uses.
[The Two Store Approach](/upgrading/v5/two-store-migration.md) covers TypeScript setup and what
running two copies of the library costs you. Read its mirror package names the same way.

## Keep each screen on one store

A record from one store cannot be set as a relationship value on a record from the other, because
each store has its own cache. Loading the same resource into both stores is fine. Linking across
them is not. See [Caveat Emptor](/upgrading/v5/two-store-migration.md#caveat-emptor) for the rest
of the constraints.

That constraint is what decides the order of the work. Move a vertical slice at a time, such as one
route and everything below it, so every record in a single render comes from one store.

## Move one route at a time

When the new store has a schema for each type that a route loads, the route itself needs one line
changed. Swap which store it injects.

```diff
// app/routes/authenticated/logs.js
 export default class LogsRoute extends Route {
-  @service store;
+  @service('v2-store') store;

   async model() {
     // unchanged
   }
 }
```

Everything the route loads now comes from the new store. Pick slices whose records stay inside the
slice. A route whose model is linked into a sidebar rendered by the rest of the app is the wrong
place to start.

The `model()` hook stays as it is because `legacyRequests: true` keeps `findRecord`, `findAll`,
`query` and `record.save()` on the new store. Those calls still go through your adapters and
serializers, which Ember resolves for the new store as it does for `ember-data`: `adapter:log-entry`
if the app has one, and `adapter:application` if not. The records that those calls return belong
to the new store and come from its schemas.

The schemas must therefore use the field names your Models use, because those are the names your
serializer produces: `avatarUrl`, not the `avatar_url` that the API sends. A field whose schema has
a `sourceKey` for the API name stays empty on this path.

To take a request off the adapter, build it with a
[request builder](/guides/the-manual/requests/builders.md) and pass it to `store.request`. A request
that carries a `url` skips the adapter and the serializer and goes to the store's own handlers.

## Push the boundary down with contexts

Injecting `v2-store` works until a component below the route needs the same store. Rewriting every
descendant to inject `v2-store` by name means rewriting them again when the old store is gone.

[ember-provide-consume-context](https://github.com/customerio/ember-provide-consume-context) solves
this. Provide `store` once at the top of the slice and let descendants consume it under that name,
so the descendants never encode which store they are on. Kevin Kucharczyk's EmberConf 2024 talk
[Contextualizing State](https://www.youtube.com/watch?v=ptCNK4ICxJ0) covers the pattern in depth.

Install `ember-provide-consume-context@^0.10.0`, the range `@warp-drive/ember` declares as an
optional peer dependency.

::: warning Pass `@store` to `<Request>` and `<Paginate>`
These two `@warp-drive/ember` components are written to read the store from the same `store`
context. With WarpDrive 5.9.1 and `ember-provide-consume-context` 0.10.0 they do not detect the
addon at build time. They inject the `store` service instead, which in this setup is the
`ember-data` store. In a migrated slice, give them the new store, where `this.store` is the store
that the component injects or consumes:

```hbs
<Request @store={{this.store}} @query={{this.query}}>
  ...
</Request>
```

This is a defect of that combination, so test it again after you upgrade either package.
:::

```js
// app/components/logs-section.js
import Component from '@glimmer/component';
import { service } from '@ember/service';
import { provide } from 'ember-provide-consume-context';

export default class LogsSectionComponent extends Component {
  @service('v2-store') v2Store;

  @provide('store')
  get store() {
    return this.v2Store;
  }
}
```

If the slice has no component of its own, provide the value inline instead, with the
`ContextProvider` component that the addon adds to your app. The template reads the
service from its controller.

```js
// app/controllers/authenticated/logs.js
import Controller from '@ember/controller';
import { service } from '@ember/service';

export default class LogsController extends Controller {
  @service('v2-store') v2Store;
}
```

```hbs
{{! app/templates/authenticated/logs.hbs }}
<ContextProvider @key="store" @value={{this.v2Store}}>
  <LogsList />
</ContextProvider>
```

Descendants then consume the store rather than injecting it.

```diff
// app/components/logs-list.js
 import { consume } from 'ember-provide-consume-context';

 export default class LogsListComponent extends Component {
   @service session;
-  @service store;
+  @consume('store') store;

   get groupedEntries() {
     // unchanged
   }
 }
```

`@consume` returns `undefined` when nothing above the component provides that key, so a component
rewritten this way only works inside a provider. Convert a component once every one of its render
trees provides `store`, or give it a fallback as shown in the next section. When the old store is
gone, delete the provider and change `@consume('store')` back to `@service store`.

## Shared components that serve both sides

A leaf component used from migrated and unmigrated parts of the app is the hard case. It gets a
record from whichever store its context provides, and it may have to hand that record to a caller
living in the other store.

Give the component a fallback for the unmigrated side, then translate at that one point.

```js
// app/components/stateful-button.js
import Component from '@glimmer/component';
import { service } from '@ember/service';
import { cacheKeyFor } from '@warp-drive/core';
import { consume } from 'ember-provide-consume-context';
import { createRecord } from '@warp-drive/utilities/json-api';

export default class StatefulButtonComponent extends Component {
  @service('store') v1Store;
  @service('v2-store') v2Store;
  @consume('store') contextStore;

  get store() {
    return this.contextStore ?? this.v1Store;
  }

  get isMigrated() {
    return this.store === this.v2Store;
  }

  get needsV1Record() {
    // true while the code that receives `onCreate` still lives on the old store;
    // the template that renders this leaf knows, so it passes that in
    return this.args.callerOnV1 === true;
  }

  async createEntry(params) {
    const record = this.store.createRecord('log-entry', params);

    if (!this.isMigrated) {
      // the unmigrated side saves through ember-data's own adapter
      await record.save();
      await this.args.onCreate(record);
      return;
    }

    // the mutation builders set the url, method and headers but leave the body to the app
    const init = createRecord(record);
    init.body = JSON.stringify({ data: this.store.cache.peek(cacheKeyFor(record)) });
    await this.store.request(init);

    let result = record;

    if (this.needsV1Record) {
      // `onCreate` belongs to unmigrated code, which only understands v1 records
      result = await this.v1Store.findRecord('log-entry', record.id, { reload: true });
    }

    await this.args.onCreate(result);
  }
}
```

The branch on `isMigrated` comes first because `cacheKeyFor`, the mutation builders, and every
other `@warp-drive/*` helper accept only records the WarpDrive store created. Handing them a record
from the `ember-data` store fails. A development build throws
`is not a ReactiveResource or Model known to WarpDrive`. The unmigrated side keeps saving the way
it always did.

The migrated side saves with a request builder, to show a request that skips the adapter.
`record.save()` also works there while `legacyRequests` is on, and it goes through your adapter and
serializer.

`cache.peek` returns the resource with each relationship as a `{ type, id, lid }` identifier, so
the body is safe to serialize even when the record has an inverse. For a new record it carries
`id: null` and the client-side `lid`. Most servers ignore members they don't know. If yours rejects
them, build `data` by hand from the attributes and relationship identifiers you mean to send.

The re-fetch through `v1Store` applies only when the leaf is inside a provider and the code that
receives `onCreate` is still on the old store. The template that renders the leaf there passes the
flag:

```hbs
<StatefulButton @callerOnV1={{true}} @onCreate={{this.addEntry}} />
```

The response to the create request gives the record its `id`, and the re-fetch uses that `id`. A route whose
controller and components have all moved receives `v2-store` records from this leaf and needs no
translation, so a shared leaf often needs only the fallback. When the re-fetch does apply, that
second request fetches data you already hold. It is the cost of translating across the boundary,
which is the argument for moving the boundary instead. Treat this pattern as an escape hatch, and
prefer reshaping the slice so the whole interaction lands in one store.

## Finishing the migration

Once the last slice moves, remove `ember-data` and the `@ember-data/*` packages along with their
build config, delete the old store service if your app has one (`app/services/store.js`), and
delete each Model that a schema replaced. Then rename `v2-store` to `store`. After the rename,
change each `@service('v2-store')` and each `@consume('store')` to `@service store`, and delete
the providers. A shared leaf such as `StatefulButton` loses its fallback and its `isMigrated`
branch. That is the
[Post Migration](/upgrading/v5/index.md#post-migration) checklist of the 4.x to 5.x guide minus
its last step, the rename of `@warp-drive-mirror` imports, because your imports are already
`@warp-drive/*`.

Each store is configured independently, so the second store is also where you drop what you no
longer want. A slice whose requests all go through `store.request` needs no adapter and no
serializer, and a type with a schema needs no `Model`.

If the new store still uses an adapter or a serializer at this point, change its imports in the
same change as the rename. `@warp-drive/legacy` exports the same classes by name, for example
`import { JSONAPIAdapter } from '@warp-drive/legacy/adapter/json-api'` and
`import { JSONAPISerializer } from '@warp-drive/legacy/serializer/json-api'`. They inject the
`store` service, so they work with the new store once it has that name.

Tests written for the migration itself go with it. A test that asserts the two stores resolve as
distinct services, or that a record cannot cross from one to the other, describes a state that no
longer exists once the second store is the only one. Delete those tests in the same change that
deletes the old store, and keep the tests that cover the behavior each slice has on its own.
