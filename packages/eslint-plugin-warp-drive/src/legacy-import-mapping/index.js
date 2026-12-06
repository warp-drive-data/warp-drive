'use strict';

/**
 * Reads the mapping data this directory ships (written by `scripts/public-exports-mapping` in the
 * warp-drive repository, which checks it in CI) and answers, for an import written against one
 * release, what to do with it so that it works against another. It rebuilds the `to` surface
 * by applying the shipped diffs to the shipped baseline surface, once per `(from, to)`, and never
 * calls the network or a model. The stages and the ranking live in `./map-core.js`.
 */

const fs = require('fs');
const { createRequire } = require('module');
const path = require('path');

const core = require('./map-core.js');

/** The version `head` stands for: this plugin is released in lockstep with `@warp-drive/core`. */
const HEAD_VERSION = require('../../package.json').version;

/** The `code` of the error `loadMap` throws when a data directory holds no mapping data. */
const NO_DATA = 'ERR_WARP_DRIVE_NO_IMPORT_MAPPING_DATA';

/** @type {Map<string, import('./map-core.js').Dataset>} */
const datasets = new Map();
/** @type {Map<string, ReturnType<typeof core.createMap>>} */
const maps = new Map();
/** @type {Map<string, string | null>} */
const packageFiles = new Map();

/**
 * @param {string} file
 * @returns {any}
 */
function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/**
 * The parsed `*.json` files of a directory, by name; none when it does not exist.
 * @param {string} dir
 * @returns {any[]}
 */
function readJsonFiles(dir) {
  /** @type {string[]} */
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') return [];
    throw error;
  }
  return names
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => readJson(path.join(dir, name)));
}

/**
 * @param {string} dataDir
 */
function datasetFor(dataDir) {
  const dir = path.resolve(dataDir);
  let dataset = datasets.get(dir);
  if (!dataset) {
    const releasesFile = path.join(dir, 'releases.json');
    if (!fs.existsSync(releasesFile)) {
      const error = new Error(
        `No legacy import mapping data in ${dir}: it has no releases.json. The plugin ships the data in src/legacy-import-mapping; a custom dataDir needs the same files.`
      );
      Object.assign(error, { code: NO_DATA });
      throw error;
    }
    const releases = readJson(releasesFile);
    const messagesFile = path.join(dir, 'messages.json');
    dataset = core.createDataset({
      releases,
      surfaces: [readJson(path.join(dir, `surface.${releases.baseline}.json`))],
      diffs: readJsonFiles(path.join(dir, 'diffs')),
      decisions: readJsonFiles(path.join(dir, 'decisions')),
      preferences: readJson(path.join(dir, 'preferences.json')),
      messages: fs.existsSync(messagesFile) ? readJson(messagesFile) : undefined,
      headVersion: HEAD_VERSION,
    });
    datasets.set(dir, dataset);
  }
  return dataset;
}

/**
 * The `package.json` of `name` as Node finds it from `dir`, or `null`.
 *
 * `require.resolve('<name>/package.json')` alone is not enough: an `exports` map can send `./*`
 * to `./dist/*.js`, so that request resolves to a file that does not exist. When it fails, the
 * package directory is looked up along Node's own lookup paths.
 * @param {string} name
 * @param {string} dir
 * @returns {string | null}
 */
function packageJsonOf(name, dir) {
  const key = `${dir}\0${name}`;
  // An editor keeps this process for hours while the user installs and removes packages: a
  // path counts only while its file exists, and a miss is looked up again each time.
  const known = packageFiles.get(key);
  if (known && fs.existsSync(known)) return known;
  /** @type {string | null} */
  let found = null;
  try {
    found = require.resolve(`${name}/package.json`, { paths: [dir] });
    // Node remembers a path that it resolved once, also after the file is gone
    if (!fs.existsSync(found)) found = null;
  } catch {
    const lookup = createRequire(path.join(dir, 'package.json')).resolve.paths(name) || [];
    for (const modules of lookup) {
      const file = path.join(modules, ...name.split('/'), 'package.json');
      if (!fs.existsSync(file)) continue;
      found = file;
      break;
    }
  }
  // The real path, as `require.resolve` gives it. An install with a store of symlinks has the
  // dependencies of a package beside its real directory, not beside the link in the project.
  if (found) found = fs.realpathSync(found);
  if (found) packageFiles.set(key, found);
  else packageFiles.delete(key);
  return found;
}

