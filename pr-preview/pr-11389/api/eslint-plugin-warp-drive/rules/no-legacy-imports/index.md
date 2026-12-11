---
url: https://canary.warp-drive.io/pr-preview/pr-11389/api/eslint-plugin-warp-drive/rules/no-legacy-imports.md
description: >-
  Lint rule, with autofix, that rewrites imports written against an older
  EmberData or WarpDrive release to the modules that hold those exports in a
  newer one, and reports the imports it cannot rewrite.
---

| Rule | 🏷️ | ✨ |
| ---- | -- | -- |
| `no-legacy-imports` | 🏆 | ✅ |

> \[!NOTE]
> Rewrites imports written against an older EmberData or WarpDrive release to the modules that
> hold the same exports in a newer one, and reports the imports it cannot rewrite. The rule
> decides from data that ships with the plugin: what every public module exported in each
> covered release since 4.12, how each export moved from one release to the next, and a
> judged answer for the exports whose history alone does not say where they went. It never
> reads the network.

> \[!TIP]
> This rule is autofixable. A fix can split one import declaration into several when its names
> moved to different modules, and it adds names to an import of the target module that is
> already in the file. Review the fixes in the diff.

## Examples

With `{ from: '4.12', to: '5.9' }`, before:

```js
import Store from '@ember-data/store';
import Model, { attr, hasMany, Unknown } from '@ember-data/model';
import Adapter from '@ember-data/adapter/rest';
import { ManyArray } from '@ember-data/model/-private';
import DS from 'ember-data';
```

After:

```js
import { Store } from '@warp-drive/core';
import Model, { attr, hasMany } from '@warp-drive/legacy/model';
import { Unknown } from '@ember-data/model';
import { RESTAdapter as Adapter } from '@warp-drive/legacy/adapter/rest';
import { ManyArray } from '@ember-data/model/-private';
import DS from 'ember-data';
```

Three imports stay as written, and each has a report:

* `Unknown` is **untracked**: `@ember-data/model` did not export it in 4.12.
* `ManyArray` has a **type-only target**: 5.9 has only a type by that name.
* `DS` gets the **side effect** report: no other module replaces `ember-data`. The message tells
  you to import each class from its own module, and the rule then rewrites those imports.

To move an app:

