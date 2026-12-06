import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';

import type {
  Decision,
  Diff,
  Preferences,
  Surface,
  Token,
} from '../../packages/eslint-plugin-warp-drive/src/legacy-import-mapping/map-core.js';
import { REPO_ROOT } from '../public-exports-mapping/artifacts.mts';
import {
  applyDiff,
  buildMap,
  createDataset,
  followDeclaration,
  isOldContract,
  isPublicModule,
  isShimForward,
  pathSegments,
  rankCandidates,
  resolveVersion,
  separatingRule,
  SOURCE_TIE_RULE,
} from '../public-exports-mapping/map.mts';

/** The plugin's test data, laid out as the data directory is; the reader's tests read it too. */
const FIXTURE = path.join(
  REPO_ROOT,
  'packages',
  'eslint-plugin-warp-drive',
  'tests',
  'fixtures',
  'legacy-import-mapping'
);
const PREFERENCES: Preferences = { schema: 1, audience: 'ember', tieBreak: ['@warp-drive/ember'], report: {} };

const read = (file: string) => JSON.parse(readFileSync(path.join(FIXTURE, file), 'utf8'));
const jsonIn = (dir: string) => readdirSync(path.join(FIXTURE, dir)).map((name) => read(`${dir}/${name}`));

/** The fixture data as `buildMap` takes it: the baseline surface only, the rest from the diffs. */
function fixtureData() {
  return {
    releases: read('releases.json'),
    surfaces: [read('surface.4.12.8.json')],
    diffs: jsonIn('diffs'),
    decisions: jsonIn('decisions'),
    preferences: read('preferences.json'),
    headVersion: '5.10.0',
  };
}

const fixtureMap = (from: string, to: string) => buildMap({ ...fixtureData(), from, to });

/**
 * A candidate token. `forward` is its module's `forward`: a bare specifier makes the module a shim.
 */
function token(
  module: string,
  name: string,
  {
    kind = 'value',
    deprecated = false,
    pkg,
    forward = null,
  }: { kind?: 'value' | 'type'; deprecated?: boolean; pkg?: string; forward?: string | null } = {}
) {
  const scoped = module.startsWith('@');
  const segments = module.split('/');
  const pkgName = pkg ?? (scoped ? segments.slice(0, 2).join('/') : segments[0]);
  const shim = isShimForward(forward);
  return { module, export: name, kind, decl: `src/${name}.ts#${name}`, deprecated, package: pkgName, shim };
}

describe('module classification', () => {
  test('a module with any segment starting with - is private', () => {
    assert.equal(isPublicModule('@warp-drive/core/store'), true);
    assert.equal(isPublicModule('@warp-drive/core/store/-private'), false);
    assert.equal(isPublicModule('@warp-drive/core/signals/-leaked'), false);
    assert.equal(isPublicModule('ember-data/-private'), false);
  });

  test('ember-data and @ember-data/* are the old contract, @warp-drive/legacy is modern', () => {
    assert.equal(isOldContract('ember-data'), true);
    assert.equal(isOldContract('@ember-data/store'), true);
    assert.equal(isOldContract('@warp-drive/legacy'), false);
    assert.equal(isOldContract('@warp-drive/core'), false);
  });

  test('a module is a shim when its forward is a bare specifier, and a home otherwise', () => {
    assert.equal(isShimForward(null), false);
    assert.equal(isShimForward('./request/info.ts'), false);
    assert.equal(isShimForward('../shared/index.ts'), false);
    assert.equal(isShimForward('@warp-drive/core/types/request'), true);
    assert.equal(isShimForward('ember-inflector'), true);
  });

  test('path segments are counted below the package, so a scope is not one', () => {
    assert.equal(pathSegments('@warp-drive/core'), 0);
    assert.equal(pathSegments('@warp-drive/core/store/-private'), 2);
    assert.equal(pathSegments('ember-data'), 0);
    assert.equal(pathSegments('ember-data/store'), 1);
  });
});

