'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const mapping = require('../src/legacy-import-mapping/index.js');

const { HEAD_VERSION, NO_DATA, listReleases, loadMap } = mapping;
const FIXTURE = path.join(__dirname, 'fixtures', 'legacy-import-mapping');
const SHIPPED = path.join(__dirname, '..', 'src', 'legacy-import-mapping');

/** A temporary directory, removed after the enclosing `describe`. */
function tempDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A copy of the fixture data that a test may change. */
function copyFixture(prefix) {
  const dir = tempDir(prefix);
  fs.cpSync(FIXTURE, dir, { recursive: true });
  return dir;
}

/** Runs `fn` with `cwd` as the working directory. */
function inDirectory(cwd, fn) {
  const previous = process.cwd();
  process.chdir(cwd);
  try {
    return fn();
  } finally {
    process.chdir(previous);
  }
}

/** A project directory whose node_modules has `@warp-drive/core` at `version`, or nothing. */
function project(root, name, version, packageJson = {}) {
  const dir = path.join(root, name);
  fs.mkdirSync(dir, { recursive: true });
  if (version) {
    const core = path.join(dir, 'node_modules', '@warp-drive', 'core');
    fs.mkdirSync(core, { recursive: true });
    fs.writeFileSync(
      path.join(core, 'package.json'),
      JSON.stringify({ name: '@warp-drive/core', version, ...packageJson })
    );
  }
  return dir;
}

