/** An export of a module: `export` is the exported name, `default` included, or `*` for the whole module. */
export interface Target {
  module: string;
  export: string;
}

/** A page a report points to, from the shipped `messages.json`. */
export interface Link {
  title: string;
  url: string;
}

/**
 * What to do with one imported name so that the import works against the map's `to` release.
 *
 * - `rewrite`: import `to.export` from `to.module` instead. `reason: 'private-target'` means
 *   `to.module` is private (a path segment starts with `-`).
 * - `report`: leave the import as written and tell the user why.
 *   - `removed`: a judged decision says that nothing in `to` continues the export.
 *     `explanation` is the judge's reason, `removedIn` the pull request that removed it,
 *     `removedInUrl` its address, and `shim` the smallest code that restores it, drafted from
 *     the removing commit for a person to trim.
 *   - `unresolved`: nothing in `to` continues the export, and no decision says why. `lastIn` is
 *     the last release that exports it and `goneIn` the release after that one.
 *   - `untracked`: no release from `from` to `to` exports the name from the module.
 *   - `type-only`: a value import of a value that is only a type in `to`; `to` names that type.
 *   - `side-effect`: the import is in, or would move into, a module that `preferences.json`
 *     reports as a whole, because importing it also sets things up. `to` is set when the import
 *     comes from another module and names where it would move. `hint` says what to do instead.
 * - `keep`: nothing to do. The export did not move, no release has the module, or the import is
 *   written for `to` already.
 *
 * An import that `from` lacks, because the module or the name is newer, is read as code of the
 * first later release, up to `to`, that has it. The map from that release decides.
 */
export type Decision =
  | { action: 'rewrite'; to: Target; reason?: 'private-target' }
  | {
      action: 'report';
      reason: 'removed';
      removedIn?: string;
      removedInUrl?: string;
      explanation?: string;
      shim?: string;
      links?: readonly Link[];
    }
  | { action: 'report'; reason: 'unresolved'; lastIn?: string; goneIn?: string; links?: readonly Link[] }
  | { action: 'report'; reason: 'untracked'; links?: readonly Link[] }
  | { action: 'report'; reason: 'type-only'; to: Target; links?: readonly Link[] }
  | { action: 'report'; reason: 'side-effect'; to?: Target; hint?: string; links?: readonly Link[] }
  | { action: 'keep' };

/** An entry of `decisions/<from>.json` the map did not apply, and why. */
export interface StaleDecision {
  decl: string;
  source: Target | null;
  choice: Target | null;
  reason: 'decl-not-in-from' | 'choice-not-in-to' | 'unknown-to' | 'duplicate';
}

export interface ExportMap {
  /** The `from` release, as a full version. */
  readonly from: string;
  /** The `to` release, as a full version or `head`. */
  readonly to: string;
  /** Judged decisions for `from` that could not be applied. */
  readonly stale: readonly StaleDecision[];
  /**
   * `name` is an export name, `"default"`, or `"*"` for a namespace or side-effect import.
   * `typeOnly` is true for an `import type` declaration or an inline `type` specifier.
   */
  resolve(module: string, name: string, options?: { typeOnly?: boolean }): Decision;
  /**
   * The export names of `module` in the release that `resolve` reads its imports as: `from`, or
   * the first release after `from`, up to `to`, that has the module. Empty when no release of
   * that range has it.
   */
  exportNamesOf(module: string): string[];
  /**
   * The old-contract package (`ember-data` or `@ember-data/*`) that owns `module` in the `to`
   * release, or `null`. An import that stays in, or moves into, such a module works only while
   * that package is installed.
   */
  legacyPackageOf(module: string): string | null;
}

export interface LoadMapOptions {
  /** The release the imports were written against. Defaults to the baseline release. */
  from?: string;
  /**
   * The release to map them to. Defaults to the installed `@warp-drive/core` version's release,
   * else the newest release.
   */
  to?: string;
  /** Where the mapping data lives. Defaults to the data this plugin ships. */
  dataDir?: string;
  /**
   * The folder to look for the installed `@warp-drive/core` in, for the default `to`. Defaults
   * to the working directory. A lint rule passes the folder that ESLint runs in.
   */
  cwd?: string;
}

/**
 * The map from `from` to `to`. Both accept a full version (`5.9.1`), a `major.minor` (`5.9`) or
 * `head`; a minor between two shipped releases means the older one. Maps are cached per
 * `(dataDir, from, to)`. Throws for a version the data does not cover, and with
 * `code === NO_DATA` when the data directory holds no mapping data.
 */
export function loadMap(options?: LoadMapOptions): ExportMap;

/** The versions a map can name, oldest first, ending with `head` when the data reaches it. */
export function listReleases(options?: { dataDir?: string }): string[];

/**
 * Whether the project in `cwd` (default: the working directory) has its packages installed and
 * `name` is not one of them. `false` when `@warp-drive/core` is not installed either, because
 * then nothing shows what the project has. A package that `ember-data` brings counts as
 * installed when `ember-data` is, also in an install that links packages from a store.
 */
export function isMissingPackage(name: string, cwd?: string): boolean;

/** The `code` of the error `loadMap` throws for a data directory without mapping data. */
export const NO_DATA: 'ERR_WARP_DRIVE_NO_IMPORT_MAPPING_DATA';

/** The version `head` stands for: this plugin's own version. */
export const HEAD_VERSION: string;