describe('ranking', () => {
  const source = { module: '@ember-data/store', export: 'Thing' };

  /**
   * Asserts that `rule` is the first rule separating `better` from `worse`, in both argument
   * orders, and that ranking puts `better` first.
   */
  function separates(rule: number, better: Token, worse: Token, preferences = PREFERENCES) {
    assert.deepEqual(separatingRule(better, worse, source, preferences)?.rule, rule);
    assert.deepEqual(separatingRule(better, worse, source, preferences)?.order, -1);
    assert.deepEqual(separatingRule(worse, better, source, preferences)?.order, 1);
    assert.deepEqual(rankCandidates([worse, better], source, preferences), [better, worse]);
  }

  test('0: a home before a shim, even with more path segments or in a private module', () => {
    const shimOf = (module: string, target: string) => token(module, 'Thing', { forward: target });
    separates(
      0,
      token('@warp-drive/core/types/request', 'Thing'),
      shimOf('@warp-drive/core-types/request', '@warp-drive/core/types/request')
    );
    separates(
      0,
      token('@warp-drive/core/types/request', 'Thing', { forward: './request/info.ts' }),
      shimOf('@warp-drive/core-types/request', '@warp-drive/core/types/request')
    );
    separates(
      0,
      token('@warp-drive/core/store/-private', 'Thing'),
      shimOf('@warp-drive/core/store', '@warp-drive/core/store/-private')
    );
  });

  test('1: a public module before a private one, even an old-contract one', () => {
    separates(1, token('@ember-data/store', 'Thing'), token('@warp-drive/core/store/-private', 'Thing'));
  });

  test('2: a modern package before an old-contract one, even with more segments', () => {
    separates(2, token('@warp-drive/core/store', 'Thing'), token('@ember-data/store', 'Thing'));
    separates(2, token('@warp-drive/legacy/model', 'Thing'), token('ember-data', 'Thing'));
  });

  test('3: fewer path segments, even when deprecated', () => {
    separates(3, token('@warp-drive/core', 'Thing', { deprecated: true }), token('@warp-drive/core/store', 'Thing'));
  });

  test('4: not deprecated, even a type against a value', () => {
    separates(
      4,
      token('@warp-drive/core/store', 'Other', { kind: 'type' }),
      token('@warp-drive/core/store', 'Thing', { deprecated: true })
    );
  });

  test('5: a value before a type, even under another name', () => {
    separates(5, token('@warp-drive/core', 'Other'), token('@warp-drive/core', 'Thing', { kind: 'type' }));
  });

  test('6: the source export name, even outside preferences.tieBreak', () => {
    separates(6, token('@warp-drive/react', 'Thing'), token('@warp-drive/ember', 'Other'));
  });

  test('7: a module of a package in preferences.tieBreak, in its order, before the alphabet', () => {
    separates(7, token('@warp-drive/ember', 'Thing'), token('@warp-drive/core', 'Thing'));
    separates(7, token('@warp-drive/ember/reactive', 'Thing'), token('@warp-drive/core/reactive', 'Thing'));
    const preferences = { ...PREFERENCES, tieBreak: ['@warp-drive/react', '@warp-drive/ember'] };
    separates(7, token('@warp-drive/react', 'Thing'), token('@warp-drive/ember', 'Thing'), preferences);
    // a package whose name only starts with an entry is another package
    separates(8, token('@warp-drive/core', 'Thing'), token('@warp-drive/ember-extra', 'Thing'));
  });

  test('8: module name, then export name, alphabetical', () => {
    separates(8, token('@warp-drive/core', 'Other'), token('@warp-drive/legacy', 'Other'));
    separates(8, token('@warp-drive/core', 'Alpha'), token('@warp-drive/core', 'Beta'));
  });

  test('the source token keeps a tie that only rules 6 to 8 would break', () => {
    const react = { module: '@warp-drive/react', export: 'getRequestState' };
    const own = token('@warp-drive/react', 'getRequestState');
    const ember = token('@warp-drive/ember', 'getRequestState');
    assert.equal(SOURCE_TIE_RULE, 5);
    assert.equal(separatingRule(ember, own, react, PREFERENCES)?.rule, 7);
    assert.deepEqual(rankCandidates([ember, own], react, PREFERENCES), [own, ember]);
    // a rule up to 5 still ranks a better home before the source token
    const deprecated = token('@warp-drive/react', 'getRequestState', { deprecated: true });
    assert.deepEqual(rankCandidates([deprecated, ember], react, PREFERENCES), [ember, deprecated]);
    const shim = token('@warp-drive/react', 'getRequestState', { forward: '@warp-drive/ember' });
    assert.deepEqual(rankCandidates([shim, ember], react, PREFERENCES), [ember, shim]);
  });

  test('the same token is not separated', () => {
    assert.equal(
      separatingRule(token('@warp-drive/core', 'Thing'), token('@warp-drive/core', 'Thing'), source, PREFERENCES),
      null
    );
  });
});

