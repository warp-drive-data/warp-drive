/**
 * Area C of scripts/public-exports-mapping: the published package (published.mts), the audit
 * against a surface (audit.mts) and the `audit` command.
 *
 * The fixture packages come from fixtures/public-exports-mapping/audit.mts: `kit/package/` is an
 * exports-map package, `kit.tar.gz` beside that module its packed form, and `addon/package/` a v1
 * addon read as an unpacked directory. No test reaches the network: `fetchTarball` is handed a
 * `pack` that copies the fixture tarball.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { canonical, REPO_ROOT, writeArtifact } from '../public-exports-mapping/artifacts.mts';
import { auditRelease, compareWithSurface, publishedKinds } from '../public-exports-mapping/audit.mts';
import { main } from '../public-exports-mapping/cli.mts';
import { run } from '../public-exports-mapping/commands/audit.mts';
import {
  fetchTarball,
  isChunk,
  type ModuleRecord,
  openPublished,
  type Pack,
  packagesAt,
  PublishedPackage,
  PublishedRelease,
  readPublished,
  readTarball,
  tarballPath,
  unpublishedMarkerPath,
} from '../public-exports-mapping/published.mts';
import { tempDir } from './-run-script.mjs';
import { tree as AUDIT_TREE } from './fixtures/public-exports-mapping/audit.mts';
import { materialize } from './fixtures/public-exports-mapping/tree.mts';
import { typePack } from './fixtures/public-exports-mapping/type-packages.mts';

/** The fixture packages, written to disk once for this file. */
const FIXTURES = materialize(AUDIT_TREE, 'warp-drive-audit-fixtures-');
const KIT_TGZ = path.join(import.meta.dirname, 'fixtures', 'public-exports-mapping', 'kit.tar.gz');
const KIT_DIR = path.join(FIXTURES, 'kit', 'package');
const ADDON_DIR = path.join(FIXTURES, 'addon', 'package');
const AMBIENT_FILE =
  'types/ambient-declarations-kept-in-a-directory-with-a-deliberately-long-name/ambient-modules-declared-for-typescript-consumers.d.ts';

const KIT = { name: '@fixture/kit', dir: 'packages/kit', version: '1.2.3' };
const GONE = { name: '@fixture/gone', dir: 'packages/gone', version: '0.1.0' };
const NEW = { name: '@fixture/new', dir: 'packages/new', version: '3.0.0' };

/**
 * A `pack` that serves the fixture tarball for `@fixture/kit@1.2.3` and reports every other
 * version as missing from the registry, recording each call.
 */
function fixturePack() {
  const calls: string[] = [];
  const pack: Pack = async ({ name, version, destination }) => {
    calls.push(`${name}@${version}`);
    if (name !== KIT.name || version !== KIT.version) return null;
    const file = path.join(destination, 'fixture-kit-1.2.3.tgz');
    copyFileSync(KIT_TGZ, file);
    return file;
  };
  return { pack, calls };
}

/**
 * A surface in the contract's shape that disagrees with the published fixture in every way the
 * audit reports.
 */
function fixtureSurface() {
  return {
    schema: 1,
    kind: 'surface',
    version: '1.2.3',
    tag: 'v1.2.3',
    packages: {
      '@fixture/kit': {
        dir: 'packages/kit',
        modules: ['@fixture/kit', '@fixture/kit/gone', '@fixture/kit/internal', '@fixture/kit/widget'],
      },
      '@fixture/gone': { dir: 'packages/gone', modules: ['@fixture/gone'] },
      '@fixture/elsewhere': { dir: 'packages/elsewhere', modules: ['@fixture/elsewhere'] },
    },
    modules: {
      '@fixture/kit': {
        package: '@fixture/kit',
        entry: 'packages/kit/src/index.ts',
        forward: null,
        exports: {
          Widget: { kind: 'value', decl: 'packages/kit/src/widget.ts#Widget' },
          makeWidget: { kind: 'value', decl: 'packages/kit/src/widget.ts#createWidget' },
          WidgetOptions: { kind: 'type', decl: 'packages/kit/src/widget.ts#WidgetOptions' },
          VERSION: { kind: 'type', decl: 'packages/kit/src/index.ts#VERSION' },
          Shared: { kind: 'value', decl: 'packages/kit/src/shared.ts#Shared' },
          removed: { kind: 'value', decl: 'packages/kit/src/removed.ts#removed' },
        },
      },
      '@fixture/kit/widget': {
        package: '@fixture/kit',
        entry: 'packages/kit/src/widget.ts',
        forward: null,
        exports: {
          Widget: { kind: 'value', decl: 'packages/kit/src/widget.ts#Widget' },
          WidgetOptions: { kind: 'type', decl: 'packages/kit/src/widget.ts#WidgetOptions' },
          makeWidget: { kind: 'value', decl: 'packages/kit/src/widget.ts#createWidget' },
        },
      },
      '@fixture/kit/gone': {
        package: '@fixture/kit',
        entry: 'packages/kit/src/gone.ts',
        forward: null,
        exports: { gone: { kind: 'value', decl: 'packages/kit/src/gone.ts#gone' } },
      },
      '@fixture/kit/internal': {
        package: '@fixture/kit',
        entry: 'packages/kit/src/internal.ts',
        forward: null,
        exports: { secret: { kind: 'value', decl: 'packages/kit/src/internal.ts#secret' } },
      },
      '@fixture/gone': {
        package: '@fixture/gone',
        entry: 'packages/gone/src/index.ts',
        forward: null,
        exports: { gone: { kind: 'value', decl: 'packages/gone/src/index.ts#gone' } },
      },
      '@fixture/elsewhere': {
        package: '@fixture/elsewhere',
        entry: 'packages/elsewhere/src/index.ts',
        forward: null,
        exports: { here: { kind: 'value', decl: 'external:@fixture/elsewhere#here' } },
      },
    },
  };
}

