'use strict';

/**
 * The stages and the ranking of the public exports mapping
 * (`scripts/public-exports-mapping/CONTRACT.md`, "Stages and ranking"). This file is the one
 * implementation: the plugin's reader (`./index.js`) requires it, and
 * `scripts/public-exports-mapping/map.mts` loads it through `createRequire`.
 *
 * Everything here works on JSON that is already parsed. Nothing reads files, calls the network
 * or depends on another package.
 */

/**
 * @typedef {{ kind: 'value' | 'type', decl: string, deprecated?: true }} ExportRecord
 * @typedef {{ package: string, entry?: string, forward: string | null, exports: Record<string, ExportRecord> }} ModuleRecord
 * @typedef {{ schema: 1, kind: 'surface', version: string, tag?: string | null, packages?: Record<string, unknown>, modules: Record<string, ModuleRecord> }} Surface
 * @typedef {{ added?: Record<string, any>, removed?: string[], changed?: Record<string, Record<string, unknown>> }} RecordChanges
 *   one group of changes to a map of records; a key that is absent has no entries
 * @typedef {{ schema: 1, kind: 'diff', from: string, to: string, packages?: RecordChanges, modules: RecordChanges, exports: Record<string, RecordChanges>, declarations: Record<string, string | null> }} Diff
 * @typedef {{ module: string, export: string }} Target
 * @typedef {{ decl: string, source?: Target, choice: Target | null, removedIn?: string, shim?: string, reason?: string }} DecisionEntry
 * @typedef {{ schema: 1, kind: 'decisions', from: string, to: string, entries: DecisionEntry[] }} DecisionsFile
 * @typedef {{ schema: 1, audience?: string, tieBreak?: string[], report?: Record<string, string>, ignorePackages?: string[] }} Preferences
 * @typedef {{ title: string, url: string }} Link
 * @typedef {Link & { before?: string }} LinkEntry  `before`: the link is for a `from` release older than this `major.minor`
 * @typedef {{ text: string, needs?: Target, links?: string[] }} Hint
 *   what to do about a module `preferences.report` names; `needs` limits the hint to a `to`
 *   release that exports that token, and the first hint that applies wins
 * @typedef {{ schema: 1, kind: 'messages', links: Record<string, LinkEntry>, reasons: Record<string, string[]>, hints?: Record<string, Hint[]>, pulls?: string }} Messages
 * @typedef {{ schema: 1, baseline: string, releases: string[] }} Releases
 * @typedef {{ module: string, export: string, kind: 'value' | 'type', decl: string, deprecated: boolean, package: string, shim: boolean }} Token
 * @typedef {{ action: 'keep' }
 *   | { action: 'rewrite', to: Target, reason?: 'private-target' }
 *   | { action: 'report', reason: string, to?: Target, removedIn?: string, removedInUrl?: string, explanation?: string, shim?: string, lastIn?: string, goneIn?: string, hint?: string, links?: Link[] }} Decision
 * @typedef {{ decl: string, source: Target | null, choice: Target | null, reason: 'decl-not-in-from' | 'choice-not-in-to' | 'unknown-to' | 'duplicate' }} StaleDecision
 */

/** Reasons a `preferences.report` entry or the decision procedure can report. */
const REPORT_REASONS = Object.freeze(['removed', 'unresolved', 'untracked', 'type-only', 'side-effect']);

const KEEP = Object.freeze({ action: 'keep' });

// ---------------------------------------------------------------------------------------------
// Modules and packages
// ---------------------------------------------------------------------------------------------

/**
 * The package a bare module specifier belongs to: the scope and name for a scoped package, else
 * the first segment.
 * @param {string} module
 * @returns {string}
 */
function packageOf(module) {
  const segments = module.split('/');
  return module.startsWith('@') ? segments.slice(0, 2).join('/') : segments[0];
}

/**
 * A module is public unless any path segment is `-private` or starts with `-`.
 * @param {string} module
 */
function isPublicModule(module) {
  return !module.split('/').some((segment) => segment.startsWith('-'));
}

/**
 * The old contract is the `ember-data` package and every `@ember-data/*` package.
 * @param {string} pkg
 */
function isOldContract(pkg) {
  return pkg === 'ember-data' || pkg.startsWith('@ember-data/');
}

/**
 * Whether a module with this `forward` is a shim: a bare specifier names another module that the
 * module only re-exports. A `null` forward, or a relative specifier (a file of the module's own
 * package), leaves the module a home of what it exports.
 * @param {string | null | undefined} forward
 */
function isShimForward(forward) {
  return typeof forward === 'string' && forward !== '' && !forward.startsWith('.') && !forward.startsWith('/');
}

/**
 * Path segments below the package: `@warp-drive/core` has none, `@warp-drive/core/store/-private`
 * has two. A scope is part of the package name, not a path segment.
 * @param {string} module
 * @param {string} [pkg]
 */
function pathSegments(module, pkg = packageOf(module)) {
  const base = module === pkg || module.startsWith(`${pkg}/`) ? pkg : packageOf(module);
  return module === base ? 0 : module.slice(base.length + 1).split('/').length;
}

// ---------------------------------------------------------------------------------------------
// Versions
// ---------------------------------------------------------------------------------------------

const VERSION = /^v?(\d+)\.(\d+)(?:\.\d+)?(?:[-+].*)?$/;

/**
 * `major.minor` of a version string (`5.10.0-alpha.13` is `5.10`), or `null` when it is not one.
 * @param {string} version
 * @returns {string | null}
 */
function minorOf(version) {
  const match = VERSION.exec(String(version));
  return match ? `${Number(match[1])}.${Number(match[2])}` : null;
}

/**
 * @param {string} a  a `major.minor`
 * @param {string} b  a `major.minor`
 */
function compareMinors(a, b) {
  const [aMajor, aMinor] = a.split('.').map(Number);
  const [bMajor, bMinor] = b.split('.').map(Number);
  return aMajor - bMajor || aMinor - bMinor;
}

// ---------------------------------------------------------------------------------------------
// Diffs
// ---------------------------------------------------------------------------------------------