/**
 * The version of `@warp-drive/core` installed for the project in `cwd`, or `null`. A project that
 * depends only on `ember-data` has the `@warp-drive/core` that `ember-data` brings.
 * @param {string} cwd
 * @returns {string | null}
 */
function installedCoreVersion(cwd) {
  let file = packageJsonOf('@warp-drive/core', cwd);
  if (!file) {
    const emberData = packageJsonOf('ember-data', cwd);
    if (emberData) file = packageJsonOf('@warp-drive/core', path.dirname(emberData));
  }
  return file ? readJson(file).version : null;
}

/**
 * Whether the project in `cwd` has its packages installed and `name` is not one of them.
 *
 * It answers `false` when `@warp-drive/core` is not installed either: then nothing shows what
 * the project has, and the caller must not conclude that a package is absent. A package that
 * `ember-data` brings counts as installed when `ember-data` is, because a classic build makes
 * the addons of an addon importable even where Node does not resolve them from the project.
 * @param {string} name
 * @param {string} [cwd]
 * @returns {boolean}
 */
function isMissingPackage(name, cwd = process.cwd()) {
  if (!packageJsonOf('@warp-drive/core', cwd)) return false;
  if (packageJsonOf(name, cwd)) return false;
  const emberData = name === 'ember-data' ? null : packageJsonOf('ember-data', cwd);
  return !(emberData && packageJsonOf(name, path.dirname(emberData)));
}

/**
 * The installed `@warp-drive/core` version's release, else the newest release.
 * @param {import('./map-core.js').Dataset} dataset
 * @param {string} cwd
 */
function defaultTo(dataset, cwd) {
  const installed = installedCoreVersion(cwd);
  if (installed) {
    try {
      return core.resolveVersion(dataset, installed);
    } catch {
      // an installed version the data does not cover falls back to the newest release
    }
  }
  const releases = dataset.versions.filter((version) => version !== 'head');
  return releases[releases.length - 1];
}

/**
 * The map from release `from` to release `to`.
 *
 * `from` defaults to the baseline release and `to` to the release of the installed
 * `@warp-drive/core` (looked up from `cwd`), else the newest release. Both accept a
 * full version, a `major.minor`, or `head`; a minor between two shipped releases means the older
 * one. When `to` is defaulted and older than `from`, the map is from `from` to `from`.
 * @param {{ from?: string, to?: string, dataDir?: string, cwd?: string }} [options]  `dataDir` defaults
 *   to the data this plugin ships, and `cwd` to `process.cwd()`. A lint rule passes the folder
 *   ESLint runs in, which is not always the folder of the process.
 */
function loadMap(options = {}) {
  const dataset = datasetFor(options.dataDir || __dirname);
  const from =
    options.from === undefined ? dataset.releases.baseline : core.resolveVersion(dataset, String(options.from));
  let to =
    options.to === undefined
      ? defaultTo(dataset, options.cwd || process.cwd())
      : core.resolveVersion(dataset, String(options.to));
  if (options.to === undefined && dataset.versions.indexOf(to) < dataset.versions.indexOf(from)) to = from;
  const key = `${path.resolve(options.dataDir || __dirname)}\0${from}\0${to}`;
  let map = maps.get(key);
  if (!map) {
    map = core.createMap(dataset, { from, to });
    maps.set(key, map);
  }
  return map;
}

/**
 * The versions a map can name, oldest first: every shipped release, then `head` when the data
 * reaches it.
 * @param {{ dataDir?: string }} [options]
 * @returns {string[]}
 */
function listReleases(options = {}) {
  return [...datasetFor(options.dataDir || __dirname).versions];
}

module.exports = { HEAD_VERSION, NO_DATA, isMissingPackage, listReleases, loadMap };
