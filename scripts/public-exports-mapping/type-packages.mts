/**
 * The DefinitelyTyped packages that gave a release its types (CONTRACT.md, "Releases").
 *
 * EmberData 4.12 and 5.0 publish no types. A TypeScript app on them installs `@types/ember-data`
 * and `@types/ember-data__<name>` and imports names that no release exports, such as
 * `import type { SyncHasMany } from '@ember-data/model'`. `releases.json#typePackages` lists those
 * packages per release, each at an exact version. The surface of such a release adds each name
 * with a type meaning that a type package gives a module and that the module does not export:
 * `kind` `type`, `decl` `external:<file of the type package>#<name>`
 * (`external:@types/ember-data__model#SyncHasMany`). A module that only a type package gives joins
 * the surface when the release has its package. The audit compares those tokens with the type
 * packages, and its shapes carry where each name comes from, for the judge's evidence.
 *
 * A type package is `@types/<name>` for the package `<name>`, and `@types/<scope>__<name>` for
 * `@<scope>/<name>`. Each `.d.ts` file of it gives types to the module TypeScript resolves to it:
 * `index.d.ts` to the package, `rest.d.ts` and `rest/index.d.ts` to `<package>/rest`.
 */
import path from 'node:path';

import { DATA_ROOT } from './artifacts.mts';
import { releasesIn } from './data.mts';
import type { Surface } from './diff.mts';
import { exportsOfSource } from './exports.mts';
import { fetchTarball, openPublished, type Pack, printDeclaration, type PublishedPackage } from './published.mts';

export type TypePackageRef = { name: string; version: string };

/**
 * What one `.d.ts` file of a type package exports, under the module it gives types to: `names`
 * have a type meaning, `values` have a value meaning only (`export const`, a function), and
 * `unresolved` alias a declaration outside the type packages of the release.
 */
export type TypeModule = { file: string; names: string[]; values: string[]; unresolved: string[] };

const ENTRY = /^(@types\/[a-z0-9][a-z0-9._-]*)@(\d+\.\d+\.\d+)$/;
const DTS = /\.d\.ts$/;
const PREFIX = 'external:@types/';
/** How many aliases the evidence follows from the exporting statement. */
const MAX_HOPS = 4;

/**
 * The type packages `releases.json#typePackages` lists for `version`, or none. The whole key is
 * checked on every read: an object from a listed release to a sorted list of
 * `@types/<name>@<major.minor.patch>`, one version per package.
 */
export function typePackagesOf(version: string, dataRoot: string = DATA_ROOT): TypePackageRef[] {
  const listed = releasesIn(dataRoot);
  const all: unknown = listed?.typePackages;
  if (all === undefined || !listed) return [];
  const where = `${path.join(dataRoot, 'releases.json')} typePackages`;
  if (!all || typeof all !== 'object' || Array.isArray(all)) throw new Error(`${where}: not an object`);
  for (const [release, entries] of Object.entries(all)) {
    if (!listed.releases.includes(release)) throw new Error(`${where}: ${release} is not a listed release`);
    if (!Array.isArray(entries) || entries.some((entry) => typeof entry !== 'string' || !ENTRY.test(entry))) {
      throw new Error(`${where}["${release}"]: each entry is "@types/<name>@<major.minor.patch>"`);
    }
    const names = entries.map((entry) => (ENTRY.exec(entry) as RegExpExecArray)[1]);
    const twice = names.find((name, i) => names.indexOf(name) !== i);
    if (twice) throw new Error(`${where}["${release}"]: lists ${twice} twice; give one version per package`);
    if (entries.some((entry, i) => i > 0 && entries[i - 1] > entry)) {
      throw new Error(`${where}["${release}"]: the list is not sorted`);
    }
  }
  const entries: string[] = Object.hasOwn(all, version) ? (all as Record<string, string[]>)[version] : [];
  return entries.map((entry) => {
    const [, name, exact] = ENTRY.exec(entry) as RegExpExecArray;
    return { name, version: exact };
  });
}

/**
 * The package a type package gives types to: `@types/ember-data__model` is `@ember-data/model`.
 */
export function typedPackage(name: string): string {
  const bare = name.slice('@types/'.length);
  const scope = bare.indexOf('__');
  return scope === -1 ? bare : `@${bare.slice(0, scope)}/${bare.slice(scope + 2)}`;
}

/**
 * `<base>` for `index.d.ts`, `<base>/<path>` for `<path>.d.ts` and `<path>/index.d.ts`, null for a
 * file that is not a `.d.ts`.
 */