describe('legacy-import-mapping', () => {
  describe('versions', () => {
    it('lists the shipped releases, then head', () => {
      assert.deepStrictEqual(listReleases({ dataDir: FIXTURE }), ['4.12.8', '5.0.1', '5.6.0', '5.9.1', 'head']);
    });

    it('defaults from to the baseline', () => {
      assert.strictEqual(loadMap({ dataDir: FIXTURE, to: '5.9' }).from, '4.12.8');
    });

    it('accepts a full version, a minor, a patch of a minor, a v-tag and head', () => {
      const map = loadMap({ dataDir: FIXTURE, from: '4.12.8', to: '5.9.1' });
      assert.strictEqual(loadMap({ dataDir: FIXTURE, from: '4.12', to: '5.9' }), map, 'maps are cached per (from, to)');
      assert.strictEqual(loadMap({ dataDir: FIXTURE, from: 'v4.12.0', to: '5.9.0' }), map);
      assert.strictEqual(loadMap({ dataDir: FIXTURE, to: 'head' }).to, 'head');
      assert.strictEqual(loadMap({ dataDir: FIXTURE, to: HEAD_VERSION }).to, 'head');
    });

    it('reads a minor between two releases as the older one', () => {
      assert.strictEqual(loadMap({ dataDir: FIXTURE, from: '5.3', to: '5.7' }).from, '5.0.1');
      assert.strictEqual(loadMap({ dataDir: FIXTURE, from: '5.3', to: '5.7' }).to, '5.6.0');
    });

    it('rejects versions the data does not cover', () => {
      assert.throws(
        () => loadMap({ dataDir: FIXTURE, from: '4.6' }),
        /no data for 4\.6; known: 4\.12, 5\.0, 5\.6, 5\.9, \d+\.\d+ \(head\)/
      );
      assert.throws(() => loadMap({ dataDir: FIXTURE, to: '9.0' }), /no data for 9\.0/);
      assert.throws(() => loadMap({ dataDir: FIXTURE, to: 'latest' }), /"latest" is not a version/);
      assert.throws(
        () => loadMap({ dataDir: FIXTURE, from: '5.9', to: '5.0' }),
        /from 5\.9\.1 is newer than to 5\.0\.1/
      );
    });

    it('rejects head when no diff reaches it', () => {
      const dir = copyFixture('mapping-no-head-');
      fs.rmSync(path.join(dir, 'diffs', '5.9.1-head.json'));
      assert.deepStrictEqual(listReleases({ dataDir: dir }), ['4.12.8', '5.0.1', '5.6.0', '5.9.1']);
      assert.throws(() => loadMap({ dataDir: dir, to: 'head' }), /no data for "head"/);
    });

    it('fails with a code a caller can test when there is no data', () => {
      const dir = tempDir('mapping-empty-');
      assert.throws(
        () => loadMap({ dataDir: dir }),
        (error) => error.code === NO_DATA && /No legacy import mapping data in /.test(error.message)
      );
    });
  });

  describe('the default to', () => {
    const root = tempDir('mapping-projects-');
    const toIn = (dir, options = {}) => inDirectory(dir, () => loadMap({ dataDir: FIXTURE, ...options }).to);

    it('is the release of the installed @warp-drive/core', () => {
      assert.strictEqual(toIn(project(root, 'on-5.6', '5.6.3')), '5.6.0');
      assert.strictEqual(toIn(project(root, 'on-5.3', '5.3.0')), '5.0.1');
      assert.strictEqual(toIn(project(root, 'on-head', HEAD_VERSION)), 'head');
    });

    it('finds @warp-drive/core whose exports map hides its package.json', () => {
      const dir = project(root, 'exports-map', '5.9.0', { exports: { '.': './dist/index.js', './*': './dist/*.js' } });
      assert.strictEqual(toIn(dir), '5.9.1');
    });

    it('is the newest release when @warp-drive/core is not installed or not covered', () => {
      assert.strictEqual(toIn(project(root, 'nothing', null)), '5.9.1');
      assert.strictEqual(toIn(project(root, 'too-new', '9.1.0')), '5.9.1');
    });

    it('is from when the installed release is older than from', () => {
      assert.strictEqual(toIn(project(root, 'older', '5.6.0'), { from: '5.9' }), '5.9.1');
    });
  });

  describe('resolve', () => {
    let map;
    before(() => {
      map = loadMap({ dataDir: FIXTURE, from: '4.12', to: '5.9' });
    });

    it('rewrites a moved export', () => {
      assert.deepStrictEqual(map.resolve('@ember-data/store', 'default', { typeOnly: false }), {
        action: 'rewrite',
        to: { module: '@warp-drive/core', export: 'Store' },
      });
    });

    it('marks a rewrite into a private module', () => {
      assert.deepStrictEqual(map.resolve('@ember-data/store/-private', 'coerceId'), {
        action: 'rewrite',
        to: { module: '@warp-drive/core/store/-private', export: 'coerceId' },
        reason: 'private-target',
      });
    });

    it('applies a judged decision for a declaration the diffs could not follow', () => {
      assert.deepStrictEqual(map.resolve('@ember-data/store', 'CacheHandler'), {
        action: 'rewrite',
        to: { module: '@warp-drive/core', export: 'CacheHandler' },
      });
    });

    it('reports a judged removal with its PR, its explanation, its shim and the links', () => {
      const decision = map.resolve('@ember-data/adapter/error', 'errorsArrayToHash');
      assert.strictEqual(decision.action, 'report');
      assert.strictEqual(decision.reason, 'removed');
      assert.strictEqual(decision.removedIn, '#8550');
      assert.strictEqual(decision.removedInUrl, 'https://github.com/warp-drive-data/warp-drive/pull/8550');
      assert.strictEqual(decision.explanation, 'Deleted with the 4.x deprecations in #8550; nothing took its place.');
      assert.match(decision.shim, /^export function errorsArrayToHash\(errors\) \{/);
      assert.strictEqual(decision.lastIn, undefined);
      assert.strictEqual(decision.goneIn, undefined);
      assert.deepStrictEqual(
        decision.links.map((link) => link.url),
        ['https://warp-drive.io/upgrading/v5/', 'https://warp-drive.io/api/']
      );
    });

    it('gives no removedInUrl when messages.json has no pulls', () => {
      const dir = copyFixture('mapping-no-pulls-');
      const file = path.join(dir, 'messages.json');
      const { pulls, ...messages } = JSON.parse(fs.readFileSync(file, 'utf8'));
      assert.ok(pulls);
      fs.writeFileSync(file, JSON.stringify(messages));
      const decision = loadMap({ dataDir: dir, from: '4.12', to: '5.9' }).resolve(
        '@ember-data/adapter/error',
        'errorsArrayToHash'
      );
      assert.strictEqual(decision.reason, 'removed');
      assert.strictEqual(decision.removedIn, '#8550');
      assert.strictEqual(decision.removedInUrl, undefined);
    });

    it('reports an export with no successor and no judged decision as unresolved, with the releases around its end', () => {
      assert.deepStrictEqual(map.resolve('@ember-data/store', 'normalizeModelName'), {
        action: 'report',
        reason: 'unresolved',
        lastIn: '4.12.8',
        goneIn: '5.0.1',
        links: [
          { title: 'Changelog', url: 'https://github.com/warp-drive-data/warp-drive/blob/main/CHANGELOG.md' },
          { title: 'API docs', url: 'https://warp-drive.io/api/' },
        ],
      });
    });

    it('names the last release that exports an unresolved declaration, not only the from release', () => {
      // the declaration of IdentifierArray is in the 5.0.1 surface and not in the 5.6.0 one; the
      // fixture has a decision for it, which this copy lacks
      const dir = copyFixture('mapping-no-decisions-');
      fs.rmSync(path.join(dir, 'decisions'), { recursive: true });
      const bare = loadMap({ dataDir: dir, from: '4.12', to: '5.9' });
      const decision = bare.resolve('@ember-data/store/-private', 'IdentifierArray');
      assert.strictEqual(decision.reason, 'unresolved');
      assert.strictEqual(decision.lastIn, '5.0.1');
      assert.strictEqual(decision.goneIn, '5.6.0');
      assert.strictEqual(decision.removedIn, undefined);
    });

    it('follows an export that kept its module and name when git lost its declaration and no decision exists', () => {
      // 5.6.0 declares CacheHandler in another file, with no recorded move; @ember-data/store
      // still exports the name, from @warp-drive/core
      const dir = copyFixture('mapping-same-name-');
      fs.rmSync(path.join(dir, 'decisions'), { recursive: true });
      assert.deepStrictEqual(
        loadMap({ dataDir: dir, from: '5.0', to: '5.9' }).resolve('@ember-data/store', 'CacheHandler'),
        { action: 'rewrite', to: { module: '@warp-drive/core', export: 'CacheHandler' } }
      );
    });

    it('keeps a name that the from release did not export and the to release does: the import is to code', () => {
      // CachePolicy is new in @warp-drive/core/store after 5.6; an import of it is written for 5.9
      assert.deepStrictEqual(
        loadMap({ dataDir: FIXTURE, from: '5.6', to: '5.9' }).resolve('@warp-drive/core/store', 'DefaultCachePolicy'),
        { action: 'keep' }
      );
    });

    it('reports a name the from release did not export', () => {
      assert.deepStrictEqual(map.resolve('@ember-data/store', 'Nope'), { action: 'report', reason: 'untracked' });
    });

    it('reports a value import of a value that is only a type now, and rewrites a type import of it', () => {
      assert.deepStrictEqual(map.resolve('@ember-data/model/-private', 'ManyArray', { typeOnly: false }), {
        action: 'report',
        reason: 'type-only',
        to: { module: '@warp-drive/legacy/model', export: 'ManyArray' },
      });
      assert.deepStrictEqual(map.resolve('@ember-data/model/-private', 'ManyArray', { typeOnly: true }), {
        action: 'rewrite',
        to: { module: '@warp-drive/legacy/model', export: 'ManyArray' },
      });
    });

    it('reports a module preferences.json names, for every import of it, with the hint and the links of the hint', () => {
      for (const name of ['default', 'Anything', '*']) {
        const decision = map.resolve('ember-data/store', name);
        assert.strictEqual(decision.action, 'report');
        assert.strictEqual(decision.reason, 'side-effect');
        assert.strictEqual(decision.to, undefined);
        assert.strictEqual(
          decision.hint,
          'Make your store service a class that extends Store from "@warp-drive/core".'
        );
        assert.deepStrictEqual(decision.links, [
          { title: 'Configure the Store', url: 'https://warp-drive.io/upgrading/v5/#step-4-configure-the-store' },
        ]);
      }
    });

    it('gives a reported module with no hint the links of its reason', () => {
      const decision = map.resolve('ember-data', 'default');
      assert.strictEqual(decision.reason, 'side-effect');
      assert.strictEqual(decision.hint, undefined);
      assert.deepStrictEqual(decision.links, [
        { title: '4.x to 5.x migration guide', url: 'https://warp-drive.io/upgrading/v5/' },
      ]);
    });

    it('picks the first hint whose needs token the to release exports', () => {
      // @warp-drive/core exports Store from 5.6.0 on
      const hintAt = (to) => loadMap({ dataDir: FIXTURE, from: '4.12', to }).resolve('ember-data/store', 'default');
      assert.match(hintAt('5.6').hint, /^Make your store service a class that extends Store/);
      assert.match(hintAt('5.9').hint, /^Make your store service a class that extends Store/);
      const before = hintAt('5.0');
      assert.strictEqual(before.hint, 'Write a store service that configures the cache and the request handlers.');
      assert.deepStrictEqual(
        before.links.map((link) => link.title),
        ['4.x to 5.x migration guide']
      );
    });

    it('keeps modules the from release did not have and exports that did not move', () => {
      assert.deepStrictEqual(map.resolve('lodash', 'debounce'), { action: 'keep' });
      assert.deepStrictEqual(map.resolve('@warp-drive/core', 'Store'), { action: 'keep' });
      assert.deepStrictEqual(
        loadMap({ dataDir: FIXTURE, from: '5.9', to: '5.9' }).resolve('@warp-drive/core', 'Store'),
        {
          action: 'keep',
        }
      );
    });

    it('returns frozen decisions', () => {
      const decision = map.resolve('@ember-data/store', 'default');
      assert.ok(Object.isFrozen(decision) && Object.isFrozen(decision.to));
    });
  });

  describe('decisions of earlier releases', () => {
    const CACHE_HANDLER = 'packages/store/src/-private/cache-handler.ts#CacheHandler';
    const resolveFrom = (dataDir, from) =>
      loadMap({ dataDir, from, to: '5.9' }).resolve('@ember-data/store', 'CacheHandler');

    it('applies the decision of 4.12.8 to the same declaration when from is a later release', () => {
      // 5.0.1 has no file, and 5.6.0 does not declare CacheHandler where 5.0.1 did: only the decision
      // of 4.12.8 can answer for the export in a 5.0 app
      assert.deepStrictEqual(resolveFrom(FIXTURE, '5.0'), {
        action: 'rewrite',
        to: { module: '@warp-drive/core', export: 'CacheHandler' },
      });
      assert.deepStrictEqual(loadMap({ dataDir: FIXTURE, from: '5.0', to: '5.9' }).stale, []);
    });

    describe('when two releases judged the same declaration', () => {
      const dir = copyFixture('mapping-two-decisions-');
      before(() => {
        fs.writeFileSync(
          path.join(dir, 'decisions', '5.0.1.json'),
          JSON.stringify({
            schema: 1,
            kind: 'decisions',
            from: '5.0.1',
            to: '5.9.1',
            entries: [
              {
                decl: CACHE_HANDLER,
                source: { module: '@ember-data/store', export: 'CacheHandler' },
                choice: { module: '@warp-drive/core', export: 'storeFor' },
              },
            ],
          })
        );
      });
      const storeFor = { action: 'rewrite', to: { module: '@warp-drive/core', export: 'storeFor' } };

      it('takes the file of from over the file of an earlier release', () => {
        assert.deepStrictEqual(resolveFrom(dir, '5.0'), storeFor);
        assert.deepStrictEqual(resolveFrom(dir, '4.12'), {
          action: 'rewrite',
          to: { module: '@warp-drive/core', export: 'CacheHandler' },
        });
      });
    });
  });

  describe('modules preferences.json reports', () => {
    const dir = copyFixture('mapping-reported-');
    const modelDir = copyFixture('mapping-reported-model-');
    let map;
    before(() => {
      const file = path.join(dir, 'preferences.json');
      const preferences = JSON.parse(fs.readFileSync(file, 'utf8'));
      preferences.report['@warp-drive/core'] = 'side-effect';
      preferences.report['@warp-drive/legacy/compat'] = 'side-effect';
      fs.writeFileSync(file, JSON.stringify(preferences));
      map = loadMap({ dataDir: dir, from: '4.12', to: '5.9' });
    });

    it('never rewrites a named import into one, and names the place it would have moved to', () => {
      for (const [module, name, to] of [
        ['@ember-data/store', 'default', { module: '@warp-drive/core', export: 'Store' }],
        ['@ember-data/store', 'storeFor', { module: '@warp-drive/core', export: 'storeFor' }],
      ]) {
        const decision = map.resolve(module, name);
        assert.strictEqual(decision.action, 'report', `${module} ${name}`);
        assert.strictEqual(decision.reason, 'side-effect');
        assert.deepStrictEqual(decision.to, to);
      }
    });

    it('never rewrites an import that follows the forward of a shim into one', () => {
      // In the shipped data `adapterFor` is newer than 4.12: the first release that has it decides.
      const shipped = tempDir('mapping-shipped-reported-');
      fs.cpSync(path.join(__dirname, '../src/legacy-import-mapping'), shipped, { recursive: true });
      const file = path.join(shipped, 'preferences.json');
      const preferences = JSON.parse(fs.readFileSync(file, 'utf8'));
      preferences.report['@warp-drive/legacy/compat'] = 'side-effect';
      fs.writeFileSync(file, JSON.stringify(preferences));
      const named = loadMap({ dataDir: shipped, from: '4.12', to: '5.9' }).resolve(
        '@ember-data/legacy-compat',
        'adapterFor'
      );
      assert.strictEqual(named.action, 'report');
      assert.strictEqual(named.reason, 'side-effect');
      assert.deepStrictEqual(named.to, { module: '@warp-drive/legacy/compat', export: 'adapterFor' });
      // a name that no release has is not sent anywhere
      assert.deepStrictEqual(map.resolve('@ember-data/legacy-compat', 'Nope'), {
        action: 'report',
        reason: 'untracked',
      });
      const namespace = map.resolve('@ember-data/legacy-compat', '*');
      assert.strictEqual(namespace.action, 'report');
      assert.deepStrictEqual(namespace.to, { module: '@warp-drive/legacy/compat', export: '*' });
    });

    it('never rewrites a namespace import into one, when every export lands there', () => {
      const file = path.join(modelDir, 'preferences.json');
      const preferences = JSON.parse(fs.readFileSync(file, 'utf8'));
      preferences.report['@warp-drive/legacy/model'] = 'side-effect';
      fs.writeFileSync(file, JSON.stringify(preferences));
      const reportedModel = loadMap({ dataDir: modelDir, from: '4.12', to: '5.9' });
      const decision = reportedModel.resolve('@ember-data/model', '*');
      assert.strictEqual(decision.action, 'report');
      assert.strictEqual(decision.reason, 'side-effect');
      assert.deepStrictEqual(decision.to, { module: '@warp-drive/legacy/model', export: '*' });
      // the same import moves when the target is not reported
      assert.deepStrictEqual(map.resolve('@ember-data/model', '*'), {
        action: 'rewrite',
        to: { module: '@warp-drive/legacy/model', export: '*' },
      });
    });

    it('still rewrites into a module that is not reported', () => {
      assert.deepStrictEqual(map.resolve('@ember-data/model', 'attr'), {
        action: 'rewrite',
        to: { module: '@warp-drive/legacy/model', export: 'attr' },
      });
    });
  });

  describe('stale decisions', () => {
    const dir = copyFixture('mapping-stale-');
    let decisions;
    let map;
    before(() => {
      const file = path.join(dir, 'decisions', '4.12.8.json');
      decisions = JSON.parse(fs.readFileSync(file, 'utf8'));
      const identifierArray = decisions.entries.find((entry) => entry.source.export === 'IdentifierArray');
      identifierArray.choice = { module: '@warp-drive/core/store/-private', export: 'NoSuchArray' };
      decisions.entries.push(
        { decl: 'packages/store/src/-private/gone.ts#Gone', source: null, choice: null },
        { ...decisions.entries[0] }
      );
      fs.writeFileSync(file, JSON.stringify(decisions));
      map = loadMap({ dataDir: dir, from: '4.12', to: '5.9' });
    });

    it('lists every entry it could not apply, with the reason', () => {
      assert.deepStrictEqual(
        map.stale.map(({ decl, reason }) => [decl, reason]),
        [
          ['packages/store/src/-private/record-arrays/identifier-array.ts#default', 'choice-not-in-to'],
          ['packages/store/src/-private/gone.ts#Gone', 'decl-not-in-from'],
          [decisions.entries[0].decl, 'duplicate'],
        ]
      );
    });

    it('treats the token of a stale decision as unresolved and still applies the others', () => {
      assert.deepStrictEqual(map.resolve('@ember-data/store/-private', 'IdentifierArray'), {
        action: 'report',
        reason: 'unresolved',
        lastIn: '5.0.1',
        goneIn: '5.6.0',
        links: map.resolve('@ember-data/store', 'normalizeModelName').links,
      });
      assert.strictEqual(map.resolve('@ember-data/adapter/error', 'errorsArrayToHash').removedIn, '#8550');
      assert.strictEqual(map.resolve('@ember-data/store', 'CacheHandler').action, 'rewrite');
    });

    it('finds none in the fixture data', () => {
      assert.deepStrictEqual(loadMap({ dataDir: FIXTURE, from: '4.12', to: '5.9' }).stale, []);
    });
  });

  describe('the data this plugin ships', () => {
    it('links only guide pages and headings that this repository has', () => {
      // A message of the rule ships with the plugin. A link to a page that is not in the tree of
      // the same commit is a dead link for each user of that release.
      const repo = path.join(__dirname, '../../..');
      const messages = JSON.parse(fs.readFileSync(path.join(SHIPPED, 'messages.json'), 'utf8'));
      const slug = (heading) =>
        heading
          .toLowerCase()
          .replace(/[^a-z0-9 -]/g, '')
          .trim()
          .replace(/[\s-]+/g, '-');
      const checked = [];
      for (const [id, link] of Object.entries(messages.links)) {
        const url = new URL(link.url);
        if (url.hostname !== 'warp-drive.io' || url.pathname.startsWith('/api/')) continue;
        const page = url.pathname.replace(/^\/|\/$/g, '');
        const file = [`${page}.md`, `${page}/index.md`].map((f) => path.join(repo, f)).find((f) => fs.existsSync(f));
        assert.ok(file, `${id}: ${link.url} names no page of this repository`);
        if (url.hash) {
          const headings = fs
            .readFileSync(file, 'utf8')
            .split('\n')
            .filter((line) => /^#{1,6} /.test(line))
            .map((line) => slug(line.replace(/^#+ /, '')));
          assert.ok(headings.includes(url.hash.slice(1)), `${id}: ${link.url} names no heading of ${page}`);
        }
        checked.push(id);
      }
      assert.deepStrictEqual(checked.sort(), ['configure-the-store', 'upgrade-guide']);
    });

    const shipped = fs.existsSync(path.join(SHIPPED, 'releases.json'));
    (shipped ? it : it.skip)('applies a judged removal of a 4.12.8 decision in a 5.5 app', () => {
      const decision = loadMap({ from: '5.5', to: '5.9' }).resolve('@ember-data/store/-private', 'peekCache');
      assert.strictEqual(decision.action, 'report');
      assert.strictEqual(decision.reason, 'removed');
      assert.strictEqual(decision.removedIn, '#10055');
      assert.strictEqual(decision.removedInUrl, 'https://github.com/warp-drive-data/warp-drive/pull/10055');
      assert.match(decision.explanation, /^peekCache\(identifier\) returned the per-identifier cache instance;/);
    });

    (shipped ? it : it.skip)('applies a judged choice of a 4.12.8 decision in a 5.5 app', () => {
      assert.deepStrictEqual(
        loadMap({ from: '5.5', to: '5.9' }).resolve('@ember-data/store/-private', 'isStableIdentifier'),
        {
          action: 'rewrite',
          to: { module: '@warp-drive/core/store/-private', export: 'isResourceKey' },
          reason: 'private-target',
        }
      );
    });

    (shipped ? it : it.skip)(
      'reports ember-data/-private Store, a rewrite before, as side-effect with ember-data/store as to',
      () => {
        const decision = loadMap({ from: '4.12', to: '5.9' }).resolve('ember-data/-private', 'Store');
        assert.strictEqual(decision.action, 'report');
        assert.strictEqual(decision.reason, 'side-effect');
        assert.deepStrictEqual(decision.to, { module: 'ember-data/store', export: 'default' });
        assert.match(decision.hint, /useLegacyStore/, 'the hint is the one of the module it would have moved to');
      }
    );

    (shipped ? it : it.skip)('gives the hint of ember-data/store that the to release can follow', () => {
      const hintAt = (to) => loadMap({ from: '4.12', to }).resolve('ember-data/store', 'default');
      const at59 = hintAt('5.9');
      const at56 = hintAt('5.6');
      assert.match(at59.hint, /useLegacyStore/);
      assert.deepStrictEqual(
        at59.links.map((link) => link.title),
        ['Configure the Store']
      );
      // @warp-drive/legacy does not exist at 5.6: the second hint applies
      assert.doesNotMatch(at56.hint, /useLegacyStore/);
      assert.deepStrictEqual(
        at56.links.map((link) => link.title),
        ['4.x to 5.x migration guide']
      );
    });

    (shipped ? it : it.skip)('loads every (from, to) pair without stale decisions', () => {
      const versions = listReleases();
      for (const [i, from] of versions.entries()) {
        for (const to of versions.slice(i)) {
          const map = loadMap({ from, to });
          assert.deepStrictEqual(map.stale, [], `stale decisions for ${from} -> ${to}`);
          assert.deepStrictEqual(map.resolve('lodash', 'debounce'), { action: 'keep' });
        }
      }
    });
  });
});