describe('diffs and versions', () => {
  const surface: Surface = {
    schema: 1,
    kind: 'surface',
    version: '1.0.0',
    tag: 'v1.0.0',
    packages: { a: { dir: 'packages/a', modules: ['a'] } },
    modules: {
      a: {
        package: 'a',
        entry: 'packages/a/src/index.ts',
        forward: 'b',
        exports: { x: { kind: 'value', decl: 'a.ts#x', deprecated: true } },
      },
    },
  };
  const diff = (changes: Partial<Diff>): Diff => ({
    schema: 1,
    kind: 'diff',
    from: '1.0.0',
    to: '2.0.0',
    modules: { added: {}, removed: [], changed: {} },
    exports: {},
    declarations: {},
    ...changes,
  });

  test('null removes deprecated, and is the value of an attribute that is always present', () => {
    const next = applyDiff(
      surface,
      diff({
        modules: { added: {}, removed: [], changed: { a: { forward: null } } },
        exports: { a: { added: {}, removed: [], changed: { x: { deprecated: null } } } },
      })
    );
    assert.equal(next.version, '2.0.0');
    assert.equal(next.tag, 'v2.0.0');
    assert.equal(Object.hasOwn(next.modules.a, 'forward'), true);
    assert.equal(next.modules.a.forward, null);
    assert.deepEqual(next.modules.a.exports.x, { kind: 'value', decl: 'a.ts#x' });
    assert.equal(surface.modules.a.exports.x.deprecated, true, 'the input is not changed');
  });

  test('applies the packages section', () => {
    const next = applyDiff(
      surface,
      diff({
        packages: {
          added: { c: { dir: 'packages/c', modules: [] } },
          removed: [],
          changed: { a: { dir: 'warp-drive-packages/a' } },
        },
      })
    );
    assert.deepEqual(next.packages, {
      a: { dir: 'warp-drive-packages/a', modules: ['a'] },
      c: { dir: 'packages/c', modules: [] },
    });
    const gone = applyDiff(
      next,
      diff({ from: '2.0.0', to: '3.0.0', packages: { added: {}, removed: ['c'], changed: {} } })
    );
    assert.deepEqual(Object.keys(gone.packages!), ['a']);
    assert.throws(
      () => applyDiff(surface, diff({ packages: { added: {}, removed: ['z'], changed: {} } })),
      /cannot remove package z/
    );
  });

  test('an added module starts empty and takes its exports from the exports section', () => {
    const next = applyDiff(
      surface,
      diff({
        to: 'head',
        modules: {
          added: { c: { package: 'a', entry: 'packages/a/src/c.ts', forward: null } },
          removed: [],
          changed: {},
        },
        exports: { c: { added: { y: { kind: 'type', decl: 'c.ts#y' } }, removed: [], changed: {} } },
      })
    );
    assert.equal(next.tag, null);
    assert.deepEqual(next.modules.c.exports, { y: { kind: 'type', decl: 'c.ts#y' } });
  });

  test('a diff that does not apply throws', () => {
    assert.throws(() => applyDiff(surface, diff({ from: '0.9.0' })), /does not apply to surface 1\.0\.0/);
    assert.throws(
      () => applyDiff(surface, diff({ modules: { added: {}, removed: ['z'], changed: {} } })),
      /cannot remove module z/
    );
    assert.throws(
      () =>
        applyDiff(
          surface,
          diff({ exports: { a: { added: { x: { kind: 'value', decl: 'a.ts#x' } }, removed: [], changed: {} } } })
        ),
      /cannot add export x, it exists/
    );
    assert.throws(
      () => applyDiff(surface, diff({ exports: { z: { added: {}, removed: [], changed: {} } } })),
      /a module it lacks/
    );
  });

  test('a declaration follows the diffs pair by pair, and resumes where a later surface declares it again', () => {
    /** A surface whose module m exports one name per declaration id. */
    const at = (version: string, decls: string[]): Surface => ({
      schema: 1,
      kind: 'surface',
      version,
      modules: {
        m: {
          package: 'm',
          forward: null,
          exports: Object.fromEntries(decls.map((decl) => [decl.split('#')[1], { kind: 'value', decl }])),
        },
      },
    });
    const step = (from: string, to: string, declarations: Record<string, string | null>) => ({
      ...diff({ from, to }),
      declarations,
    });
    const dataset = createDataset({
      releases: { schema: 1, baseline: '1.0.0', releases: ['1.0.0', '2.0.0', '3.0.0', '4.0.0'] },
      surfaces: [
        at('1.0.0', ['a#x', 'c#y', 'z#z']),
        at('2.0.0', ['z#z']),
        at('3.0.0', ['a#x', 'z#z']),
        at('4.0.0', ['b#x2', 'z#z']),
      ],
      diffs: [
        step('1.0.0', '2.0.0', { 'a#x': null, 'c#y': null }),
        step('2.0.0', '3.0.0', { 'z#z': 'z#z' }),
        step('3.0.0', '4.0.0', { 'a#x': 'b#x2', 'z#z': 'z#z' }),
      ],
      preferences: PREFERENCES,
    });
    assert.equal(followDeclaration(dataset, 'a#x', '1.0.0', '4.0.0'), 'b#x2', 'resumes at 3.0.0, then moves');
    assert.equal(followDeclaration(dataset, 'a#x', '1.0.0', '3.0.0'), 'a#x');
    assert.equal(followDeclaration(dataset, 'a#x', '1.0.0', '2.0.0'), null, 'nothing up to to declares it');
    assert.equal(followDeclaration(dataset, 'c#y', '1.0.0', '4.0.0'), null);
    assert.equal(followDeclaration(dataset, 'z#z', '1.0.0', '4.0.0'), 'z#z', 'an id a diff does not list keeps its id');
    assert.equal(followDeclaration(dataset, 'a#x', '3.0.0', '3.0.0'), 'a#x');
  });

  test('a version is a release, its minor, a minor between releases, or head', () => {
    const dataset = createDataset(fixtureData());
    assert.deepEqual(dataset.versions, ['4.12.8', '5.0.1', '5.6.0', '5.9.1', 'head']);
    assert.equal(resolveVersion(dataset, '5.6.0'), '5.6.0');
    assert.equal(resolveVersion(dataset, '5.6'), '5.6.0');
    assert.equal(resolveVersion(dataset, '5.6.2-beta.1'), '5.6.0');
    assert.equal(resolveVersion(dataset, '5.8'), '5.6.0');
    assert.equal(resolveVersion(dataset, '5.10.0-alpha.3'), 'head');
    assert.equal(resolveVersion(dataset, 'head'), 'head');
    assert.throws(() => resolveVersion(dataset, '4.6'), /no data for 4\.6/);
    assert.throws(() => resolveVersion(dataset, '5.11'), /no data for 5\.11/);
    assert.throws(() => resolveVersion(dataset, 'next'), /"next" is not a version/);
  });

  test('preferences.report takes only the known reasons, and the lists take names', () => {
    assert.throws(
      () => createDataset({ ...fixtureData(), preferences: { schema: 1, report: { 'ember-data': 'gone' } } }),
      /reports ember-data as "gone"/
    );
    assert.throws(
      // @ts-expect-error -- not a list
      () => createDataset({ ...fixtureData(), preferences: { schema: 1, ignorePackages: 'warp-drive' } }),
      /ignorePackages must be a list/
    );
    assert.throws(
      // @ts-expect-error -- not a list of names
      () => createDataset({ ...fixtureData(), preferences: { schema: 1, tieBreak: [1] } }),
      /tieBreak must be a list/
    );
  });
});