function specifierOf(base: string, file: string): string | null {
  if (!DTS.test(file)) return null;
  const sub = file.replace(DTS, '').replace(/(^|\/)index$/, '');
  return sub ? `${base}/${sub}` : base;
}

/**
 * The module a file of a type package gives types to: `@types/ember-data__adapter`, `rest.d.ts`
 * is `@ember-data/adapter/rest`. Null for a file that is not a `.d.ts`.
 */
export function moduleOfTypeFile(name: string, file: string): string | null {
  return specifierOf(typedPackage(name), file);
}

/**
 * The declaration id of a name a type package file exports: `external:`, the file as a specifier
 * of the type package, `#`, the export name (`external:@types/ember-data__adapter/rest#default`).
 */
export function typeDecl(name: string, file: string, exported: string): string {
  return `external:${specifierOf(name, file)}#${exported}`;
}

/** Whether a declaration id names an export of a type package. */
export function isTypePackageDecl(decl: string): boolean {
  return decl.startsWith(PREFIX);
}

/**
 * The type package a declaration id names: `@types/ember-data` for
 * `external:@types/ember-data/model#ModelRegistry`. Null for any other id.
 */
export function typePackageOfDecl(decl: string): string | null {
  if (!isTypePackageDecl(decl)) return null;
  return decl.slice('external:'.length).split(/[/#]/).slice(0, 2).join('/');
}

/**
 * The type packages, from the tarball cache that `published.mts` keeps (`npm pack` the first
 * time). Throws for a version the registry does not have, since `releases.json` names it.
 */
export async function openTypePackages(
  refs: TypePackageRef[],
  { cacheDir, pack }: { cacheDir?: string; pack?: Pack } = {}
): Promise<PublishedPackage[]> {
  const packages: PublishedPackage[] = [];
  for (const ref of refs) {
    const tarball = await fetchTarball(ref.name, ref.version, { cacheDir, pack });
    if (!tarball.path) {
      throw new Error(`the registry has no ${ref.name}@${ref.version}, which releases.json typePackages lists`);
    }
    const pkg = openPublished(tarball.path);
    if (pkg.name !== ref.name || pkg.version !== ref.version) {
      throw new Error(`${tarball.path} holds ${pkg.name}@${pkg.version}, expected ${ref.name}@${ref.version}`);
    }
    packages.push(pkg);
  }
  return packages;
}

/**
 * Every module a type package gives types to, with the file and its export names, split by
 * meaning (`TypeModule`). A module that two files reach (`rest.d.ts`, `rest/index.d.ts`) takes the
 * one TypeScript resolves first.
 * @param packages  the type packages of the release, where an alias may lead
 * @param report  takes a parse error, an `export *` and an `export =` (whose names are not listed)
 */
export function typeModules(
  pkg: PublishedPackage,
  packages: PublishedPackage[],
  report: (code: string, message: string) => void = () => {}
): Map<string, TypeModule> {
  const modules: Map<string, TypeModule> = new Map();
  for (const file of [...pkg.files.keys()].sort()) {
    const module = moduleOfTypeFile(pkg.name, file);
    if (module === null || modules.has(module)) continue;
    const where = `${pkg.name}@${pkg.version} ${file}`;
    const { exports, errors } = exportsOfSource(file, (pkg.files.get(file) as Buffer).toString('utf8'));
    for (const message of errors) report('type-package-parse-error', `${where}: ${message}`);
    if (pkg.parse(file).program.body.some((statement: any) => statement.type === 'TSExportAssignment')) {
      report('type-package-export-assignment', `${where}: export = is not followed; its names are not added`);
    }
    const found: Set<string> = new Set();
    for (const record of exports) {
      if (record.form !== 'star') found.add(record.name);
      else {
        report(
          'type-package-star',
          `${where}: export * from '${record.from}' is not followed; its names are not added`
        );
      }
    }
    const record: TypeModule = { file, names: [], values: [], unresolved: [] };
    for (const name of [...found].sort()) {
      const meaning = typeMeaning(packages, pkg, file, name);
      (meaning === null ? record.unresolved : meaning ? record.names : record.values).push(name);
    }
    modules.set(module, record);
  }
  return modules;
}

/**
 * Adds to `surface`, in place, each name with a type meaning that a type package gives one of its
 * modules and that the module does not export, as a `type` export with a type package `decl`. A
 * name the module has stays as the source scan wrote it. A name with a value meaning only is not
 * added, because the release's JavaScript does not export that value (`type-package-value-only`);
 * neither is a name whose declaration is outside the type packages (`type-package-unresolved`).
 * A module the surface lacks is added, with `entry` the type package file, when the release has
 * its package; else it gets nothing (`type-module-not-in-surface`). A module in `skip` gets
 * nothing, because the rule reports it whole (`type-module-reported`). When two packages give a
 * module the same name, the package that sorts first wins.
 * @param skip  modules to add nothing to: `preferences.report`
 */
export function addTypePackages(
  surface: Surface,
  packages: PublishedPackage[],
  { skip = [], report = () => {} }: { skip?: Iterable<string>; report?: (code: string, message: string) => void } = {}
): Surface {
  const skipped = new Set(skip);
  for (const pkg of [...packages].sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const owner = typedPackage(pkg.name);
    for (const [module, { file, names, values, unresolved }] of typeModules(pkg, packages, report)) {
      const where = `${module}: ${pkg.name}@${pkg.version} ${file}`;
      const has = Object.hasOwn(surface.modules, module);
      if (!has && !Object.hasOwn(surface.packages, owner)) {
        report('type-module-not-in-surface', `${where} gives it types; the release has no package ${owner}`);
        continue;
      }
      const missing = (list: string[]) =>
        has ? list.filter((n) => !Object.hasOwn(surface.modules[module].exports, n)) : list;
      const added = missing(names);
      if (skipped.has(module)) {
        if (added.length) {
          report(
            'type-module-reported',
            `${module}: the rule reports this module whole; ${added.length} names of ${pkg.name} not added`
          );
        }
        continue;
      }
      const valueOnly = missing(values);
      if (valueOnly.length) {
        report('type-package-value-only', `${where}: no type meaning for ${valueOnly.join(', ')}; not added`);
      }
      const outside = missing(unresolved);
      if (outside.length) {
        report(
          'type-package-unresolved',
          `${where}: no declaration in the type packages for ${outside.join(', ')}; not added`
        );
      }
      if (!added.length) continue;
      if (!has) {
        surface.modules[module] = { package: owner, entry: typeEntry(pkg.name, file), forward: null, exports: {} };
        surface.packages[owner].modules = [...surface.packages[owner].modules, module].sort();
      }
      const { exports } = surface.modules[module];
      for (const name of added) exports[name] = { kind: 'type', decl: typeDecl(pkg.name, file, name) };
    }
  }
  return surface;
}

/**
 * The `entry` of a module that only a type package gives: `external:`, then the file as a
 * specifier of the type package (`external:@types/ember-data/types/registries/model`).
 */
function typeEntry(name: string, file: string): string {
  return `external:${specifierOf(name, file)}`;
}

/** Whether a module record comes from a type package alone, with no file in the release. */
export function isTypeModule(record: { entry?: string }): boolean {
  return record.entry !== undefined && isTypePackageDecl(record.entry);
}

/** Where a name leads in the type packages: the declarations it binds, null for one outside them. */
type Scope = { pkg: PublishedPackage; file: string; statements: any[]; top: any[] };
type Resolved = { node: any; scope: Scope } | null;

/** How many aliases and namespace members the meaning follows before it gives up. */
const MAX_DEPTH = 16;
const TYPE_DECLARATIONS = new Set([
  'TSInterfaceDeclaration',
  'TSTypeAliasDeclaration',
  'ClassDeclaration',
  'TSEnumDeclaration',
]);
/** A module namespace object, `import * as ns`, as the target of a name. */
const MODULE = 'ModuleNamespace';

/**
 * Whether the name `file` of `pkg` exports has a type meaning: it is, or aliases, an interface, a
 * type alias, a class, an enum or a namespace that holds one of them. False for a value only (a
 * function, `const`, `let`, `var`); null when an alias leads outside `packages`. TypeScript merges
 * declarations of one name, so one with a type meaning is enough.
 */
function typeMeaning(packages: PublishedPackage[], pkg: PublishedPackage, file: string, name: string) {
  const top = pkg.parse(file).program.body;
  return meaningOf(packages, exportOf(packages, { pkg, file, statements: top, top }, name, 0), 0);
}

function meaningOf(packages: PublishedPackage[], found: Resolved[], depth: number): boolean | null {
  let unknown = !found.length;
  for (const entry of found) {
    const meaning = entry === null ? null : nodeMeaning(packages, entry, depth);
    if (meaning) return true;
    if (meaning === null) unknown = true;
  }
  return unknown ? null : false;
}

function nodeMeaning(packages: PublishedPackage[], { node, scope }: { node: any; scope: Scope }, depth: number) {
  if (TYPE_DECLARATIONS.has(node.type)) return true;
  if (node.type === MODULE) return null;
  if (node.type !== 'TSModuleDeclaration') return false;
  if (depth > MAX_DEPTH) return null;
  const inner = { ...scope, statements: namespaceBody(node) };
  const members = inner.statements.flatMap((statement) =>
    declaredNames(unwrap(statement)).flatMap((name) => resolveLocal(packages, inner, name, depth + 1, false))
  );
  return members.length ? meaningOf(packages, members, depth + 1) : false;
}

function namespaceBody(node: any): any[] {
  return node.body?.type === 'TSModuleBlock' ? node.body.body : [];
}

/** The declaration an `export` statement wraps, or the statement itself. */
function unwrap(statement: any): any {
  return (statement.type === 'ExportNamedDeclaration' || statement.type === 'ExportDefaultDeclaration') &&
    statement.declaration
    ? statement.declaration
    : statement;
}

/** What the module of `scope` exports as `name`. */
function exportOf(packages: PublishedPackage[], scope: Scope, name: string, depth: number): Resolved[] {
  for (const statement of scope.top) {
    if (statement.type === 'ExportDefaultDeclaration') {
      if (name !== 'default') continue;
      const node = statement.declaration;
      if (node.id?.type === 'Identifier') return resolveLocal(packages, scope, node.id.name, depth, true);
      const path = qualifiedPath(node);
      return path ? resolvePath(packages, scope, path, depth + 1) : [{ node, scope }];
    }
    if (statement.type !== 'ExportNamedDeclaration') continue;
    if (statement.declaration) {
      if (declaredNames(statement.declaration).includes(name)) return resolveLocal(packages, scope, name, depth, true);
      continue;
    }
    for (const specifier of statement.specifiers ?? []) {
      if (nameOf(specifier.exported) !== name) continue;
      const local = nameOf(specifier.local);
      return statement.source
        ? resolveExport(packages, scope, statement.source.value, local, depth + 1)
        : resolveLocal(packages, scope, local, depth, true);
    }
  }
  return [null];
}

/**
 * Every declaration of `name` in `scope`, through `import X = A.B` aliases. With `outer`, a name
 * the scope lacks is looked up in the file and then among its imports.
 */
function resolveLocal(
  packages: PublishedPackage[],
  scope: Scope,
  name: string,
  depth: number,
  outer: boolean
): Resolved[] {
  if (depth > MAX_DEPTH) return [null];
  const found: Resolved[] = [];
  for (const statement of scope.statements) {
    const node = unwrap(statement);
    if (!declaredNames(node).includes(name)) continue;
    if (node.type !== 'TSImportEqualsDeclaration') found.push({ node, scope });
    else {
      const path = qualifiedPath(node.moduleReference);
      found.push(...(path ? resolvePath(packages, scope, path, depth + 1) : [null]));
    }
  }
  if (found.length || !outer) return found;
  if (scope.statements !== scope.top)
    return resolveLocal(packages, { ...scope, statements: scope.top }, name, depth, true);
  const imported = importOf(scope.top, name);
  return imported ? resolveExport(packages, scope, imported.from, imported.imported, depth + 1) : [null];
}

/** The declarations a qualified name such as `DS.Model` binds. */
function resolvePath(packages: PublishedPackage[], scope: Scope, path: string[], depth: number): Resolved[] {
  let found = resolveLocal(packages, scope, path[0], depth, true);
  for (const member of path.slice(1)) {
    found = found.flatMap((entry): Resolved[] => {
      if (entry === null) return [null];
      if (entry.node.type === MODULE) return exportOf(packages, entry.scope, member, depth + 1);
      if (entry.node.type !== 'TSModuleDeclaration') return [];
      const inner = { ...entry.scope, statements: namespaceBody(entry.node) };
      return resolveLocal(packages, inner, member, depth + 1, false);
    });
    if (!found.length) return [null];
  }
  return found;
}

/** What `specifier`, imported in the file of `scope`, exports as `name` (`*`: the module itself). */
function resolveExport(
  packages: PublishedPackage[],
  scope: Scope,
  specifier: string,
  name: string,
  depth: number
): Resolved[] {
  let target: { pkg: PublishedPackage; file: string | null } | null;
  if (specifier.startsWith('.')) {
    const joined = path.posix.join(path.posix.dirname(scope.file), specifier);
    target = { pkg: scope.pkg, file: fileOf(scope.pkg, joined === '.' ? '' : `/${joined}`) };
  } else {
    const owner = longestOwner(packages, specifier, (pkg) => typedPackage(pkg.name));
    target = owner && { pkg: owner, file: fileOf(owner, specifier.slice(typedPackage(owner.name).length)) };
  }
  if (!target?.file) return [null];
  const top = target.pkg.parse(target.file).program.body;
  const next: Scope = { pkg: target.pkg, file: target.file, statements: top, top };
  return name === '*' ? [{ node: { type: MODULE }, scope: next }] : exportOf(packages, next, name, depth);
}

/**
 * Where an export of a type package comes from, for the judge: one line per hop, each naming the
 * package and its version, the file and the statement, from the exporting statement to the
 * declaration it aliases (a `DS.SyncHasMany` member of the namespace `@types/ember-data`
 * declares). Null when `decl` names no file of these packages, or the file does not export it.
 */
export function typeEvidence(packages: PublishedPackage[], decl: string): string | null {
  if (!isTypePackageDecl(decl)) return null;
  const hash = decl.lastIndexOf('#');
  const specifier = decl.slice('external:'.length, hash);
  const exported = decl.slice(hash + 1);
  const owner = longestOwner(packages, specifier, (pkg) => pkg.name);
  const file = owner && fileOf(owner, specifier.slice(owner.name.length));
  if (!owner || !file) return null;
  const lines: string[] = [];
  let next: Hop | null = { pkg: owner, file, name: exported, member: null };
  for (let hop = 0; next && hop < MAX_HOPS; hop++) next = follow(packages, next, lines);
  return lines.length ? lines.join('\n') : null;
}

type Hop = { pkg: PublishedPackage; file: string; name: string; member: string | null };

function longestOwner(packages: PublishedPackage[], specifier: string, base: (pkg: PublishedPackage) => string) {
  let found: PublishedPackage | null = null;
  for (const pkg of packages) {
    const name = base(pkg);
    if ((specifier === name || specifier.startsWith(`${name}/`)) && (!found || name.length > base(found).length)) {
      found = pkg;
    }
  }
  return found;
}

/**
 * The file of `pkg` that TypeScript resolves `<package><sub>` to.
 * @param sub  empty or `/<path>`
 */
function fileOf(pkg: PublishedPackage, sub: string): string | null {
  const rest = sub.replace(/^\//, '');
  const candidates = rest ? [`${rest}.d.ts`, `${rest}/index.d.ts`] : ['index.d.ts'];
  return candidates.find((file) => pkg.has(file)) ?? null;
}

/**
 * Prints the statement of `hop` that exports its name (or, with `member`, the member of the
 * namespace that name binds) and returns the hop it aliases, or null where the chain ends.
 */
function follow(packages: PublishedPackage[], hop: Hop, lines: string[]): Hop | null {
  const { source, program, comments } = hop.pkg.parse(hop.file);
  const where = `${hop.pkg.name}@${hop.pkg.version} ${hop.file}`;
  const body: any[] = program.body;
  if (hop.member !== null) {
    const namespace = localDeclaration(body, hop.name);
    const inner: any[] = namespace?.type === 'TSModuleDeclaration' ? (namespace.body?.body ?? []) : [];
    const member = localDeclaration(inner, hop.member);
    if (!member) return null;
    lines.push(`${where}, ${hop.name}.${hop.member}: ${printDeclaration(source, comments, member, hop.member)}`);
    return null;
  }
  const found = exportingStatement(body, hop.name);
  if (!found) return null;
  lines.push(`${where}: ${printDeclaration(source, comments, found.statement, hop.name)}`);
  const target = found.target;
  if (!target) return null;
  if ('from' in target) return hopTo(packages, target.from, target.name, null);
  // a local binding: an import, a namespace member reached through one, or a declaration here
  const [head, ...rest] = target.path;
  const imported = importOf(body, head);
  if (imported) {
    if (rest.length === 0) return hopTo(packages, imported.from, imported.imported, null);
    return hopTo(packages, imported.from, imported.imported, rest.join('.'));
  }
  if (rest.length) return { ...hop, name: head, member: rest.join('.') };
  const local = localDeclaration(body, head);
  if (local && local !== found.statement && local !== found.statement.declaration) {
    lines.push(`${where}, ${head}: ${printDeclaration(source, comments, local, head)}`);
  }
  return null;
}

/**
 * The hop for `name` of the module `specifier` names; when the export is a namespace, `member`
 * names the member to print.
 */
function hopTo(packages: PublishedPackage[], specifier: string, name: string, member: string | null): Hop | null {
  const owner = longestOwner(packages, specifier, (pkg) => typedPackage(pkg.name));
  const file = owner && fileOf(owner, specifier.slice(typedPackage(owner.name).length));
  if (!owner || !file) return null;
  if (member === null) return { pkg: owner, file, name, member: null };
  // `DS.SyncHasMany` where `DS` is the default export: the namespace that default names
  const { program } = owner.parse(file);
  const statement = exportingStatement(program.body, name);
  const local = statement?.target && 'path' in statement.target ? statement.target.path.join('.') : name;
  return { pkg: owner, file, name: local, member };
}

/**
 * The statement that exports `name`, and what it binds: a module and a name (`from`), or a
 * qualified name of this file (`path`, `['DS', 'Model']`); no target when the statement declares
 * the binding itself.
 */
function exportingStatement(
  body: any[],
  name: string
): { statement: any; target: { from: string; name: string } | { path: string[] } | null } | null {
  for (const statement of body) {
    if (statement.type === 'ExportDefaultDeclaration' && name === 'default') {
      const node = statement.declaration;
      const path = qualifiedPath(node);
      return { statement, target: path ? { path } : null };
    }
    if (statement.type !== 'ExportNamedDeclaration') continue;
    const declaration = statement.declaration;
    if (declaration) {
      if (!declaredNames(declaration).includes(name)) continue;
      if (declaration.type === 'TSImportEqualsDeclaration') {
        const path = qualifiedPath(declaration.moduleReference);
        return { statement, target: path ? { path } : null };
      }
      // `export let BuildURLMixin: DS.BuildURLMixin`, `export const x: typeof DS.x`
      const annotation = declaration.declarations?.[0]?.id?.typeAnnotation?.typeAnnotation;
      const path = qualifiedPath(annotation?.typeName ?? annotation?.exprName);
      return { statement, target: path && path.length > 1 ? { path } : null };
    }
    for (const specifier of statement.specifiers ?? []) {
      if (nameOf(specifier.exported) !== name) continue;
      const local = nameOf(specifier.local);
      return {
        statement,
        target: statement.source ? { from: statement.source.value, name: local } : { path: [local] },
      };
    }
  }
  return null;
}

/** `DS.Model` as `['DS', 'Model']`; null for anything but an identifier or a qualified name. */
function qualifiedPath(node: any): string[] | null {
  if (!node) return null;
  if (node.type === 'Identifier') return [node.name];
  if (node.type === 'TSQualifiedName') {
    const left = qualifiedPath(node.left);
    return left ? [...left, node.right.name] : null;
  }
  if (node.type === 'MemberExpression' && !node.computed) {
    const left = qualifiedPath(node.object);
    return left ? [...left, node.property.name] : null;
  }
  return null;
}

function importOf(body: any[], local: string): { from: string; imported: string } | null {
  for (const statement of body) {
    if (statement.type !== 'ImportDeclaration') continue;
    for (const specifier of statement.specifiers ?? []) {
      if (specifier.local.name !== local) continue;
      const imported =
        specifier.type === 'ImportDefaultSpecifier'
          ? 'default'
          : specifier.type === 'ImportNamespaceSpecifier'
            ? '*'
            : nameOf(specifier.imported);
      return { from: statement.source.value, imported };
    }
  }
  return null;
}

/** The declaration of `name` among `statements`, through an `export` that wraps it. */
function localDeclaration(statements: any[], name: string): any {
  for (const statement of statements) {
    const node =
      (statement.type === 'ExportNamedDeclaration' || statement.type === 'ExportDefaultDeclaration') &&
      statement.declaration
        ? statement.declaration
        : statement;
    if (declaredNames(node).includes(name)) return node;
  }
  return null;
}

function declaredNames(node: any): string[] {
  if (node.type === 'VariableDeclaration') {
    return node.declarations.map((d: any) => (d.id.type === 'Identifier' ? d.id.name : null)).filter(Boolean);
  }
  return node.id?.type === 'Identifier' ? [node.id.name] : [];
}

function nameOf(node: any): string {
  return node.type === 'Literal' ? String(node.value) : node.name;
}