/**
 * Attributes a record always carries. In a `changed` entry `null` means "absent in `b`" unless
 * the attribute is one of these, where `null` is the value itself (a module's `forward`).
 */
const ALWAYS = {
  package: new Set(['dir', 'modules']),
  module: new Set(['package', 'entry', 'forward']),
  export: new Set(['kind', 'decl']),
};

/**
 * @template T
 * @param {T} value
 * @returns {T}
 */
function clone(value) {
  return value === undefined ? value : JSON.parse(JSON.stringify(value));
}

/**
 * Applies one section of a diff to a map of records, in place.
 * @param {Record<string, any>} records
 * @param {RecordChanges | undefined} changes
 * @param {'package' | 'module' | 'export'} what
 * @param {string} where  for error messages
 */
function applyChanges(records, changes, what, where) {
  if (!changes) return;
  for (const name of changes.removed || []) {
    if (!Object.hasOwn(records, name)) throw new Error(`${where}: cannot remove ${what} ${name}, it does not exist`);
    delete records[name];
  }
  for (const [name, record] of Object.entries(changes.added || {})) {
    if (Object.hasOwn(records, name)) throw new Error(`${where}: cannot add ${what} ${name}, it exists`);
    records[name] = clone(record);
    if (what === 'module' && !records[name].exports) records[name].exports = {};
  }
  for (const [name, changed] of Object.entries(changes.changed || {})) {
    if (!Object.hasOwn(records, name)) throw new Error(`${where}: cannot change ${what} ${name}, it does not exist`);
    for (const [key, value] of Object.entries(changed)) {
      if (value === null && !ALWAYS[what].has(key)) delete records[name][key];
      else records[name][key] = clone(value);
    }
  }
}

/**
 * Rebuilds surface `b` from surface `a` and the diff from `a` to `b`. A diff is complete, so the
 * result equals `surfaces/<b>.json`. Throws when the diff does not apply.
 * @param {Surface} surface
 * @param {Diff} diff
 * @returns {Surface}
 */
function applyDiff(surface, diff) {
  const where = `diff ${diff.from}-${diff.to}`;
  if (diff.kind !== 'diff' || diff.from !== surface.version) {
    throw new Error(`${where}: does not apply to surface ${surface.version}`);
  }
  const next = clone(surface);
  next.version = diff.to;
  next.tag = diff.to === 'head' ? null : `v${diff.to}`;
  if (diff.packages) applyChanges((next.packages = next.packages || {}), diff.packages, 'package', where);
  applyChanges(next.modules, diff.modules, 'module', where);
  for (const [module, changes] of Object.entries(diff.exports || {})) {
    if (!Object.hasOwn(next.modules, module)) throw new Error(`${where}: exports of ${module}, a module it lacks`);
    applyChanges(next.modules[module].exports, changes, 'export', `${where} ${module}`);
  }
  return next;
}

// ---------------------------------------------------------------------------------------------
// Ranking
// ---------------------------------------------------------------------------------------------

/**
 * @param {string} a
 * @param {string} b
 */