describe('buildMap', () => {
  const map = fixtureMap('4.12', '5.9');
  const decide = (module: string, name: string, typeOnly = false) => map.resolve(module, name, { typeOnly });

  test('lists every token of the from surface once, with how it resolved', () => {
    const surface: Surface = read('surface.4.12.8.json');
    const expected = Object.entries(surface.modules).flatMap(([module, record]) =>
      Object.keys(record.exports).map((name) => `${module} ${name}`)
    );
    assert.deepEqual(map.tokens.map((t) => `${t.module} ${t.export}`).sort(), expected.sort());
    const store = map.tokens.find((t) => t.module === '@ember-data/store' && t.export === 'default')!;
    assert.equal(store.via, 'declarations');
    assert.equal(store.target, 'warp-drive-packages/core/src/store/-private/store-service.ts#Store');
    assert.deepEqual(store.candidates[0], { module: '@warp-drive/core', export: 'Store', kind: 'value' });
    assert.deepEqual(store.decision, { action: 'rewrite', to: { module: '@warp-drive/core', export: 'Store' } });
    assert.equal('typeOnlyDecision' in store, false);
  });

  test('module not in the from surface: keep', () => {
    assert.deepEqual(decide('lodash', 'debounce'), { action: 'keep' });
    assert.deepEqual(decide('@warp-drive/core', 'Store'), { action: 'keep' });
  });

  test('module in preferences.report: report with that reason, whatever the name', () => {
    assert.deepEqual(decide('ember-data', 'default'), { action: 'report', reason: 'side-effect' });
    assert.deepEqual(decide('ember-data/store', 'Whatever'), { action: 'report', reason: 'side-effect' });
  });

  test('a name from lacks is read as code of the first later release that has it, else it is untracked', () => {
    const untracked = { action: 'report', reason: 'untracked' };
    assert.deepEqual(decide('@ember-data/store', 'Nope'), untracked);
    // a shim at `to` does not carry a name that no release has
    assert.deepEqual(decide('@ember-data/legacy-compat', 'Nope'), untracked);
    assert.deepEqual(decide('@ember-data/store/-private', 'Nope'), untracked);
    assert.deepEqual(decide('@ember-data/store/-private', 'default'), untracked);
    // 5.6 has these names in the module: the map from 5.6 decides
    for (const name of ['CacheHandler', 'getPromiseState', 'LiveArray']) {
      assert.deepEqual(
        decide('@ember-data/store/-private', name),
        fixtureMap('5.6', '5.9').resolve('@ember-data/store/-private', name)
      );
    }
    assert.deepEqual(decide('@ember-data/store/-private', 'CacheHandler'), {
      action: 'rewrite',
      to: { module: '@warp-drive/core', export: 'CacheHandler' },
    });
  });

  test('a module from lacks: a modern home in to stays, a legacy module or a lost export is read from its first release', () => {
    // 5.9 holds the export in this module
    assert.deepEqual(decide('@warp-drive/core', 'CacheHandler'), { action: 'keep' });
    // 5.6 has the name in this module and 5.9 does not
    assert.deepEqual(decide('@warp-drive/core/store/-private', 'getPromiseState'), {
      action: 'rewrite',
      to: { module: '@warp-drive/ember/reactive', export: 'getPromiseState' },
    });
    // a shim in 5.9
    assert.deepEqual(decide('@warp-drive/core-types/request', 'RequestInfo'), {
      action: 'rewrite',
      to: { module: '@warp-drive/core/types/request', export: 'RequestInfo' },
    });
    assert.deepEqual(decide('@warp-drive/core-types/request', 'Nope'), { action: 'report', reason: 'untracked' });
    // a value in 5.6 that is only a type in 5.9 does not stay without a report
    assert.deepEqual(decide('@warp-drive/core', 'ConfiguredStore'), {
      action: 'report',
      reason: 'type-only',
      to: { module: '@warp-drive/core', export: 'ConfiguredStore' },
    });
    assert.deepEqual(map.resolve('@warp-drive/core', 'ConfiguredStore', { typeOnly: true }), { action: 'keep' });
    // a name that no release has, in a modern module: the project can be newer than the data
    assert.deepEqual(decide('@warp-drive/core', 'Nope'), { action: 'keep' });
    // no release has the module, and an import source is any text
    for (const module of ['lodash', 'constructor', '__proto__', 'toString']) {
      assert.deepEqual(decide(module, 'default'), { action: 'keep' });
      assert.deepEqual(decide(module, '*'), { action: 'keep' });
    }
  });

  test('no candidate and no decision: unresolved with the releases around its end, and residue for the judge', () => {
    assert.deepEqual(decide('@ember-data/store', 'normalizeModelName'), {
      action: 'report',
      reason: 'unresolved',
      lastIn: '4.12.8',
      goneIn: '5.0.1',
    });
    assert.deepEqual(map.residue, [
      {
        module: '@ember-data/store',
        export: 'normalizeModelName',
        kind: 'value',
        decl: 'packages/store/src/-private/index.ts#normalizeModelName',
        target: null,
      },
      // its only home is a module of an ignored package
      {
        module: '@ember-data/store',
        export: 'setIdentifierUpdateMethod',
        kind: 'value',
        decl: 'packages/store/src/-private/caches/identifier-cache.ts#setIdentifierUpdateMethod',
        target: 'warp-drive-packages/core/src/store/-private/managers/cache-key-manager.ts#setIdentifierUpdateMethod',
      },
    ]);
  });

  test('a declaration the next release lacks and a later one declares again resumes there', () => {
    const source = ['@ember-data/request-utils', 'setBuildURLConfig'] as const;
    assert.deepEqual(fixtureMap('4.12', '5.0').resolve(...source), {
      action: 'report',
      reason: 'unresolved',
      lastIn: '4.12.8',
      goneIn: '5.0.1',
    });
    assert.deepEqual(fixtureMap('4.12', '5.6').resolve(...source), { action: 'keep' });
    assert.deepEqual(decide(...source), {
      action: 'rewrite',
      to: { module: '@warp-drive/utilities', export: 'setBuildURLConfig' },
    });
    const resumed = map.tokens.find((t) => t.export === 'setBuildURLConfig')!;
    assert.equal(resumed.via, 'declarations');
    assert.equal(resumed.target, 'warp-drive-packages/utilities/src/index.ts#setBuildURLConfig');
    assert.equal(
      fixtureMap('4.12', '5.0').residue.some((t) => t.export === 'setBuildURLConfig'),
      true
    );
  });

  test('no candidate and a removal decision: removed with removedIn, explanation and shim, not residue', () => {
    const decision = decide('@ember-data/adapter/error', 'errorsArrayToHash') as Extract<
      Decision,
      { action: 'report' }
    >;
    assert.equal(decision.reason, 'removed');
    assert.equal(decision.removedIn, '#8550');
    assert.equal(decision.explanation, 'Deleted with the 4.x deprecations in #8550; nothing took its place.');
    assert.match(decision.shim!, /^export function errorsArrayToHash/);
    assert.equal(decision.removedInUrl, undefined, 'the URL comes from messages.json, which this map lacks');
    assert.equal(decision.links, undefined, 'links come from messages.json, which the scripts do not pass');
    assert.equal(map.tokens.find((t) => t.export === 'errorsArrayToHash')!.via, 'decision');
  });

  test('with messages.json: removed carries the URL of its pull request, unresolved and removed carry links', () => {
    const withMessages = buildMap({ ...fixtureData(), messages: read('messages.json'), from: '4.12', to: '5.9' });
    const removed = withMessages.resolve('@ember-data/adapter/error', 'errorsArrayToHash') as Extract<
      Decision,
      { action: 'report' }
    >;
    assert.equal(removed.removedInUrl, 'https://github.com/warp-drive-data/warp-drive/pull/8550');
    assert.deepEqual(
      removed.links?.map((link) => link.title),
      ['4.x to 5.x migration guide', 'API docs']
    );
    const unresolved = withMessages.resolve('@ember-data/store', 'normalizeModelName') as Extract<
      Decision,
      { action: 'report' }
    >;
    assert.equal(unresolved.reason, 'unresolved');
    assert.equal(unresolved.removedInUrl, undefined);
    assert.deepEqual(
      unresolved.links?.map((link) => link.title),
      ['Changelog', 'API docs']
    );
  });

  test('a decision of an earlier release answers for its declaration when from is a later release', () => {
    // the 4.12.8 file judges CacheHandler; 5.0.1 still has the declaration and 5.6.0 declares another
    const data = fixtureData();
    const from50 = buildMap({ ...data, from: '5.0', to: '5.9' });
    assert.deepEqual(from50.resolve('@ember-data/store', 'CacheHandler'), {
      action: 'rewrite',
      to: { module: '@warp-drive/core', export: 'CacheHandler' },
    });
    assert.equal(
      from50.tokens.find((t) => t.module === '@ember-data/store' && t.export === 'CacheHandler')!.via,
      'decision'
    );
    assert.deepEqual(from50.stale, []);
  });

  test('no decision, and the same module still exports the name: that export continues it, and stays residue', () => {
    // 5.6.0 declares CacheHandler in another file with no recorded move; @ember-data/store still
    // exports the name
    const without = buildMap({ ...fixtureData(), decisions: [], from: '5.0', to: '5.9' });
    assert.deepEqual(without.resolve('@ember-data/store', 'CacheHandler'), {
      action: 'rewrite',
      to: { module: '@warp-drive/core', export: 'CacheHandler' },
    });
    const token = without.tokens.find((t) => t.module === '@ember-data/store' && t.export === 'CacheHandler')!;
    assert.equal(token.via, 'name');
    // a judge can still settle it: a decision comes before this stage
    assert.equal(
      without.residue.some((t) => t.export === 'CacheHandler' && t.module === '@ember-data/store'),
      true
    );
  });

  test('a name the from release did not export and the to release does is kept, not untracked', () => {
    const data = fixtureData();
    const map = buildMap({ ...data, from: '5.6', to: '5.9' });
    assert.deepEqual(map.resolve('@warp-drive/core/store', 'DefaultCachePolicy'), { action: 'keep' });
    assert.deepEqual(map.resolve('@warp-drive/core/store', 'Nope'), { action: 'report', reason: 'untracked' });
  });

  test('a link with `before` is left out when from is not older than it', () => {
    const data = fixtureData();
    const messages = {
      schema: 1 as const,
      kind: 'messages' as const,
      links: {
        guide: { title: 'Guide', url: 'https://example.com/guide', before: '5.0' },
        docs: { title: 'Docs', url: 'https://example.com/docs' },
      },
      reasons: { unresolved: ['guide', 'docs'] },
    };
    const titles = (from: string) => {
      const decision = buildMap({ ...data, decisions: [], messages, from, to: '5.9' }).resolve(
        '@ember-data/store/-private',
        'IdentifierArray'
      ) as Extract<Decision, { action: 'report' }>;
      assert.equal(decision.reason, 'unresolved');
      return decision.links?.map((link) => link.title);
    };
    assert.deepEqual(titles('4.12'), ['Guide', 'Docs']);
    assert.deepEqual(titles('5.0'), ['Docs']);
  });

  describe('a declaration judged by more than one release', () => {
    const surface = (version: string, modules: Record<string, string[]>): Surface => ({
      schema: 1,
      kind: 'surface',
      version,
      modules: Object.fromEntries(
        Object.entries(modules).map(([module, decls]) => [
          module,
          {
            package: module,
            forward: null,
            exports: Object.fromEntries(decls.map((decl) => [decl.split('#')[1], { kind: 'value' as const, decl }])),
          },
        ])
      ),
    });
    const versions = ['1.0.0', '2.0.0', '3.0.0', '4.0.0'];
    const diff = (from: string, to: string, declarations: Record<string, string | null> = {}): Diff => ({
      schema: 1,
      kind: 'diff',
      from,
      to,
      modules: { added: {}, removed: [], changed: {} },
      exports: {},
      declarations,
    });
    const judged = (from: string, name: 'A' | 'B') => ({
      schema: 1 as const,
      kind: 'decisions' as const,
      from,
      to: '4.0.0',
      entries: [
        {
          decl: 'old.ts#X',
          source: { module: 'old', export: 'X' },
          choice: { module: 'new', export: name },
        },
      ],
    });
    /** old#X exists up to 3.0.0 and nothing continues it in 4.0.0, whose module `new` has A and B. */
    const mapFrom = (from: string, decisions: ReturnType<typeof judged>[]) =>
      buildMap({
        from,
        to: '4.0.0',
        releases: { schema: 1, baseline: '1.0.0', releases: versions },
        surfaces: [
          surface('1.0.0', { old: ['old.ts#X'] }),
          surface('2.0.0', { old: ['old.ts#X'] }),
          surface('3.0.0', { old: ['old.ts#X'] }),
          surface('4.0.0', { new: ['new.ts#A', 'new.ts#B'] }),
        ],
        diffs: [diff('1.0.0', '2.0.0'), diff('2.0.0', '3.0.0'), diff('3.0.0', '4.0.0', { 'old.ts#X': null })],
        decisions,
        preferences: PREFERENCES,
      }).resolve('old', 'X');
    const to = (name: string) => ({ action: 'rewrite', to: { module: 'new', export: name } });

    test('a file of an earlier release answers when from has no file', () => {
      assert.deepEqual(mapFrom('3.0.0', [judged('1.0.0', 'A')]), to('A'));
      assert.deepEqual(mapFrom('3.0.0', []), {
        action: 'report',
        reason: 'unresolved',
        lastIn: '3.0.0',
        goneIn: '4.0.0',
      });
    });

    test('the file of from wins over the file of an earlier release', () => {
      assert.deepEqual(mapFrom('2.0.0', [judged('1.0.0', 'A'), judged('2.0.0', 'B')]), to('B'));
      assert.deepEqual(mapFrom('1.0.0', [judged('1.0.0', 'A'), judged('2.0.0', 'B')]), to('A'));
    });

    test('with no file for from, the nearest earlier release wins', () => {
      assert.deepEqual(mapFrom('3.0.0', [judged('1.0.0', 'A'), judged('2.0.0', 'B')]), to('B'));
    });
  });

  test('a rewrite never lands in a module preferences.report names: it reports that module, with to', () => {
    const data = fixtureData();
    const reporting = (module: string, reason = 'side-effect') =>
      buildMap({
        ...data,
        preferences: { ...data.preferences, report: { ...data.preferences.report, [module]: reason } },
        from: '4.12',
        to: '5.9',
      });
    const core = reporting('@warp-drive/core');
    assert.deepEqual(core.resolve('@ember-data/store', 'default'), {
      action: 'report',
      reason: 'side-effect',
      to: { module: '@warp-drive/core', export: 'Store' },
    });
    // a judged choice is a candidate like any other
    assert.deepEqual(core.resolve('@ember-data/store', 'CacheHandler'), {
      action: 'report',
      reason: 'side-effect',
      to: { module: '@warp-drive/core', export: 'CacheHandler' },
    });
    // a module that is not reported keeps the rewrite
    assert.deepEqual(core.resolve('@ember-data/model', 'attr'), {
      action: 'rewrite',
      to: { module: '@warp-drive/legacy/model', export: 'attr' },
    });
    // the forward of a shim, for a name and for the namespace
    const compat = reporting('@warp-drive/legacy/compat', 'removed');
    assert.deepEqual(compat.resolve('@ember-data/legacy-compat', 'Nope'), { action: 'report', reason: 'untracked' });
    assert.deepEqual(compat.resolve('@ember-data/legacy-compat', '*'), {
      action: 'report',
      reason: 'removed',
      to: { module: '@warp-drive/legacy/compat', export: '*' },
    });
  });

  test('a reported module gets the first hint whose needs token the to surface exports', () => {
    const messages = read('messages.json');
    const hintAt = (to: string) =>
      buildMap({ ...fixtureData(), messages, from: '4.12', to }).resolve('ember-data/store', 'default') as Extract<
        Decision,
        { action: 'report' }
      >;
    // @warp-drive/core exports Store from 5.6.0 on
    assert.equal(hintAt('5.9').hint, messages.hints['ember-data/store'][0].text);
    assert.equal(hintAt('5.6').hint, messages.hints['ember-data/store'][0].text);
    assert.equal(hintAt('5.0').hint, messages.hints['ember-data/store'][1].text);
    assert.deepEqual(
      hintAt('5.0').links?.map((link) => link.title),
      ['4.x to 5.x migration guide']
    );
    assert.deepEqual(
      hintAt('5.9').links?.map((link) => link.title),
      ['Configure the Store']
    );
  });

  test('no candidate and a judged choice: the choice', () => {
    assert.deepEqual(decide('@ember-data/store', 'CacheHandler'), {
      action: 'rewrite',
      to: { module: '@warp-drive/core', export: 'CacheHandler' },
    });
  });

  test('a judged choice follows its declaration to a later or an earlier to', () => {
    assert.deepEqual(fixtureMap('4.12', 'head').resolve('@ember-data/store/-private', 'IdentifierArray'), {
      action: 'rewrite',
      to: { module: '@warp-drive/core/store/-private', export: 'ReactiveResourceArray' },
      reason: 'private-target',
    });
    assert.deepEqual(fixtureMap('4.12', '5.6').resolve('@ember-data/store', 'CacheHandler'), {
      action: 'rewrite',
      to: { module: '@warp-drive/core', export: 'CacheHandler' },
    });
  });

  test('winner is the same token: keep', () => {
    assert.deepEqual(fixtureMap('4.12', '5.0').resolve('@ember-data/store', 'default'), { action: 'keep' });
  });

  test('a value import whose winner is a type: type-only; a type import of it: rewrite', () => {
    assert.deepEqual(decide('@ember-data/model/-private', 'ManyArray'), {
      action: 'report',
      reason: 'type-only',
      to: { module: '@warp-drive/legacy/model', export: 'ManyArray' },
    });
    assert.deepEqual(decide('@ember-data/model/-private', 'ManyArray', true), {
      action: 'rewrite',
      to: { module: '@warp-drive/legacy/model', export: 'ManyArray' },
    });
    assert.deepEqual(
      map.tokens.find((t) => t.export === 'ManyArray')!.typeOnlyDecision,
      decide('@ember-data/model/-private', 'ManyArray', true)
    );
  });

  test('winner in a private module: rewrite with reason private-target', () => {
    assert.deepEqual(decide('@ember-data/store/-private', 'coerceId'), {
      action: 'rewrite',
      to: { module: '@warp-drive/core/store/-private', export: 'coerceId' },
      reason: 'private-target',
    });
  });

  test('otherwise: rewrite, keeping a default to named or named to default move', () => {
    assert.deepEqual(decide('@ember-data/adapter/json-api', 'default'), {
      action: 'rewrite',
      to: { module: '@warp-drive/legacy/adapter/json-api', export: 'JSONAPIAdapter' },
    });
    assert.deepEqual(fixtureMap('4.12', '5.0').resolve('ember-data/adapters/errors', 'AdapterError'), {
      action: 'rewrite',
      to: { module: '@ember-data/adapter/error', export: 'default' },
    });
  });

  test('a namespace import follows a forward, or a move of every export to one module', () => {
    assert.deepEqual(decide('@ember-data/legacy-compat', '*'), {
      action: 'rewrite',
      to: { module: '@warp-drive/legacy/compat', export: '*' },
    });
    assert.deepEqual(decide('@ember-data/model', '*'), {
      action: 'rewrite',
      to: { module: '@warp-drive/legacy/model', export: '*' },
    });
    assert.deepEqual(decide('@ember-data/store', '*'), { action: 'keep' });
    assert.deepEqual(decide('ember-data/adapters/errors', '*'), {
      action: 'rewrite',
      to: { module: '@warp-drive/legacy/adapter/error', export: '*' },
    });
  });

  test('a namespace import of a module that is gone and did not move as a whole: removed', () => {
    const data = fixtureData();
    const fixtureSurface = data.surfaces[0];
    fixtureSurface.modules['ember-data/adapters/errors'].exports.Extra = { kind: 'value', decl: 'gone.ts#Extra' };
    const gone = buildMap({ ...data, from: '4.12', to: '5.9' });
    assert.deepEqual(gone.resolve('ember-data/adapters/errors', '*'), { action: 'report', reason: 'removed' });
  });

  test('stale decisions are listed and not applied', () => {
    const data = fixtureData();
    data.decisions[0].entries.push({ decl: 'nowhere.ts#x', source: null, choice: null });
    const stale = buildMap({ ...data, from: '4.12', to: '5.9' }).stale;
    assert.deepEqual(stale, [{ decl: 'nowhere.ts#x', source: null, choice: null, reason: 'decl-not-in-from' }]);
  });

  test('residue leaves out modules preferences.report reports anyway', () => {
    const data = fixtureData();
    const diff = data.diffs.find((d) => d.from === '5.0.1');
    diff.declarations['packages/-ember-data/addon/store.ts#default'] = null;
    diff.exports['ember-data/store'].changed.default.decl = 'nowhere.ts#default';
    const after = buildMap({ ...data, from: '4.12', to: '5.6' });
    // git lost the declaration; the module still exports the name, so the name stage answers
    assert.equal(after.tokens.find((t) => t.module === 'ember-data/store')!.via, 'name');
    assert.equal(
      after.residue.some((t) => t.module === 'ember-data/store'),
      false
    );
  });

  test('a value that became a type in place is reported: type-only is checked before keep', () => {
    const surface = (version: string, kind: 'value' | 'type'): Surface => ({
      schema: 1,
      kind: 'surface',
      version,
      modules: { m: { package: 'm', forward: null, exports: { X: { kind, decl: 'm.ts#X' } } } },
    });
    const inPlace = buildMap({
      from: '1.0.0',
      to: '2.0.0',
      releases: { schema: 1, baseline: '1.0.0', releases: ['1.0.0', '2.0.0'] },
      surfaces: [surface('1.0.0', 'value'), surface('2.0.0', 'type')],
      diffs: [
        {
          schema: 1,
          kind: 'diff',
          from: '1.0.0',
          to: '2.0.0',
          modules: { added: {}, removed: [], changed: {} },
          exports: { m: { added: {}, removed: [], changed: { X: { kind: 'type' } } } },
          declarations: {},
        },
      ],
      preferences: PREFERENCES,
    });
    assert.deepEqual(inPlace.resolve('m', 'X'), {
      action: 'report',
      reason: 'type-only',
      to: { module: 'm', export: 'X' },
    });
    assert.deepEqual(inPlace.resolve('m', 'X', { typeOnly: true }), { action: 'keep' });
  });

  test('in the fixture: a value import of a class that became a type in place', () => {
    const map56 = fixtureMap('5.6', '5.9');
    assert.deepEqual(map56.resolve('@warp-drive/core', 'ConfiguredStore'), {
      action: 'report',
      reason: 'type-only',
      to: { module: '@warp-drive/core', export: 'ConfiguredStore' },
    });
    assert.deepEqual(map56.resolve('@warp-drive/core', 'ConfiguredStore', { typeOnly: true }), { action: 'keep' });
  });

  test('a home ranks before a shim of it, whatever the path segments', () => {
    const request = map.tokens.find((t) => t.module === '@ember-data/request' && t.export === 'RequestInfo')!;
    assert.deepEqual(
      request.candidates.map((c) => c.module),
      ['@warp-drive/core/types/request', '@ember-data/request', '@warp-drive/core-types/request']
    );
    assert.deepEqual(decide('@ember-data/request', 'RequestInfo', true), {
      action: 'rewrite',
      to: { module: '@warp-drive/core/types/request', export: 'RequestInfo' },
    });
    assert.deepEqual(
      fixtureMap('5.6', '5.9').resolve('@warp-drive/core-types/request', 'RequestInfo', { typeOnly: true }),
      {
        action: 'rewrite',
        to: { module: '@warp-drive/core/types/request', export: 'RequestInfo' },
      }
    );
  });

  test('only a shim forwards namespaces, and no forward carries a name that no release has; a relative forward is a home', () => {
    const map56 = fixtureMap('5.6', '5.9');
    assert.deepEqual(map56.resolve('@warp-drive/core-types/request', 'Unknown'), {
      action: 'report',
      reason: 'untracked',
    });
    assert.deepEqual(map56.resolve('@warp-drive/core-types/request', '*'), {
      action: 'rewrite',
      to: { module: '@warp-drive/core/types/request', export: '*' },
    });
    assert.deepEqual(map56.resolve('@warp-drive/core/types/request', 'Unknown'), {
      action: 'report',
      reason: 'untracked',
    });
    assert.deepEqual(map56.resolve('@warp-drive/core/types/request', '*'), { action: 'keep' });
  });

  test('the source token stays when only rules 6 to 8 rank another home first', () => {
    const map59 = fixtureMap('5.9', '5.9');
    assert.deepEqual(map59.resolve('@warp-drive/react', 'getRequestState'), { action: 'keep' });
    assert.deepEqual(map59.resolve('@warp-drive/ember', 'getRequestState'), { action: 'keep' });
    assert.deepEqual(map59.resolve('@warp-drive/core/store', 'CachePolicy'), {
      action: 'rewrite',
      to: { module: '@warp-drive/core/store', export: 'DefaultCachePolicy' },
    });
  });

  test('preferences.tieBreak prefers any module of its packages', () => {
    assert.deepEqual(fixtureMap('5.6', '5.9').resolve('@warp-drive/core/store/-private', 'getPromiseState'), {
      action: 'rewrite',
      to: { module: '@warp-drive/ember/reactive', export: 'getPromiseState' },
    });
  });

  test('preferences.ignorePackages: a module of theirs is never a candidate beside a real home', () => {
    const source = ['@ember-data/store', 'setIdentifierGenerationMethod'] as const;
    const shared = map.tokens.find((t) => t.module === source[0] && t.export === source[1])!;
    assert.deepEqual(
      shared.candidates.map((c) => c.module),
      ['@ember-data/store']
    );
    assert.deepEqual(decide(...source), { action: 'keep' });

    const data = fixtureData();
    const tracking = buildMap({
      ...data,
      preferences: { ...data.preferences, ignorePackages: [] },
      from: '4.12',
      to: '5.9',
    });
    assert.deepEqual(tracking.resolve(...source), {
      action: 'rewrite',
      to: { module: 'warp-drive/core', export: 'setIdentifierGenerationMethod' },
    });
  });

  test('preferences.ignorePackages: when their module is the only home, the token has no candidate', () => {
    const source = ['@ember-data/store', 'setIdentifierUpdateMethod'] as const;
    const only = map.tokens.find((t) => t.module === source[0] && t.export === source[1])!;
    assert.equal(only.via, null);
    assert.deepEqual(only.candidates, []);
    // the to surface exports it, in a module of an ignored package: nothing ended, so no releases
    assert.deepEqual(decide(...source), { action: 'report', reason: 'unresolved' });
    assert.equal(
      map.residue.some((t) => t.export === 'setIdentifierUpdateMethod'),
      true
    );

    // the no-candidate path takes a judged decision when there is one
    const data = fixtureData();
    data.decisions[0].entries.push({
      decl: only.decl,
      source: { module: source[0], export: source[1] },
      choice: { module: '@ember-data/store', export: 'setIdentifierGenerationMethod' },
    });
    const judged = buildMap({ ...data, from: '4.12', to: '5.9' });
    assert.deepEqual(judged.resolve(...source), {
      action: 'rewrite',
      to: { module: '@ember-data/store', export: 'setIdentifierGenerationMethod' },
    });
    assert.equal(
      judged.residue.some((t) => t.export === 'setIdentifierUpdateMethod'),
      false
    );
  });

  test('preferences.ignorePackages: their modules keep every import and leave the residue', () => {
    const ignoring = fixtureMap('5.6', '5.9');
    for (const name of ['UmbrellaOnly', 'Store', 'Nope', '*']) {
      assert.deepEqual(ignoring.resolve('warp-drive/core', name), { action: 'keep' }, name);
    }
    assert.equal(
      ignoring.residue.some((t) => t.module === 'warp-drive/core'),
      false
    );

    const data = fixtureData();
    const tracking = buildMap({
      ...data,
      preferences: { ...data.preferences, ignorePackages: [] },
      from: '5.6',
      to: '5.9',
    });
    assert.deepEqual(tracking.resolve('warp-drive/core', 'UmbrellaOnly'), {
      action: 'report',
      reason: 'unresolved',
      lastIn: '5.6.0',
      goneIn: '5.9.1',
    });
    assert.deepEqual(tracking.resolve('warp-drive/core', 'Store'), {
      action: 'rewrite',
      to: { module: '@warp-drive/core', export: 'Store' },
    });
    assert.deepEqual(
      tracking.residue.filter((t) => t.module === 'warp-drive/core').map((t) => t.export),
      ['UmbrellaOnly']
    );
  });
});