function filesUnder(root: string) {
  const files: Map<string, Buffer> = new Map();
  const walk = (dir: string) => {
    for (const entry of readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const relative = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(relative);
      else files.set(relative, readFileSync(path.join(root, relative)));
    }
  };
  walk('');
  return files;
}

test('the fixture tarball holds exactly the fixture directory, long paths included', () => {
  const fromTarball = readTarball(KIT_TGZ);
  const fromDirectory = filesUnder(KIT_DIR);
  assert.deepEqual([...fromTarball.keys()].sort(), [...fromDirectory.keys()].sort());
  for (const [file, bytes] of fromDirectory) assert.ok(bytes.equals(fromTarball.get(file)!), `${file} drifted`);
  assert.ok(fromTarball.has(AMBIENT_FILE), 'the pax path header names the long file');
});

test('readPublished records the exports map and every target that does not ship', () => {
  const kit = readPublished(KIT_TGZ);
  const manifest = JSON.parse(readFileSync(path.join(KIT_DIR, 'package.json'), 'utf8'));
  assert.equal(kit.published, true);
  assert.equal(kit.version, '1.2.3');
  assert.equal(kit.modulesFrom, 'exports');
  assert.deepEqual(kit.exports, manifest.exports);
  assert.deepEqual(kit.missing, {
    './gone': { default: ['./lib/gone.js'] },
    './legacy/*': { default: ['./legacy/*.cjs'] },
    './*': { types: ['./lib/extra.d.ts'] },
  });
});

test('readPublished expands pattern keys past chunks, explicit aliases and nested condition targets', () => {
  const kit = readPublished(KIT_TGZ);
  assert.deepEqual(Object.keys(kit.modules), [
    '@fixture/kit',
    '@fixture/kit/ambient',
    '@fixture/kit/deep',
    '@fixture/kit/extra',
    '@fixture/kit/gone',
    '@fixture/kit/shared',
    '@fixture/kit/widget',
  ]);
  assert.deepEqual(kit.chunks, ['lib/chunk-AbCd1234.js']);
  assert.deepEqual(kit.modules['@fixture/kit/gone'], { runtime: null, types: null });
  assert.equal(kit.modules['@fixture/kit/extra'].types, null, 'the types target of extra does not ship');
});

test('runtime names follow export * through the JS; type names come from the .d.ts or a declare module block', () => {
  const kit = readPublished(KIT_TGZ);
  assert.deepEqual(kit.modules['@fixture/kit'], {
    runtime: {
      file: 'lib/index.js',
      names: ['DEFAULTS', 'VERSION', 'Widget', 'deep', 'helper', 'makeWidget'],
    },
    types: {
      file: 'lib/index.d.ts',
      names: ['DEFAULTS', 'Shared', 'VERSION', 'Widget', 'WidgetOptions', 'deep', 'helper', 'makeWidget'],
    },
  });
  assert.deepEqual(kit.modules['@fixture/kit/deep'].runtime?.names, ['deep', 'default']);
  assert.deepEqual(kit.modules['@fixture/kit/ambient'], {
    runtime: { file: 'lib/ambient.js', names: ['ping'] },
    types: { file: AMBIENT_FILE, names: ['Pong', 'ping'], ambient: true },
  });
  assert.deepEqual(Object.fromEntries(publishedKinds(kit.modules['@fixture/kit/widget'])), {
    Widget: 'value',
    WidgetOptions: 'type',
    makeWidget: 'value',
  });
});