1. Set `from` to the release the app is on and `to` to the release you move to.
2. Run `eslint --fix`.
3. Read each report that remains. Its message names the next step, and
   [What the rule does with each import](#what-the-rule-does-with-each-import) explains each one.

## Options

```js
rules: {
  'warp-drive/no-legacy-imports': ['error', { from: '4.12', to: '5.9' }],
}
```

* `from` is the release your imports were written against. The default is `4.12`, the oldest
  release the data covers. Set it to the release your app was on before the upgrade: the same
  module path can mean different things in different releases.
* `to` is the release to rewrite the imports for. The default is the version of
  `@warp-drive/core` that resolves from the directory ESLint runs in, or the one that
  `ember-data` brings when the project depends only on `ember-data`. When none resolves, or the
  data does not cover it, the default is the newest release in the data. When that version is
  older than `from`, the default is `from`. Set `to` when the project is not yet on the release
  you move to: a package manager can put the `@warp-drive/core` of this plugin where the rule
  finds it.

Both take a version (`'5.9.1'`), its minor (`'5.9'`), any patch or prerelease of a minor
(`'5.9.0'`, `'5.10.0-alpha.1'`) or `'head'`, the unreleased version this plugin was built with.
The data lists 4.12, 5.0, 5.4, 5.5, 5.6, 5.7, 5.8 and 5.9: a release is listed only when it
moved or removed a public export. A minor between two listed releases means the older one:
`'5.3'` means 5.0. For a private module, a module with a path segment that starts with `-`,
the answer for such a minor can be wrong: 5.3 removed 9 names of private modules that 5.0 has.
A version older than 4.12 or newer than the data is an error when the rule starts, and the
error lists the versions the data covers.

ember-data 4.12 and 5.0 ship no types. A TypeScript app on those releases takes its types from
the DefinitelyTyped packages, such as `@types/ember-data__model`. For 4.12 and 5.0 the data also
has the names of those packages that have a type meaning: each interface, type alias and class
that the code of the release does not export. So
`import type { SyncHasMany } from '@ember-data/model'` moves to `HasMany` of
`@warp-drive/legacy/model`. The data also has the modules that only those packages declare, such
as `ember-data/types/registries/model`. The registries have no successor, and the report says
what to write in their place. One module is not covered: the data has no type names for
`ember-data` itself, because the rule reports each import of that module.

## What the rule does with each import

The rule looks at every top-level `import ... from '...'` declaration, including `import type`
and side-effect imports like `import '...'`. Each imported name gets one of these outcomes.

* **Rewrite** (`warp-drive.no-legacy-imports`). The export has a home in `to`, in another module
  or under another name. The fix imports it from there.
* **Rewrite to a private module** (`warp-drive.no-legacy-imports.private-target`). The only home
  is a module whose path has a segment starting with `-`, such as
  `@warp-drive/core/store/-private`. The fix still imports from there, and the message says so,
  because a private module can change in any release.
* **Removed** (`warp-drive.no-legacy-imports.removed`). Nothing in `to` continues the export, and
  the data has a judged decision that says so. The import is left as written. The message gives
  the address of the pull request that removed the export and the reason, which names what apps
  do instead when something exists. Change the code that uses the export. A namespace import of
  a module that is gone gets this report too: import the names you use one by one, and the rule
  then decides each name. A side-effect import of such a module is told to remove the import.
* **Unresolved** (`warp-drive.no-legacy-imports.unresolved`). Nothing in `to` continues the
  export, and nobody has judged what happened to it. It can have a new name that the data does
  not know. The import is left as written. The message names the last release that exports it
  and the first that does not, so you know which part of the changelog to read. The data has a
  decision for each export of 4.12 that the newest release does not continue. Two kinds of
  export have none yet: an export that first appeared in a 5.x release and then went away, and
  an export of 4.12 that an older `to` does not have. 4.12 got some code after 5.0 was released,
  so `to: '5.0'` gives this report for 30 names of 4.12.
* **Untracked** (`warp-drive.no-legacy-imports.untracked`). No release from `from` to `to`
  exports this name from the module, so the data has no record of where it went. Check the
  name, or set `from` to the release the code was written against. The rule does not send such
  a name anywhere, also when the module only re-exports another module in `to`. One case gets
  no report: a name that no release has, in a `@warp-drive/*` module that is newer than `from`
  and holds its own exports in `to`. The project can be on a release that is newer than the data.
* **Type-only target** (`warp-drive.no-legacy-imports.type-only-target`). A value import of
  something that was a value in `from` and is only a type in `to`, in another module or in the
  same one. The import would bring in a name with no runtime value, so it is left as written. Use
  `import type` if the name is only used as a type, and the rule then rewrites it when the type
  lives elsewhere. Otherwise it needs manual migration. A JavaScript file cannot import a type,
  so there the message says to change the code that uses the value.
* **Not installed** (`warp-drive.no-legacy-imports.not-installed`). In `to`, only `ember-data` or
  an `@ember-data/*` package exports the name, and your project does not have that package. This
  is the usual state after an in-place upgrade that removes `ember-data`. The import is left as
  written, and the rule does not move an import into such a package. Install the package at the
  `to` version, or change the code that uses the export. The rule looks for the package from the
  folder ESLint runs in. If `@warp-drive/core` is not installed there, the rule does not make
  this report, because it cannot tell what the project has. If `ember-data` is installed, each
  `@ember-data/*` package that it brings counts as installed. The rule looks each time it runs,
  so an editor shows the result of an install without a restart. A namespace import gets this
  report for its module. The message tells you to import the names one by one only when one of
  them has a home outside the package. A side-effect import uses no name, so its message says to
  remove the import or to install the package.
* **Side effect** (`warp-drive.no-legacy-imports.side-effect`). `ember-data` and
  `ember-data/store` set up things as a side effect of being imported, and no other module
  replaces them. No import of them is moved, and no import is moved into them: a name whose
  best home in `to` is one of them, such as `Store` from `ember-data/-private`, gets this report
  too.
  The message says what to do instead. For `ember-data/store`, create the store in your app:
  when `to` has `useLegacyStore` in `@warp-drive/legacy`, the message shows the call, and
  [Configure the Store](https://warp-drive.io/upgrading/v5/#step-4-configure-the-store) explains
  each option. For `ember-data`, import each class from its own module and run the rule again. A
  direct import is reported once for the declaration. `@ember-data/store` is another module: an
  import of it sets nothing up, and the rule rewrites its imports. When `to` is older than 5.6,
  the `Store` class is still in `@ember-data/store`, and the message names that module.
* **Keep**. The export did not move, or no release from `from` to `to` has the module.
  Third-party packages are never touched.

An import can be newer than `from`: the module came later, or the module did not export the
name in `from`. The rule reads such an import as code of the first later release, up to `to`,
that has it, and that release decides the outcome. So with the default `from`, an app that is
on 5.5 gets the right move for `import { getPromiseState } from '@ember-data/store/-private'`,
a name that 5.5 added. One kind of import stays as written without that step: an import that
`to` has in a `@warp-drive/*` module that holds the export itself, because the fix of this rule
writes such imports. Two kinds of import do not stay. A module that only re-exports another
module, such as `@warp-drive/core-types/symbols` in 5.9, is a shim, and its imports move. A name
that was a value when its module first had it, and that is only a type in `to`, gets the
outcome of the release that added it. Set `from` when a name that `from` has means another
thing in the release your code was written for.

One kind of module that only re-exports is not a shim. A facade is a module of a `@warp-drive/*`
package that re-exports a module of another package and that never held the exports itself.
`@warp-drive/core/build-config/deprecations` is a facade for
`@warp-drive/build-config/deprecations`: `@warp-drive/core` offers it, so that a project does
not need `@warp-drive/build-config` as a dependency of its own. An import of a facade stays as
written for each `from`, because the other package can be missing from the project. A shim is
different: it held the exports in an earlier release, and it stays only to keep old imports
alive.

When an export has several homes in `to`, the rule picks one by these rules, in order:

0. a module that holds the export before a shim or a facade, a module whose entry is a single
   `export * from` another module;
1. a public module before a private one;
2. a `@warp-drive/*` (or other modern) package before `ember-data` and `@ember-data/*`;
3. fewer path segments below the package name;
4. not deprecated;
5. a value before a type;
6. the same export name;
7. a module of the `@warp-drive/ember` package before other modules;
8. module name, then export name, in alphabetical order.

When the module and the name you import are one of the homes, the import stays unless rules 0
to 5 rank another home before it. With `{ from: '5.9', to: '5.9' }`,
`import type { PaginationState } from '@warp-drive/experiments/pagination'` stays as written,
although rule 7 prefers `@warp-drive/ember/experiments`.

## What the fix writes

* It keeps your local binding names. When the export was renamed, or a default export became a
  named one, the fix imports the new name under your old local name, as
  `RESTAdapter as Adapter` shows above. A named export that became a default one is imported as
  the default.
* Names that move to different modules split the declaration, one declaration per module, in
  the order the names first appear. Names that stay keep a declaration from the original module.
* `import type` and inline `type` specifiers stay type-only. A declaration whose names are all
  types is written as `import type`.
* When the file already imports from the target module, the fix adds the names to that
  declaration instead of writing a second one. It does not add to a namespace import, a
  side-effect import, an import with attributes, or values to an `import type` declaration.
  When two declarations move names to the same new module, the second one is merged in on
  ESLint's next fix pass.
* Quotes and semicolons follow the declaration being fixed. New lines use the line ending of
  the file.
* A declaration with a comment inside it is reported and not fixed, because the fix writes the
  declaration again from its names and the comment has no place in the result. Move the comment
  out of the declaration and run the fix again. A comment before or after the declaration stays.
* A declaration with import attributes (`with { ... }`) is reported and not fixed.
* Each fix is complete on its own, so one `eslint --fix` run merges one more declaration into a
  new import in each of its 10 passes. A file with more than 10 declarations that move to the
  same module needs a second run.

## Namespace and side-effect imports

`import * as ns from '...'` and `import '...'` depend on the whole module. They follow the
module's re-export target in `to` when the module is a shim, or the move of
the whole module when every export moved to one other module under the same names. They stay as
written while the module exists in `to`, and are reported as removed when it does not. The
report of a namespace import says to import the names one by one. A side-effect import uses no
name, so its report says to remove the import if nothing needs the module to load.

## What the rule ignores

* Imports from `warp-drive`, `@ember-data/codemods` and `eslint-plugin-warp-drive`, the packages
  the data does not map. The fix never moves an import into them either.
* Imports from `@warp-drive/diagnostic` and `@warp-drive/holodeck`. These test tools have their
  own versions, and they are not a part of each release.
* Re-exports, such as `export { attr } from '@ember-data/model'` and `export * from '...'`.
* Dynamic `import()` and CommonJS `require()`.
* Imports nested in a TypeScript `declare module` block.

When the plugin is installed without its data, for example from a checkout where the data was
not generated, the rule reports nothing.

## Variables

* [export=](variables/export=.md)

## Types

* [Entry](types/Entry.md)
* [Item](types/Item.md)