function compareText(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The position of the first `preferences.tieBreak` entry whose package holds `module`: the module
 * is the entry or starts with it and `/`. A module no entry holds ranks after all of them.
 * @param {string} module
 * @param {Preferences} preferences
 */
function tieBreakRank(module, preferences) {
  const list = (preferences && preferences.tieBreak) || [];
  const index = list.findIndex((entry) => module === entry || module.startsWith(`${entry}/`));
  return index === -1 ? list.length : index;
}

/**
 * The ranking rules, 0 to 8 in order; the first that separates two candidates wins. `source` is
 * the token being mapped.
 * @type {ReadonlyArray<{ rule: number, name: string, compare: (a: Token, b: Token, source: Target, preferences: Preferences) => number }>}
 */
const RANKING = Object.freeze([
  { rule: 0, name: 'home', compare: (a, b) => Number(Boolean(a.shim)) - Number(Boolean(b.shim)) },
  { rule: 1, name: 'public', compare: (a, b) => Number(!isPublicModule(a.module)) - Number(!isPublicModule(b.module)) },
  { rule: 2, name: 'modern', compare: (a, b) => Number(isOldContract(a.package)) - Number(isOldContract(b.package)) },
  {
    rule: 3,
    name: 'fewer-segments',
    compare: (a, b) => pathSegments(a.module, a.package) - pathSegments(b.module, b.package),
  },
  { rule: 4, name: 'not-deprecated', compare: (a, b) => Number(a.deprecated) - Number(b.deprecated) },
  { rule: 5, name: 'value', compare: (a, b) => Number(a.kind !== 'value') - Number(b.kind !== 'value') },
  {
    rule: 6,
    name: 'same-name',
    compare: (a, b, source) => Number(a.export !== source.export) - Number(b.export !== source.export),
  },
  {
    rule: 7,
    name: 'tie-break',
    compare: (a, b, source, preferences) => tieBreakRank(a.module, preferences) - tieBreakRank(b.module, preferences),
  },
  {
    rule: 8,
    name: 'alphabetical',
    compare: (a, b) => compareText(a.module, b.module) || compareText(a.export, b.export),
  },
]);

/**
 * The first ranking rule that separates `a` and `b`, or `null` for the same token.
 * @param {Token} a
 * @param {Token} b
 * @param {Target} source
 * @param {Preferences} preferences
 * @returns {{ rule: number, name: string, order: number } | null}
 */
function separatingRule(a, b, source, preferences) {
  for (const { rule, name, compare } of RANKING) {
    const order = compare(a, b, source, preferences);
    if (order !== 0) return { rule, name, order: Math.sign(order) };
  }
  return null;
}

/**
 * Negative when `a` ranks before `b`.
 * @param {Token} a
 * @param {Token} b
 * @param {Target} source
 * @param {Preferences} preferences
 */
function compareCandidates(a, b, source, preferences) {
  const separated = separatingRule(a, b, source, preferences);
  return separated ? separated.order : 0;
}

/**
 * The last rule that can rank another candidate before the source token itself. When the source
 * token is a candidate and rules 0 to this one leave it tied with the best candidate, it stays.
 */
const SOURCE_TIE_RULE = 5;

/**
 * The candidates, best home first. The source token, when it is a candidate, comes first unless
 * a rule up to `SOURCE_TIE_RULE` ranks another candidate before it.
 * @param {Token[]} candidates
 * @param {Target} source
 * @param {Preferences} preferences
 * @returns {Token[]}
 */
function rankCandidates(candidates, source, preferences) {
  const ranked = [...candidates].sort((a, b) => compareCandidates(a, b, source, preferences));
  const index = ranked.findIndex((token) => token.module === source.module && token.export === source.export);
  if (index > 0) {
    const separated = separatingRule(ranked[0], ranked[index], source, preferences);
    if (!separated || separated.rule > SOURCE_TIE_RULE) ranked.unshift(...ranked.splice(index, 1));
  }
  return ranked;
}

// ---------------------------------------------------------------------------------------------
// Data sets
// ---------------------------------------------------------------------------------------------

/**
 * @param {any} files  an array of parsed files, or an object whose values are parsed files
 * @param {(file: any) => string} keyOf
 * @param {string} what
 * @returns {Map<string, any>}
 */
function indexFiles(files, keyOf, what) {
  /** @type {Map<string, any>} */
  const index = new Map();
  if (!files) return index;
  for (const file of Array.isArray(files) ? files : Object.values(files)) {
    const key = keyOf(file);
    if (index.has(key)) throw new Error(`two ${what} files for ${key}`);
    index.set(key, file);
  }
  return index;
}

/**
 * @param {Preferences | undefined} preferences
 * @returns {Preferences}
 */
function checkPreferences(preferences) {
  const result = preferences || { schema: 1 };
  for (const key of /** @type {const} */ (['tieBreak', 'ignorePackages'])) {
    const list = result[key];
    if (list !== undefined && (!Array.isArray(list) || list.some((entry) => typeof entry !== 'string'))) {
      throw new Error(`preferences.json: ${key} must be a list of package or module names`);
    }
  }
  for (const [module, reason] of Object.entries(result.report || {})) {
    if (!REPORT_REASONS.includes(reason)) {
      throw new Error(`preferences.json reports ${module} as "${reason}"; known reasons: ${REPORT_REASONS.join(', ')}`);
    }
  }
  return result;
}

/**
 * Everything a map needs, indexed once and shared by every map built from it.
 * @param {{
 *   releases: Releases,
 *   surfaces: Surface[] | Record<string, Surface>,
 *   diffs?: Diff[] | Record<string, Diff>,
 *   decisions?: DecisionsFile[] | Record<string, DecisionsFile>,
 *   preferences?: Preferences,
 *   messages?: Messages,
 *   headVersion?: string,
 * }} data  `surfaces` needs the baseline; later ones are rebuilt from the diffs when missing.
 *   `headVersion` is the version `head` stands for, so that its minor can be named.
 */
function createDataset(data) {
  const { releases } = data;
  if (!releases || !Array.isArray(releases.releases) || !releases.releases.includes(releases.baseline)) {
    throw new Error('releases.json must list the baseline among its releases');
  }
  const diffs = indexFiles(data.diffs, (diff) => `${diff.from}-${diff.to}`, 'diff');
  const surfaces = indexFiles(data.surfaces, (surface) => surface.version, 'surface');
  const versions = releases.releases.slice(releases.releases.indexOf(releases.baseline));
  const last = versions[versions.length - 1];
  if (diffs.has(`${last}-head`) || surfaces.has('head')) versions.push('head');
  return {
    releases,
    versions,
    surfaces,
    diffs,
    decisions: indexFiles(data.decisions, (file) => file.from, 'decisions'),
    preferences: checkPreferences(data.preferences),
    messages: data.messages,
    headMinor: data.headVersion ? minorOf(data.headVersion) : null,
    /** @type {Map<string, Surface>} */
    rebuilt: new Map(),
    /** @type {WeakMap<Surface, Map<string, Token[]>>} */
    indexes: new WeakMap(),
  };
}

/** @typedef {ReturnType<typeof createDataset>} Dataset */

/**
 * The version key a `from` or `to` option names: `head`, a release, or a `major.minor` (any patch
 * or prerelease of it). A minor between two releases means the older one, because a release is
 * listed only when it moved or removed an export. Throws for a version before the baseline,
 * after the newest version the data covers, or not a version at all.
 * @param {Dataset} dataset
 * @param {string} input
 * @returns {string}
 */
function resolveVersion(dataset, input) {
  const { versions, headMinor } = dataset;
  const releases = versions.filter((version) => version !== 'head');
  const hasHead = versions.includes('head');
  const shipped = `known: ${releases.map(minorOf).join(', ')}${hasHead && headMinor ? `, ${headMinor} (head)` : ''}`;
  if (input === 'head') {
    if (hasHead) return 'head';
    throw new Error(`no data for "head"; ${shipped}`);
  }
  if (releases.includes(input)) return input;
  const minor = minorOf(input);
  if (!minor) throw new Error(`"${input}" is not a version; ${shipped}`);
  const same = releases.find((version) => minorOf(version) === minor);
  if (same) return same;
  if (hasHead && headMinor === minor) return 'head';
  const newest = hasHead && headMinor ? headMinor : /** @type {string} */ (minorOf(releases[releases.length - 1]));
  const below = releases.filter((version) => compareMinors(/** @type {string} */ (minorOf(version)), minor) < 0);
  if (!below.length || compareMinors(minor, newest) > 0) throw new Error(`no data for ${input}; ${shipped}`);
  return below[below.length - 1];
}

/**
 * @param {Dataset} dataset
 * @param {string} from
 * @param {string} to
 * @returns {Diff[]}
 */
function diffsBetween(dataset, from, to) {
  const start = dataset.versions.indexOf(from);
  const end = dataset.versions.indexOf(to);
  if (start === -1 || end === -1) throw new Error(`unknown version ${start === -1 ? from : to}`);
  /** @type {Diff[]} */
  const result = [];
  for (let i = start; i < end; i++) {
    const key = `${dataset.versions[i]}-${dataset.versions[i + 1]}`;
    const diff = dataset.diffs.get(key);
    if (!diff) throw new Error(`missing diffs/${key}.json`);
    result.push(diff);
  }
  return result;
}

/**
 * The surface of `version`: the given one, else rebuilt from the one before it.
 * @param {Dataset} dataset
 * @param {string} version
 * @returns {Surface}
 */
function surfaceAt(dataset, version) {
  const given = dataset.surfaces.get(version);
  if (given) return given;
  const cached = dataset.rebuilt.get(version);
  if (cached) return cached;
  const index = dataset.versions.indexOf(version);
  if (index <= 0) throw new Error(`no surface for ${version}`);
  const previous = dataset.versions[index - 1];
  const surface = applyDiff(surfaceAt(dataset, previous), diffsBetween(dataset, previous, version)[0]);
  dataset.rebuilt.set(version, surface);
  return surface;
}

/**
 * Stage 1: follows declaration `decl` of surface `from` through the `declarations` of every
 * diff up to `to`, pair by pair. An id a diff does not list keeps its id. When a pair maps the id
 * to `null`, the id is looked up verbatim in the surfaces of the later versions up to `to`, in
 * order, and the chain resumes from the first that declares it: 4.12 carried backports that
 * 5.0.1 lacks and a later 5.x declares again under the same id. Only when none does is the
 * result `null`.
 * @param {Dataset} dataset
 * @param {string} decl
 * @param {string} from
 * @param {string} to
 * @returns {string | null}
 */
function followDeclaration(dataset, decl, from, to) {
  const { versions } = dataset;
  const end = versions.indexOf(to);
  let index = versions.indexOf(from);
  if (index === -1 || end === -1) throw new Error(`unknown version ${index === -1 ? from : to}`);
  let current = decl;
  while (index < end) {
    const [diff] = diffsBetween(dataset, versions[index], versions[index + 1]);
    const declarations = diff.declarations || {};
    const next = Object.hasOwn(declarations, current) ? declarations[current] : current;
    if (next !== null) {
      current = next;
      index++;
      continue;
    }
    let resumed = -1;
    for (let later = index + 1; later <= end; later++) {
      if (tokensByDecl(dataset, surfaceAt(dataset, versions[later])).has(current)) {
        resumed = later;
        break;
      }
    }
    if (resumed === -1) return null;
    index = resumed;
  }
  return current;
}

/**
 * Where the export of declaration `decl` of surface `from` ends on the way to `to`: the last
 * version whose surface still exports it (followed the way `followDeclaration` does) and the
 * version after that one. Null when `to` itself exports it.
 * @param {Dataset} dataset
 * @param {string} decl
 * @param {string} from
 * @param {string} to
 * @returns {{ lastIn: string, goneIn: string } | null}
 */
function lastExport(dataset, decl, from, to) {
  const { versions } = dataset;
  const start = versions.indexOf(from);
  const end = versions.indexOf(to);
  let last = start;
  for (let index = start + 1; index <= end; index++) {
    const id = followDeclaration(dataset, decl, from, versions[index]);
    if (id !== null && tokensByDecl(dataset, surfaceAt(dataset, versions[index])).has(id)) last = index;
  }
  return last < end ? { lastIn: versions[last], goneIn: versions[last + 1] } : null;
}

/**
 * Every token of a surface, by declaration id.
 * @param {Dataset} dataset
 * @param {Surface} surface
 * @returns {Map<string, Token[]>}
 */
function tokensByDecl(dataset, surface) {
  let index = dataset.indexes.get(surface);
  if (!index) {
    index = new Map();
    for (const [module, record] of Object.entries(surface.modules)) {
      const pkg = record.package || packageOf(module);
      for (const [name, exported] of Object.entries(record.exports || {})) {
        /** @type {Token} */
        const token = {
          module,
          export: name,
          kind: exported.kind,
          decl: exported.decl,
          deprecated: exported.deprecated === true,
          package: pkg,
          shim: isShimForward(record.forward),
        };
        const list = index.get(exported.decl);
        if (list) list.push(token);
        else index.set(exported.decl, [token]);
      }
    }
    dataset.indexes.set(surface, index);
  }
  return index;
}

/**
 * @param {Surface} surface
 * @param {Target} target
 */
function exportOf(surface, target) {
  const record = moduleOf(surface, target.module);
  return record && Object.hasOwn(record.exports, target.export) ? record.exports[target.export] : undefined;
}

/**
 * The record of `module` in `surface`. An import source is any text, also `constructor` or
 * `__proto__`, so the lookup reads own properties only.
 * @param {Surface} surface
 * @param {string} module
 */
function moduleOf(surface, module) {
  return Object.hasOwn(surface.modules, module) ? surface.modules[module] : undefined;
}

/**
 * The entries of `decisions/<from>.json` that cannot be applied: a `decl` the `from` surface does
 * not declare, a `choice` the `to` surface does not export, a `to` the data does not cover, or a
 * second entry for one `decl`.
 * @param {Dataset} dataset
 * @param {DecisionsFile} file
 * @returns {StaleDecision[]}
 */
function staleDecisions(dataset, file) {
  const fromDecls = tokensByDecl(dataset, surfaceAt(dataset, file.from));
  /** @type {Surface | null} */
  let toSurface;
  try {
    toSurface = dataset.versions.includes(file.to) ? surfaceAt(dataset, file.to) : null;
  } catch {
    toSurface = null;
  }
  /** @type {StaleDecision[]} */
  const stale = [];
  const seen = new Set();
  for (const entry of file.entries || []) {
    const base = { decl: entry.decl, source: entry.source || null, choice: entry.choice || null };
    if (seen.has(entry.decl)) stale.push({ ...base, reason: 'duplicate' });
    else if (!fromDecls.has(entry.decl)) stale.push({ ...base, reason: 'decl-not-in-from' });
    else if (entry.choice && !toSurface) stale.push({ ...base, reason: 'unknown-to' });
    else if (entry.choice && toSurface && !exportOf(toSurface, entry.choice)) {
      stale.push({ ...base, reason: 'choice-not-in-to' });
    }
    seen.add(entry.decl);
  }
  return stale;
}

// ---------------------------------------------------------------------------------------------
// Maps
// ---------------------------------------------------------------------------------------------

/**
 * @param {Decision} decision
 * @returns {Decision}
 */
function freeze(decision) {
  if ('to' in decision && decision.to) Object.freeze(decision.to);
  if ('links' in decision && decision.links) Object.freeze(decision.links);
  return Object.freeze(decision);
}

/**
 * The map from release `from` to release `to`: for every import written against `from`, what to
 * do with it so that it works against `to`.
 * @param {Dataset} dataset
 * @param {{ from: string, to: string }} pair  version keys, as `resolveVersion` returns them
 */
function createMap(dataset, { from, to }) {
  const fromIndex = dataset.versions.indexOf(from);
  const toIndex = dataset.versions.indexOf(to);
  if (fromIndex === -1) throw new Error(`unknown from-version ${from}`);
  if (toIndex === -1) throw new Error(`unknown to-version ${to}`);
  if (fromIndex > toIndex) throw new Error(`from ${from} is newer than to ${to}`);

  const { preferences } = dataset;
  const reported = preferences.report || {};
  const ignoredPackages = new Set(preferences.ignorePackages || []);
  const fromSurface = surfaceAt(dataset, from);
  const toSurface = surfaceAt(dataset, to);
  const toTokens = tokensByDecl(dataset, toSurface);
  const decisionsFile = dataset.decisions.get(from);

  /**
   * Stage 2: the tokens of the `to` surface that declare `decl`. A token of a package
   * `preferences.ignorePackages` names is dropped before ranking, so the tooling and umbrella
   * packages never become a rewrite target.
   * @param {string} decl
   * @returns {Token[]}
   */
  function homesOf(decl) {
    return (toTokens.get(decl) || []).filter((token) => !ignoredPackages.has(token.package));
  }

  /** @type {Map<string, string | null>} */
  const followed = new Map();
  /** @param {string} decl */
  function follow(decl) {
    if (!followed.has(decl)) followed.set(decl, followDeclaration(dataset, decl, from, to));
    return /** @type {string | null} */ (followed.get(decl));
  }

  /** @type {StaleDecision[] | undefined} */
  let stale;
  /** @type {Map<string, { entry: DecisionEntry, file: DecisionsFile }> | undefined} */
  let decisionByDecl;
  /**
   * The judged decisions that apply to a declaration of the `from` surface, by its id there. A
   * decision travels with its declaration: the file of `from` comes first, then the file of each
   * earlier release, nearest first, for every entry whose declaration the diffs follow into the
   * `from` surface. So one decision for a 4.12 declaration also answers for the same declaration
   * in a 5.5 app.
   */
  function decisionIndex() {
    if (!decisionByDecl) {
      decisionByDecl = new Map();
      stale = decisionsFile ? staleDecisions(dataset, decisionsFile) : [];
      for (let index = fromIndex; index >= 0; index--) {
        const file = dataset.decisions.get(dataset.versions[index]);
        if (!file) continue;
        const problems = index === fromIndex ? stale : staleDecisions(dataset, file);
        const unusable = new Set(problems.filter((s) => s.reason !== 'duplicate').map((s) => s.decl));
        for (const entry of file.entries || []) {
          if (unusable.has(entry.decl)) continue;
          const decl = index === fromIndex ? entry.decl : followDeclaration(dataset, entry.decl, file.from, from);
          if (decl !== null && !decisionByDecl.has(decl)) decisionByDecl.set(decl, { entry, file });
        }
      }
    }
    return decisionByDecl;
  }

  /** @type {Map<string, string[]> | undefined} */
  let backwards;
  /**
   * The declarations of the `to` surface that continue as `decl` in a later version.
   * @param {string} decl  an id in the surface of `later`
   * @param {string} later
   */
  function predecessorsOf(decl, later) {
    if (!backwards) {
      backwards = new Map();
      for (const id of toTokens.keys()) {
        const next = followDeclaration(dataset, id, to, later);
        if (next === null) continue;
        const list = backwards.get(next);
        if (list) list.push(id);
        else backwards.set(next, [id]);
      }
    }
    return backwards.get(decl) || [];
  }

  /**
   * Stage 3: the candidates a judged decision gives for `entry.decl` in the `to` surface. The
   * choice names a token of the decision's own `to`; for a map with another `to`, the choice's
   * declaration is followed forward or backward through the diffs, and the choice itself is
   * preferred when it is among the result.
   * @param {DecisionEntry} entry
   * @param {DecisionsFile} file  the file `entry` comes from
   * @param {Target} source
   * @returns {Token[]}
   */
  function decisionCandidates(entry, file, source) {
    const choice = /** @type {Target} */ (entry.choice);
    const decidedTo = file.to;
    if (decidedTo === to) {
      const record = toSurface.modules[choice.module];
      const exported = /** @type {ExportRecord} */ (exportOf(toSurface, choice));
      /** @type {Token} */
      const chosen = {
        ...choice,
        kind: exported.kind,
        decl: exported.decl,
        deprecated: exported.deprecated === true,
        package: record.package || packageOf(choice.module),
        shim: isShimForward(record.forward),
      };
      return ignoredPackages.has(chosen.package) ? [] : [chosen];
    }
    const decided = /** @type {ExportRecord} */ (exportOf(surfaceAt(dataset, decidedTo), choice));
    /** @type {string[]} */
    let decls;
    if (dataset.versions.indexOf(decidedTo) < toIndex) {
      const next = followDeclaration(dataset, decided.decl, decidedTo, to);
      decls = next === null ? [] : [next];
    } else {
      decls = predecessorsOf(decided.decl, decidedTo);
    }
    const candidates = decls.flatMap(homesOf);
    const exact = candidates.find((token) => token.module === choice.module && token.export === choice.export);
    const rest = rankCandidates(
      candidates.filter((token) => token !== exact),
      source,
      preferences
    );
    return exact ? [exact, ...rest] : rest;
  }

  /**
   * @typedef {{ via: 'declarations' | 'decision' | 'name' | null, target: string | null, candidates: Token[], entry?: DecisionEntry }} Resolution
   * @type {Map<string, Resolution>}
   */
  const resolutions = new Map();
  /**
   * Stages 1 to 4 for one token of the `from` surface.
   * @param {string} module
   * @param {string} name
   * @returns {Resolution}
   */
  function resolveToken(module, name) {
    const key = `${module}\0${name}`;
    let resolution = resolutions.get(key);
    if (resolution) return resolution;
    const source = { module, export: name };
    const { decl } = fromSurface.modules[module].exports[name];
    const target = follow(decl);
    const found = target === null ? [] : homesOf(target);
    if (found.length) {
      resolution = { via: 'declarations', target, candidates: rankCandidates(found, source, preferences) };
    } else {
      const decided = decisionIndex().get(decl);
      const entry = decided && decided.entry;
      if (entry && entry.choice === null) resolution = { via: 'decision', target, candidates: [], entry };
      else if (decided && entry) {
        const candidates = decisionCandidates(entry, decided.file, source);
        resolution = candidates.length
          ? { via: 'decision', target, candidates, entry }
          : { via: null, target, candidates: [] };
      } else {
        resolution = { via: null, target, candidates: [] };
      }
      // Stage 4: git lost the declaration and no decision names what continues it, but the same
      // module still exports the same name in `to`. That export continues it: an import of it
      // resolves as written, and its declaration says where its other homes are.
      if (resolution.via === null) {
        const same = exportOf(toSurface, source);
        const homes = same ? homesOf(same.decl) : [];
        if (homes.length) {
          resolution = { via: 'name', target: same.decl, candidates: rankCandidates(homes, source, preferences) };
        }
      }
    }
    resolutions.set(key, resolution);
    return resolution;
  }

  /**
   * @param {string} reason
   * @param {string[]} [chosen]  link ids that replace the ones `messages.json` lists for the reason
   * @returns {Link[] | undefined}
   */
  function linksFor(reason, chosen) {
    const { messages } = dataset;
    const ids = chosen || (messages && messages.reasons && messages.reasons[reason]);
    if (!messages || !ids || !ids.length) return undefined;
    const fromMinor = from === 'head' ? null : minorOf(from);
    const links = [];
    for (const id of ids) {
      const link = messages.links[id];
      if (!link) throw new Error(`messages.json names an unknown link "${id}" for ${reason}`);
      // a guide for one upgrade path says nothing to an app that starts after it
      if (link.before && (fromMinor === null || compareMinors(fromMinor, link.before) >= 0)) continue;
      links.push(Object.freeze({ title: link.title, url: link.url }));
    }
    return links.length ? links : undefined;
  }

  /**
   * The hint `messages.json` gives for a module `preferences.report` names: the first one that
   * needs nothing, or whose `needs` token the `to` surface exports.
   * @param {string} module
   * @returns {Hint | undefined}
   */
  function hintFor(module) {
    const { messages } = dataset;
    const hints = messages && messages.hints && Object.hasOwn(messages.hints, module) ? messages.hints[module] : [];
    return hints.find((hint) => !hint.needs || exportOf(toSurface, hint.needs));
  }

  /**
   * @param {string} reason
   * @param {{ to?: Target, removedIn?: string, shim?: string, explanation?: string, lastIn?: string, goneIn?: string, module?: string }} [extra]
   *   `module` is the module `preferences.report` names, for its hint
   * @returns {Decision}
   */
  function report(reason, extra = {}) {
    /** @type {any} */
    const decision = { action: 'report', reason };
    if (extra.to) decision.to = { module: extra.to.module, export: extra.to.export };
    if (extra.removedIn) {
      decision.removedIn = extra.removedIn;
      const pulls = dataset.messages && dataset.messages.pulls;
      if (pulls && /^#\d+$/u.test(extra.removedIn)) decision.removedInUrl = `${pulls}${extra.removedIn.slice(1)}`;
    }
    if (extra.explanation) decision.explanation = extra.explanation;
    if (extra.shim) decision.shim = extra.shim;
    if (extra.lastIn && extra.goneIn) {
      decision.lastIn = extra.lastIn;
      decision.goneIn = extra.goneIn;
    }
    const hint = extra.module ? hintFor(extra.module) : undefined;
    if (hint) decision.hint = hint.text;
    const links = hint && hint.links ? linksFor(reason, hint.links) : linksFor(reason);
    if (links) decision.links = links;
    return freeze(decision);
  }

  /**
   * The report for an import that lands in a module `preferences.report` names: the reason that
   * module has, with the place the import would have moved to when that is another module.
   * @param {string} module  the reported module
   * @param {Target} [to]
   * @returns {Decision}
   */
  function reportModule(module, to) {
    return report(reported[module], { module, ...(to ? { to } : {}) });
  }

  /**
   * @param {Target} target
   * @returns {Decision}
   */
  function rewrite(target) {
    /** @type {any} */
    const decision = { action: 'rewrite', to: { module: target.module, export: target.export } };
    if (!isPublicModule(target.module)) decision.reason = 'private-target';
    return freeze(decision);
  }

  /**
   * The module `module` only re-exports at `to`, when it is a shim there.
   * @param {string} module
   * @returns {string | null}
   */
  function shimTarget(module) {
    const after = moduleOf(toSurface, module);
    return after && isShimForward(after.forward) ? /** @type {string} */ (after.forward) : null;
  }

  /** @type {Map<string, boolean>} */
  const facades = new Map();
  /**
   * Whether `module` is a facade at `to`: a module of a modern package that only re-exports a
   * module of another package, and that no release of the data has as a module with its own
   * exports. `@warp-drive/core/build-config/deprecations` is one.
   *
   * A compatibility shim once held its exports, and its imports move to the module that holds
   * them now. A facade never held them: its package offers it as an entry point, so that a
   * project does not need the other package as a dependency of its own. Its imports stay.
   * @param {string} module
   */
  function isFacade(module) {
    let known = facades.get(module);
    if (known === undefined) {
      const target = shimTarget(module);
      const record = moduleOf(toSurface, module);
      const pkg = record ? record.package || packageOf(module) : '';
      known =
        target !== null &&
        packageOf(target) !== pkg &&
        !isOldContract(pkg) &&
        dataset.versions.every((version) => {
          const then = moduleOf(surfaceAt(dataset, version), module);
          return !then || isShimForward(then.forward);
        });
      facades.set(module, known);
    }
    return known;
  }

  /**
   * Whether an import of the facade `module` stays as written: `to` has the name there, and the
   * name did not turn from a value into a type since `from`.
   * @param {string} module
   * @param {string} name
   */
  function staysInFacade(module, name) {
    if (name === '*') return true;
    const now = exportOf(toSurface, { module, export: name });
    const then = exportOf(fromSurface, { module, export: name });
    return Boolean(now) && !(then && then.kind === 'value' && /** @type {ExportRecord} */ (now).kind === 'type');
  }

  /**
   * Whether `module` of the `from` surface belongs to a package `preferences.ignorePackages` names.
   * @param {string} module
   */
  function isIgnored(module) {
    const record = moduleOf(fromSurface, module);
    return Boolean(record) && ignoredPackages.has(record.package || packageOf(module));
  }

  /** @type {Map<string, ReturnType<typeof createMap>>} */
  const laterMaps = new Map();
  /**
   * The decision for an import that `from` does not have: the module is new after `from`, or it
   * did not export the name then. Such an import is code of a later release.
   *
   * When a modern module holds the export in `to`, the import is written for `to` already, as the
   * fix of this rule writes it, and it stays. Else it is read as code of the first release after
   * `from`, up to `to`, that has it, and the map from that release decides. So a project that
   * leaves `from` at its default gets the answer of its own release for each legacy import that
   * is newer than the default. A name that first was a value and is only a type in `to` does not
   * stay either: that map reports the value import and decides the type import.
   *
   * A name that no release has stays without a report when the module is new after `from` and
   * modern in `to`, because the project can be newer than the data.
   *
   * For a module that is new after `from`, the first release that has the module decides, also
   * when the name came later or never: that map looks again from its own release, and it reports
   * a name that no release has.
   * @param {string} module
   * @param {string} name  an export name, `default`, or `*` for the module as a whole
   * @param {boolean} typeOnly
   * @param {boolean} newModule  whether `from` lacks the module, not only the name
   * @returns {Decision | null}  null when no release after `from`, up to `to`, has it
   */
  function decideLater(module, name, typeOnly, newModule) {
    const exportIn = (/** @type {Surface} */ surface) =>
      name === '*' ? moduleOf(surface, module) : exportOf(surface, { module, export: name });
    /** @type {string | null} */
    let reader = null;
    /** @type {ExportRecord | null} */
    let first = null;
    for (let index = fromIndex + 1; index <= toIndex && !first; index++) {
      const surface = surfaceAt(dataset, dataset.versions[index]);
      const found = exportIn(surface);
      if (!reader && (newModule ? moduleOf(surface, module) : found)) reader = dataset.versions[index];
      if (found && name !== '*') first = /** @type {ExportRecord} */ (found);
      else if (found) break;
    }
    if (!reader) return null;
    const modern = moduleOf(toSurface, module) && (!shimTarget(module) || isFacade(module)) && !legacyPackageOf(module);
    const now = exportIn(toSurface);
    if (modern && now) {
      // A value that is only a type in `to` does not stay, also for a type import: the later
      // map moves the type import to the home of the type, as the report of the value says.
      const becameType = first && first.kind === 'value' && /** @type {ExportRecord} */ (now).kind === 'type';
      if (!becameType) return KEEP;
    }
    // A name that no release has, in a modern module that is new after `from`: the project can be
    // on a release that is newer than the data, so this is no finding.
    if (modern && newModule && !first && name !== '*') return KEEP;
    let later = laterMaps.get(reader);
    if (!later) {
      later = createMap(dataset, { from: reader, to });
      laterMaps.set(reader, later);
    }
    return later.resolve(module, name, { typeOnly });
  }

  /**
   * The decision for one named or default import (CONTRACT.md, the decision for an import).
   * @param {string} module
   * @param {string} name
   * @param {boolean} typeOnly
   * @returns {Decision}
   */
  function decideName(module, name, typeOnly) {
    const record = fromSurface.modules[module];
    const exported = Object.hasOwn(record.exports, name) ? record.exports[name] : undefined;
    if (!exported) return decideLater(module, name, typeOnly, false) || report('untracked');
    const { candidates, entry } = resolveToken(module, name);
    if (!candidates.length) {
      // A decision says nothing continues the export. Without one, nobody has judged it: the
      // export has no successor on record, which is not the same as having none.
      if (entry) {
        return report('removed', { removedIn: entry.removedIn, shim: entry.shim, explanation: entry.reason });
      }
      return report('unresolved', lastExport(dataset, exported.decl, from, to) || {});
    }
    // A value import must land on a value. When the best home is only a type and another home
    // still exports the value, that home is the one a value import can use.
    const needsValue = !typeOnly && exported.kind === 'value';
    const winner = (needsValue && candidates.find((candidate) => candidate.kind === 'value')) || candidates[0];
    // A fix must not move an import into a module that is itself reported and never moved.
    if (Object.hasOwn(reported, winner.module)) return reportModule(winner.module, winner);
    // A value import of something that was a value and is only a type now would break at runtime,
    // also when the type kept the module and the name.
    if (needsValue && winner.kind === 'type') return report('type-only', { to: winner });
    if (winner.module === module && winner.export === name) return KEEP;
    return rewrite(winner);
  }

  /**
   * A namespace import, or a side-effect import, depends on the module as a whole. It follows
   * the module a shim at `to` re-exports, or a move that takes every export of the module to one
   * other module under the same names; else it stays when the module still exists.
   * @param {string} module
   * @param {boolean} typeOnly
   * @returns {Decision}
   */
  function decideModule(module, typeOnly) {
    const after = moduleOf(toSurface, module);
    const forward = shimTarget(module);
    if (forward) {
      const target = { module: forward, export: '*' };
      return Object.hasOwn(reported, forward) ? reportModule(forward, target) : rewrite(target);
    }
    const names = Object.keys(fromSurface.modules[module].exports);
    /** @type {string | null} */
    let common = null;
    for (const name of names) {
      const decision = decideName(module, name, typeOnly);
      // a name that would land in a reported module carries that place as `to`
      const lands =
        decision.action === 'rewrite' ||
        (decision.action === 'report' && decision.to && Object.hasOwn(reported, decision.to.module));
      if (!lands || decision.to.export !== name) {
        common = null;
        break;
      }
      if (common !== null && common !== decision.to.module) {
        common = null;
        break;
      }
      common = decision.to.module;
    }
    if (common !== null) {
      const target = { module: common, export: '*' };
      return Object.hasOwn(reported, common) ? reportModule(common, target) : rewrite(target);
    }
    return after ? KEEP : report('removed');
  }

  /** @type {Map<string, Decision>} */
  const decisions = new Map();
  /**
   * What to do with an import of `name` from `module`, written against `from`. `name` is an
   * export name, `default`, or `*` for a namespace or side-effect import.
   * @param {string} module
   * @param {string} name
   * @param {{ typeOnly?: boolean }} [options]
   * @returns {Decision}
   */
  function resolve(module, name, options) {
    const typeOnly = Boolean(options && options.typeOnly);
    const key = `${typeOnly ? 'type' : 'value'}\0${module}\0${name}`;
    let decision = decisions.get(key);
    if (!decision) {
      if (!Object.hasOwn(fromSurface.modules, module)) decision = decideLater(module, name, typeOnly, true) || KEEP;
      else if (isIgnored(module)) decision = KEEP;
      else if (Object.hasOwn(reported, module)) decision = reportModule(module);
      else if (isFacade(module) && staysInFacade(module, name)) decision = KEEP;
      else if (name === '*') decision = decideModule(module, typeOnly);
      else decision = decideName(module, name, typeOnly);
      decisions.set(key, decision);
    }
    return decision;
  }

  /**
   * @param {Token} token
   */
  function brief(token) {
    return { module: token.module, export: token.export, kind: token.kind };
  }

  /** @type {any[] | undefined} */
  let tokens;
  /** Every token of the `from` surface with its stages and its decision, by module and name. */
  function listTokens() {
    if (!tokens) {
      tokens = [];
      for (const module of Object.keys(fromSurface.modules).sort(compareText)) {
        const record = fromSurface.modules[module];
        for (const name of Object.keys(record.exports).sort(compareText)) {
          const { kind, decl } = record.exports[name];
          const resolution = resolveToken(module, name);
          const decision = resolve(module, name, { typeOnly: false });
          const typeOnlyDecision = resolve(module, name, { typeOnly: true });
          tokens.push({
            module,
            export: name,
            kind,
            decl,
            target: resolution.target,
            via: resolution.via,
            candidates: resolution.candidates.map(brief),
            decision,
            ...(JSON.stringify(typeOnlyDecision) === JSON.stringify(decision) ? {} : { typeOnlyDecision }),
          });
        }
      }
    }
    return tokens;
  }

  /**
   * The old-contract package (`ember-data` or `@ember-data/*`) that owns `module` in the `to`
   * release, or `null`. An import that stays in, or moves into, such a module works only while
   * that package is installed.
   * @param {string} module
   * @returns {string | null}
   */
  function legacyPackageOf(module) {
    const record = moduleOf(toSurface, module);
    return record && isOldContract(record.package) && !ignoredPackages.has(record.package) ? record.package : null;
  }

  /**
   * The export names of `module` in the release that `resolve` reads its imports as: `from`, or
   * the first release after `from`, up to `to`, that has the module. None when no release of
   * that range has it.
   * @param {string} module
   * @returns {string[]}
   */
  function exportNamesOf(module) {
    for (let index = fromIndex; index <= toIndex; index++) {
      const record = moduleOf(surfaceAt(dataset, dataset.versions[index]), module);
      if (record) return Object.keys(record.exports).sort(compareText);
    }
    return [];
  }

  return {
    from,
    to,
    resolve,
    exportNamesOf,
    legacyPackageOf,
    /** Entries of `decisions/<from>.json` that were not applied, and why. */
    get stale() {
      decisionIndex();
      return /** @type {StaleDecision[]} */ (stale);
    },
    /** Every token of the `from` surface with how it resolved and the decision for it. */
    get tokens() {
      return listTokens();
    },
    /**
     * Tokens that no declaration chain and no decision resolves, for the judge. Tokens of a
     * module `preferences.report` names are left out, since they are reported whatever they map
     * to, and so are tokens of a package `preferences.ignorePackages` names.
     */
    get residue() {
      return listTokens()
        .filter(
          (token) =>
            (token.via === null || token.via === 'name') &&
            !Object.hasOwn(reported, token.module) &&
            !isIgnored(token.module)
        )
        .map(({ module, export: name, kind, decl, target }) => ({ module, export: name, kind, decl, target }));
    },
  };
}

/**
 * `createDataset` and `createMap` in one call, for one `(from, to)`; `from` and `to` may be any
 * form `resolveVersion` accepts.
 * @param {Parameters<typeof createDataset>[0] & { from: string, to: string }} data
 */
function buildMap(data) {
  const dataset = createDataset(data);
  return createMap(dataset, { from: resolveVersion(dataset, data.from), to: resolveVersion(dataset, data.to) });
}

module.exports = {
  REPORT_REASONS,
  RANKING,
  SOURCE_TIE_RULE,
  applyDiff,
  buildMap,
  compareCandidates,
  createDataset,
  createMap,
  diffsBetween,
  followDeclaration,
  isOldContract,
  isPublicModule,
  isShimForward,
  minorOf,
  packageOf,
  pathSegments,
  rankCandidates,
  resolveVersion,
  separatingRule,
  staleDecisions,
  surfaceAt,
};