test('shapes print a class, a function and an interface as the .d.ts declares them', () => {
  const { shapes } = new PublishedRelease([openPublished(KIT_TGZ)]).shapes();
  assert.equal(
    shapes.get('@fixture/kit/lib/widget.d.ts#Widget'),
    [
      'class Widget extends EventTarget',
      '  #private',
      '  constructor(options: WidgetOptions)',
      '  readonly label: string',
      '  get size(): number',
      '  static create(options?: Partial<WidgetOptions>): Widget',
      "  render(target: HTMLElement, mode?: 'replace' | 'append'): void",
    ].join('\n')
  );
  assert.equal(
    shapes.get('@fixture/kit/lib/widget.d.ts#makeWidget'),
    'function makeWidget(options: WidgetOptions): Widget'
  );
  assert.equal(
    shapes.get('@fixture/kit/lib/widget.d.ts#WidgetOptions'),
    'interface WidgetOptions { label: string; size?: number; }'
  );
  assert.equal(shapes.get(`@fixture/kit/${AMBIENT_FILE}#ping`), 'function ping(): void');
  assert.equal(shapes.get('@fixture/kit/lib/shared.d.ts#Shared'), 'type Shared = string');
});

test("a v1 addon's modules are its addon/ and addon-test-support/ files, index dropped", () => {
  const addon = readPublished(ADDON_DIR);
  assert.equal(addon.modulesFrom, 'addon');
  assert.equal(addon.types, 'not published', 'the addon ships no .d.ts');
  assert.deepEqual(Object.keys(addon.modules), [
    '@fixture/addon',
    '@fixture/addon/-private',
    '@fixture/addon/test-support',
    '@fixture/addon/utils/strings',
  ]);
  assert.deepEqual(addon.chunks, ['addon/index-1a2b3c4d.js']);
  assert.deepEqual(addon.modules['@fixture/addon/-private'], {
    runtime: { file: 'addon/-private/index.ts', names: ['Thing', 'configure'] },
    types: null,
  });
  assert.equal(readPublished(KIT_TGZ).types, undefined, 'a package that ships a .d.ts publishes types');
});

test('only code modules count: no package.json, Markdown, JSON, blueprints or unstable-preview-types', () => {
  const files = new Map(
    Object.entries({
      'package.json': JSON.stringify({
        name: '@fixture/tools',
        version: '2.0.0',
        exports: {
          '.': { types: './dist/index.d.ts', default: './dist/index.js' },
          './package.json': './package.json',
          './test-support': { types: './dist/test-support.d.ts', default: './dist/test-support.js' },
          './unstable-preview-types': { types: './unstable-preview-types/index.d.ts' },
          './types': { types: './dist/types.d.ts' },
          './styles/*': './dist/styles/*.css',
          './blueprints/*': './blueprints/*.js',
          './migrate/*': './src/migrate/*',
        },
      }),
      'dist/index.js': 'export const run = () => {};\n',
      'dist/index.d.ts': 'export declare const run: () => void;\n',
      'dist/test-support.js': 'export function setupTest() {}\n',
      'dist/test-support.d.ts': 'export declare function setupTest(): void;\n',
      'dist/types.d.ts': 'export type Mode = "a" | "b";\n',
      'dist/styles/theme.css': ':root {}\n',
      'unstable-preview-types/index.d.ts': "declare module '@fixture/tools' {\n  export const run: () => void;\n}\n",
      'blueprints/model/index.js': 'module.exports = {};\n',
      'src/migrate/README.md': '# migrate\n',
      'src/migrate/config.json': '{}\n',
      'src/migrate/legacy.cjs': 'module.exports = {};\n',
      'src/migrate/task.mjs': 'export function migrate() {}\n',
      'src/migrate/types.ts': 'export interface Options {}\nexport const DEFAULTS: Options = {};\n',
    }).map(([file, text]) => [file, Buffer.from(text)])
  );
  const pkg = new PublishedPackage(files);
  const { modules, missing } = new PublishedRelease([pkg]).describe(pkg);
  assert.deepEqual(Object.keys(modules), [
    '@fixture/tools',
    '@fixture/tools/migrate/legacy.cjs',
    '@fixture/tools/migrate/task.mjs',
    '@fixture/tools/migrate/types.ts',
    '@fixture/tools/test-support',
    '@fixture/tools/types',
  ]);
  assert.deepEqual(modules['@fixture/tools/types'], {
    runtime: null,
    types: { file: 'dist/types.d.ts', names: ['Mode'] },
  });
  assert.deepEqual(modules['@fixture/tools/migrate/types.ts'], {
    runtime: { file: 'src/migrate/types.ts', names: ['DEFAULTS'] },
    types: { file: 'src/migrate/types.ts', names: ['DEFAULTS', 'Options'] },
  });
  assert.deepEqual(missing, {}, 'every target ships, whether or not its subpath counts as a module');
});

test('export * from another package of the release resolves there; read alone it stays unresolved', () => {
  const alone = readPublished(ADDON_DIR);
  assert.deepEqual(alone.modules['@fixture/addon'], {
    runtime: { file: 'addon/index.js', names: ['camelize', 'dasherize', 'default'] },
    types: null,
    unresolved: ['@fixture/kit/widget'],
  });
  const release = new PublishedRelease([openPublished(KIT_TGZ), openPublished(ADDON_DIR)]);
  const together = release.describe(release.packages.get('@fixture/addon') as any);
  assert.deepEqual(together.modules['@fixture/addon'], {
    runtime: { file: 'addon/index.js', names: ['Widget', 'camelize', 'dasherize', 'default', 'makeWidget'] },
    types: null,
  });
});

test('names and declarations reached through an export * cycle are complete from every module of it', () => {
  const files = new Map(
    Object.entries({
      'package.json': JSON.stringify({
        name: '@fixture/cycle',
        version: '1.0.0',
        exports: { './*': { types: './*.d.ts', default: './*.js' } },
      }),
      'a.js': "export * from './b.js';\nexport * from './c.js';\nexport const a = 1;\n",
      'a.d.ts': "export * from './b.js';\nexport * from './c.js';\nexport declare const a: 1;\n",
      'b.js': "export * from './a.js';\nexport const b = 2;\n",
      'b.d.ts': "export * from './a.js';\nexport declare const b: 2;\n",
      'c.js': 'export const c = 3;\n',
      'c.d.ts': 'export declare const c: 3;\n',
    }).map(([file, text]) => [file, Buffer.from(text)])
  );
  const pkg = new PublishedPackage(files);
  const release = new PublishedRelease([pkg]);
  // `a` is read first, which reaches `b` while `a` is still being read
  const { modules } = release.describe(pkg);
  for (const module of ['@fixture/cycle/a', '@fixture/cycle/b']) {
    assert.deepEqual(modules[module].runtime?.names, ['a', 'b', 'c'], module);
    assert.deepEqual(modules[module].types?.names, ['a', 'b', 'c'], module);
  }
  const { shapes, declarations } = release.shapes();
  for (const module of ['@fixture/cycle/a', '@fixture/cycle/b', '@fixture/cycle/c']) {
    assert.equal(declarations.get(`${module}\0c`)?.file, 'c.d.ts', module);
  }
  assert.equal(shapes.get('@fixture/cycle/c.d.ts#c'), 'const c: 3');
});

test('a declare module block serves the module whose name differs from it by a trailing /index', () => {
  const files = new Map(
    Object.entries({
      'package.json': JSON.stringify({
        name: '@fixture/preview',
        version: '1.0.0',
        exports: { '.': { default: './dist/index.js' }, './*': { default: './dist/*.js' } },
      }),
      'dist/index.js': 'export const run = 1;\n',
      'dist/-private/index.js': 'export class Thing {}\n',
      'dist/utils.js': 'export const util = 1;\n',
      'unstable-preview-types/index.d.ts': "declare module '@fixture/preview' {\n  export const run: 1;\n}\n",
      // the pattern key keeps /index in the module name; the block uses the short form
      'unstable-preview-types/-private/index.d.ts':
        "declare module '@fixture/preview/-private' {\n  export class Thing {}\n  export type Hidden = string;\n}\n",
      // the reverse: the module name is short and the block keeps /index
      'unstable-preview-types/utils.d.ts':
        "declare module '@fixture/preview/utils/index' {\n  export const util: 1;\n}\n",
    }).map(([file, text]) => [file, Buffer.from(text)])
  );
  const pkg = new PublishedPackage(files);
  const release = new PublishedRelease([pkg]);
  const { modules } = release.describe(pkg);
  assert.deepEqual(Object.keys(modules), [
    '@fixture/preview',
    '@fixture/preview/-private/index',
    '@fixture/preview/utils',
  ]);
  assert.deepEqual(modules['@fixture/preview/-private/index'].types, {
    file: 'unstable-preview-types/-private/index.d.ts',
    names: ['Hidden', 'Thing'],
    ambient: true,
  });
  assert.deepEqual(modules['@fixture/preview/utils'].types, {
    file: 'unstable-preview-types/utils.d.ts',
    names: ['util'],
    ambient: true,
  });
  const { declarations } = release.shapes();
  assert.equal(
    declarations.get('@fixture/preview/-private/index\0Thing')?.file,
    'unstable-preview-types/-private/index.d.ts'
  );
});

test('fetchTarball packs once into the cache and remembers a version the registry lacks as unpublished', async (t) => {
  const cacheDir = tempDir(t);
  const { pack, calls } = fixturePack();

  const first = await fetchTarball(KIT.name, KIT.version, { cacheDir, pack });
  assert.deepEqual(first, {
    name: KIT.name,
    version: KIT.version,
    status: 'fetched',
    path: path.join(cacheDir, '@fixture+kit', '1.2.3.tgz'),
  });
  assert.equal(first.path, tarballPath(cacheDir, KIT.name, KIT.version));
  assert.ok(readFileSync(KIT_TGZ).equals(readFileSync(first.path as string)));
  assert.equal(existsSync(path.join(cacheDir, '@fixture+kit', 'fixture-kit-1.2.3.tgz')), false);

  const second = await fetchTarball(KIT.name, KIT.version, { cacheDir, pack });
  assert.equal(second.status, 'cached');
  assert.deepEqual(calls, ['@fixture/kit@1.2.3'], 'a cached tarball is never packed again');

  const missing = await fetchTarball(GONE.name, GONE.version, { cacheDir, pack });
  assert.deepEqual(missing, { name: GONE.name, version: GONE.version, status: 'unpublished', path: null });
  assert.equal(existsSync(tarballPath(cacheDir, GONE.name, GONE.version)), false);
  const marker = unpublishedMarkerPath(cacheDir, GONE.name, GONE.version);
  assert.equal(marker, path.join(cacheDir, '@fixture+gone', '0.1.0.unpublished'));
  assert.ok(existsSync(marker));

  const again = await fetchTarball(GONE.name, GONE.version, { cacheDir, pack });
  assert.deepEqual(again, missing);
  assert.deepEqual(calls, ['@fixture/kit@1.2.3', '@fixture/gone@0.1.0'], 'the registry is asked once per version');
});

test('the audit compares the published packages with a contract-shaped surface', async (t) => {
  const { audit, shapes, tarballs } = await auditRelease('1.2.3', {
    packages: [GONE, KIT, NEW],
    surface: fixtureSurface() as any,
    cacheDir: tempDir(t),
    pack: fixturePack().pack,
  });
  assert.deepEqual(
    tarballs.map((tarball) => tarball.status),
    ['unpublished', 'fetched', 'unpublished']
  );
  assert.equal(audit.tag, 'v1.2.3');
  assert.equal(
    audit.surface,
    'tmp/public-exports-mapping/surfaces/1.2.3.json',
    'where a scanned 1.2.3 surface would be'
  );
  assert.deepEqual(audit.surfacePackagesNotInRelease, ['@fixture/elsewhere']);
  assert.deepEqual(audit.packagesNotInSurface, ['@fixture/new']);
  assert.deepEqual(audit.packages['@fixture/new'], { dir: 'packages/new', version: '3.0.0', published: false });
  assert.deepEqual(audit.packages['@fixture/gone'], {
    dir: 'packages/gone',
    version: '0.1.0',
    published: false,
    differences: {
      modulesNotShipped: ['@fixture/gone'],
      modulesNotInSurface: [],
      tokensNotShipped: {},
      tokensNotInSurface: {},
      kinds: {},
    },
  });
  const kit = audit.packages['@fixture/kit'] as any;
  assert.equal(kit.dir, 'packages/kit');
  assert.deepEqual(kit.differences, {
    modulesNotShipped: ['@fixture/kit/gone', '@fixture/kit/internal'],
    modulesNotInSurface: ['@fixture/kit/ambient', '@fixture/kit/deep', '@fixture/kit/extra', '@fixture/kit/shared'],
    tokensNotShipped: { '@fixture/kit': ['removed'] },
    tokensNotInSurface: { '@fixture/kit': ['DEFAULTS', 'deep', 'helper'] },
    kinds: {
      '@fixture/kit': {
        Shared: { published: 'type', surface: 'value' },
        VERSION: { published: 'value', surface: 'type' },
      },
    },
  });

  const widget = shapes.shapes['@fixture/kit/lib/widget.d.ts#Widget'];
  assert.match(widget, /^class Widget extends EventTarget\n/);
  assert.equal(shapes.shapes['packages/kit/src/widget.ts#Widget'], widget, 'the source id shares the shape');
  assert.equal(
    shapes.shapes['packages/kit/src/widget.ts#WidgetOptions'],
    'interface WidgetOptions { label: string; size?: number; }'
  );
  assert.equal(
    shapes.shapes['packages/kit/src/widget.ts#createWidget'],
    undefined,
    'a source id whose name differs from the published declaration gets no shape'
  );
});

test('a published package the surface does not cover is listed, not compared', async (t) => {
  const surface = fixtureSurface();
  delete (surface.packages as any)['@fixture/kit'];
  for (const module of Object.keys(surface.modules)) {
    if (module.startsWith('@fixture/kit')) delete (surface.modules as any)[module];
  }
  const { audit } = await auditRelease('1.2.3', {
    packages: [KIT, GONE],
    surface: surface as any,
    cacheDir: tempDir(t),
    pack: fixturePack().pack,
  });
  assert.deepEqual(audit.packagesNotInSurface, ['@fixture/kit']);
  assert.equal('differences' in audit.packages['@fixture/kit'], false);
  assert.deepEqual((audit.packages['@fixture/gone'] as any).differences.modulesNotShipped, ['@fixture/gone']);
});

test('a package that publishes no types is compared on its values only', () => {
  const addon = { dir: 'packages/addon', ...readPublished(ADDON_DIR) };
  const exports = (kinds: Record<string, 'value' | 'type'>) =>
    Object.fromEntries(Object.entries(kinds).map(([name, kind]) => [name, { kind, decl: `src#${name}` }]));
  const surface = {
    packages: { '@fixture/addon': { dir: 'packages/addon', modules: [] } },
    modules: {
      '@fixture/addon/-private': {
        package: '@fixture/addon',
        exports: exports({ Thing: 'value', configure: 'value', Options: 'type', Mode: 'type', removed: 'value' }),
      },
      '@fixture/addon/utils/strings': {
        package: '@fixture/addon',
        exports: exports({ dasherize: 'value', camelize: 'type' }),
      },
      '@fixture/addon/types': { package: '@fixture/addon', exports: exports({ Registry: 'type' }) },
      '@fixture/addon/gone': { package: '@fixture/addon', exports: exports({ gone: 'value' }) },
      '@fixture/addon/register': { package: '@fixture/addon', exports: {} },
    },
  };
  const { differences, notInSurface } = compareWithSurface({ '@fixture/addon': addon } as any, surface as any);
  assert.deepEqual(notInSurface, []);
  assert.deepEqual(differences['@fixture/addon'], {
    // `types` exports only types and is not expected; `register` exports nothing and still is
    modulesNotShipped: ['@fixture/addon/gone', '@fixture/addon/register'],
    modulesNotInSurface: ['@fixture/addon', '@fixture/addon/test-support'],
    // Options and Mode are types, which this package does not publish
    tokensNotShipped: { '@fixture/addon/-private': ['removed'] },
    tokensNotInSurface: {},
    // the JS exports camelize, so it is a value whatever the surface says
    kinds: { '@fixture/addon/utils/strings': { camelize: { published: 'value', surface: 'type' } } },
  });
});

test('a module that only a type package gives is not expected from the published package', () => {
  const addon = { dir: 'packages/addon', ...readPublished(ADDON_DIR) };
  const surface = {
    packages: { '@fixture/addon': { dir: 'packages/addon', modules: [] } },
    modules: {
      '@fixture/addon/registry': {
        package: '@fixture/addon',
        entry: 'external:@types/fixture__addon/registry',
        forward: null,
        exports: { default: { kind: 'type', decl: 'external:@types/fixture__addon/registry#default' } },
      },
    },
  };
  const { differences } = compareWithSurface({ '@fixture/addon': addon } as any, surface as any);
  assert.deepEqual(differences['@fixture/addon'].modulesNotShipped, []);
});

test('compareWithSurface reports nothing for a surface that matches', async (t) => {
  const { audit } = await auditRelease('1.2.3', { packages: [KIT], cacheDir: tempDir(t), pack: fixturePack().pack });
  const published: Record<string, ModuleRecord> = (audit.packages['@fixture/kit'] as any).modules;
  const modules: Record<string, any> = {};
  for (const [module, record] of Object.entries(published)) {
    if (!record.runtime && !record.types) continue;
    const exports = Object.fromEntries(
      [...publishedKinds(record)].map(([name, kind]) => [name, { kind, decl: `src#${name}` }])
    );
    modules[module] = { package: '@fixture/kit', exports };
  }
  const { differences, surfaceOnly } = compareWithSurface(audit.packages, { modules } as any);
  assert.deepEqual(surfaceOnly, []);
  assert.deepEqual(differences['@fixture/kit'], {
    modulesNotShipped: [],
    modulesNotInSurface: [],
    tokensNotShipped: {},
    tokensNotInSurface: {},
    kinds: {},
  });
});

test('without a surface the audit records surface: null and no differences', async (t) => {
  const { audit } = await auditRelease('1.2.3', {
    packages: [KIT, GONE],
    cacheDir: tempDir(t),
    pack: fixturePack().pack,
  });
  assert.equal(audit.surface, null);
  assert.equal('surfacePackagesNotInRelease' in audit, false);
  for (const record of Object.values(audit.packages)) assert.equal('differences' in record, false);
  assert.deepEqual(audit.packages['@fixture/gone'], { dir: 'packages/gone', version: '0.1.0', published: false });
});

test('audits and shapes are canonical: the same bytes whatever the package order, and rewriting changes nothing', async (t) => {
  const cacheDir = tempDir(t);
  const { pack } = fixturePack();
  const surface = fixtureSurface() as any;
  const one = await auditRelease('1.2.3', { packages: [KIT, GONE], surface, cacheDir, pack });
  const two = await auditRelease('1.2.3', { packages: [GONE, KIT], surface, cacheDir, pack });
  assert.equal(canonical(one.audit), canonical(two.audit));
  assert.equal(canonical(one.shapes), canonical(two.shapes));
  assert.doesNotMatch(canonical(one.audit), new RegExp(cacheDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));

  const file = path.join(tempDir(t), 'audit.json');
  assert.equal(writeArtifact(file, one.audit).written, true);
  const again = writeArtifact(file, two.audit, { check: true });
  assert.equal(again.changed, false);
  assert.equal(readFileSync(file, 'utf8'), canonical(one.audit));
});

test('run writes the scratch audits/ and shapes/, in check mode too', async (t) => {
  t.mock.method(console, 'log', () => {});
  const dataRoot = tempDir(t);
  const cacheDir = tempDir(t);
  const lines: string[] = [];
  const options = {
    dataRoot,
    scratchRoot: dataRoot,
    cacheDir,
    pack: fixturePack().pack,
    packages: () => [KIT, GONE],
    releases: () => ({ releases: ['1.2.3'] }),
    log: (line: string) => lines.push(line),
  };
  mkdirSync(path.join(dataRoot, 'surfaces'), { recursive: true });
  writeFileSync(path.join(dataRoot, 'surfaces', '1.2.3.json'), canonical(fixtureSurface()));

  assert.equal(await run(['1.2.3'], options), 0);
  const auditFile = path.join(dataRoot, 'audits', '1.2.3.json');
  const shapesFile = path.join(dataRoot, 'shapes', '1.2.3.json');
  const audit = JSON.parse(readFileSync(auditFile, 'utf8'));
  assert.equal(audit.kind, 'audit');
  assert.deepEqual(audit.packages['@fixture/kit'].differences.tokensNotShipped, { '@fixture/kit': ['removed'] });
  assert.equal(JSON.parse(readFileSync(shapesFile, 'utf8')).kind, 'shapes');
  assert.match(lines[0], /^audit 1\.2\.3: 2 packages \(1 unpublished, 1 fetched\), 7 modules, .*surface compared$/);

  assert.equal(await run(['--all', '--check'], options), 0);
  writeFileSync(auditFile, readFileSync(auditFile, 'utf8').replace('"removed"', '"renamed"'));
  assert.equal(await run(['audit', '1.2.3', '--check'], options), 0, 'scratch is never drift');
  assert.match(readFileSync(auditFile, 'utf8'), /"removed"/, 'and is written in check mode too');
});

test('a token a type package declares is compared with that package, not with the package of its module', async (t) => {
  t.mock.method(console, 'log', () => {});
  const dataRoot = tempDir(t);
  const surface = fixtureSurface();
  const kit = surface.modules['@fixture/kit'].exports as Record<string, { kind: string; decl: string }>;
  kit.Alias = { kind: 'type', decl: 'external:@types/fixture__kit#Alias' };
  kit.Dropped = { kind: 'type', decl: 'external:@types/fixture__kit#Dropped' };
  mkdirSync(path.join(dataRoot, 'surfaces'), { recursive: true });
  writeFileSync(path.join(dataRoot, 'surfaces', '1.2.3.json'), canonical(surface));
  writeFileSync(
    path.join(dataRoot, 'releases.json'),
    canonical({
      schema: 1,
      baseline: '1.0.0',
      releases: ['1.0.0', '1.2.3'],
      typePackages: { '1.2.3': ['@types/fixture@2.0.0', '@types/fixture__kit@1.0.0'] },
    })
  );
  const kitPack = fixturePack().pack;
  const types = typePack();
  const pack: Pack = (request) => (request.name.startsWith('@types/') ? types.pack(request) : kitPack(request));
  assert.equal(
    await run(['1.2.3'], { dataRoot, scratchRoot: dataRoot, cacheDir: tempDir(t), pack, packages: () => [KIT] }),
    0
  );
  const audit = JSON.parse(readFileSync(path.join(dataRoot, 'audits', '1.2.3.json'), 'utf8'));
  // @fixture/kit publishes types, and neither Alias nor Dropped is one of them
  assert.deepEqual(audit.packages['@fixture/kit'].differences.tokensNotShipped, { '@fixture/kit': ['removed'] });
  assert.deepEqual(audit.typePackages['@types/fixture__kit'], {
    version: '1.0.0',
    modules: {
      '@fixture/kit': {
        file: 'index.d.ts',
        names: ['Alias', 'Kept', 'Merged', 'default'],
        values: ['Helpers', 'helper', 'mixin', 'normalize'],
        unresolved: ['Outside'],
      },
      '@fixture/kit/rest': { file: 'rest.d.ts', names: ['Registry'], values: [], unresolved: [] },
    },
    differences: { tokensNotShipped: { '@fixture/kit': ['Dropped'] } },
  });
  assert.deepEqual(audit.typePackages['@types/fixture'].differences, { tokensNotShipped: {} });
  assert.equal('typePackageTokensNotListed' in audit, false, 'releases.json lists every type package of a token');
  assert.deepEqual(types.calls, ['@types/fixture@2.0.0', '@types/fixture__kit@1.0.0']);
  const { shapes } = JSON.parse(readFileSync(path.join(dataRoot, 'shapes', '1.2.3.json'), 'utf8'));
  assert.equal(
    shapes['external:@types/fixture__kit#Alias'],
    '@types/fixture__kit@1.0.0 index.d.ts: export import Alias = NS.Alias;\n@types/fixture@2.0.0 index.d.ts, NS.Alias: type Alias<T> = T[]'
  );
  assert.equal(shapes['external:@types/fixture__kit#Dropped'], undefined);
});

test('a token of a type package that releases.json does not list is a difference', async (t) => {
  t.mock.method(console, 'log', () => {});
  const dataRoot = tempDir(t);
  const surface = fixtureSurface();
  const kit = surface.modules['@fixture/kit'].exports as Record<string, { kind: string; decl: string }>;
  kit.Alias = { kind: 'type', decl: 'external:@types/fixture__kit#Alias' };
  kit.Registry = { kind: 'type', decl: 'external:@types/fixture/registry#default' };
  mkdirSync(path.join(dataRoot, 'surfaces'), { recursive: true });
  writeFileSync(path.join(dataRoot, 'surfaces', '1.2.3.json'), canonical(surface));
  writeFileSync(
    path.join(dataRoot, 'releases.json'),
    canonical({
      schema: 1,
      baseline: '1.0.0',
      releases: ['1.0.0', '1.2.3'],
      typePackages: { '1.2.3': ['@types/fixture__kit@1.0.0'] },
    })
  );
  const kitPack = fixturePack().pack;
  const types = typePack();
  const pack: Pack = (request) => (request.name.startsWith('@types/') ? types.pack(request) : kitPack(request));
  assert.equal(
    await run(['1.2.3'], { dataRoot, scratchRoot: dataRoot, cacheDir: tempDir(t), pack, packages: () => [KIT] }),
    0
  );
  const audit = JSON.parse(readFileSync(path.join(dataRoot, 'audits', '1.2.3.json'), 'utf8'));
  // no check compares Registry: its package is not listed, and its module's package did not declare it
  assert.deepEqual(audit.typePackageTokensNotListed, { '@fixture/kit': ['Registry'] });
  assert.deepEqual(audit.packages['@fixture/kit'].differences.tokensNotShipped, { '@fixture/kit': ['removed'] });
});

test('a usage error of audit throws, and the loader prints it and exits 1', async (t) => {
  const usage = 'usage: audit <version>... [--check] | audit --all [--check]';
  await assert.rejects(run([]), (error: Error) => error.message === usage);
  await assert.rejects(run(['--all', '1.2.3']), (error: Error) => error.message === usage);
  await assert.rejects(run(['--bogus']), (error: Error) => /^audit: Unknown option '--bogus'/.test(error.message));

  const printed = t.mock.method(console, 'error', () => {});
  const dataRoot = tempDir(t);
  assert.equal(await main(['audit'], { context: { dataRoot, scratchRoot: dataRoot, cwd: dataRoot } }), 1);
  assert.deepEqual(
    printed.mock.calls.map((call) => call.arguments.join(' ')),
    [usage]
  );
  assert.deepEqual(readdirSync(dataRoot), [], 'a usage error writes nothing');
});

test('isChunk tells content-hashed build chunks from entries', () => {
  for (const file of ['dist/index-cc461d33.js', 'dist/many-array-BwVo-2vv.js', 'dist/-private-BFNUVPb_.d.ts']) {
    assert.equal(isChunk(file), true, file);
  }
  for (const file of ['dist/reactive-document.js', 'dist/no-legacy-request-patterns.js', 'dist/-private.js']) {
    assert.equal(isChunk(file), false, file);
  }
});

test('packagesAt lists the non-private packages of the working tree with their own versions', () => {
  const packages = packagesAt('head');
  const core = packages.find((pkg) => pkg.name === '@warp-drive/core');
  assert.equal(core?.dir, 'warp-drive-packages/core');
  const manifest = JSON.parse(readFileSync(path.join(REPO_ROOT, 'warp-drive-packages/core/package.json'), 'utf8'));
  assert.equal(core?.version, manifest.version);
  assert.equal(
    packages.some((pkg) => pkg.name === '@ember-data/unpublished-test-infra'),
    false,
    'private packages are skipped'
  );
  assert.deepEqual(
    packages.map((pkg) => pkg.name),
    packages.map((pkg) => pkg.name).sort()
  );
});

test('packagesAt reads a release tag, where a package may carry its own version', (t) => {
  try {
    execFileSync('git', ['rev-parse', '--verify', '--quiet', 'v5.4.1^{commit}'], { cwd: REPO_ROOT, stdio: 'ignore' });
  } catch {
    t.skip('tag v5.4.1 is not in this clone');
    return;
  }
  const packages = packagesAt('5.4.1');
  assert.deepEqual(
    packages.find((pkg) => pkg.name === '@warp-drive/core'),
    { name: '@warp-drive/core', dir: 'warp-drive-packages/core', version: '5.4.1-alpha.142' }
  );
  assert.equal(packages.find((pkg) => pkg.name === '@ember-data/store')?.version, '5.4.1');
  assert.equal(
    packages.some((pkg) => pkg.name === '@ember-data/codemods'),
    false,
    'the codemods package was private at 5.4.1'
  );
});
