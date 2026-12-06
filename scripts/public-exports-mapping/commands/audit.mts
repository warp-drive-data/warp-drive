/**
 * `cli.mts audit <version>... [--check]` and `cli.mts audit --all [--check]`: writes the scratch
 * `audits/<version>.json` and `shapes/<version>.json` for each version (every release of
 * `releases.json` with `--all`) from the packages npm has at that version, compared with the
 * version's surface (scanned or derived from the diffs) when there is one, and from the type
 * packages `releases.json#typePackages` lists for the version. Both files are
 * scratch, so `--check` writes them like any run; it reports drift only through `update` and
 * `release`, whose product steps it reaches.
 */
import { parseArgs } from 'node:util';

import { DATA_ROOT, releases, report, SCRATCH_ROOT, writeArtifact } from '../artifacts.mts';
import { auditRelease, summarize } from '../audit.mts';
import { auditPath, loadSurface, shapesPath, surfacePath } from '../data.mts';
import type { Pack, PackageRef } from '../published.mts';
import { typePackagesOf } from '../type-packages.mts';

export const name = 'audit';
export const describe =
  'audit <version>... | --all: the published npm packages of a release vs its surface; writes scratch audits/<version>.json and shapes/<version>.json';

const USAGE = 'usage: audit <version>... [--check] | audit --all [--check]';

/** Overrides for tests; the CLI passes the roots only. */
export interface RunOptions {
  dataRoot?: string;
  scratchRoot?: string;
  releases?: () => { releases: string[] };
  packages?: (version: string) => PackageRef[];
  cacheDir?: string;
  pack?: Pack;
  log?: (line: string) => void;
}

/**
 * @param argv  the arguments after the command name
 * @returns the exit code
 * @throws on a usage error, which the loader prints and exits 1 on
 */
export async function run(argv: string[], options: RunOptions = {}): Promise<number> {
  // eslint-disable-next-line no-console
  const log = options.log ?? ((line) => console.log(line));
  let parsed;
  try {
    parsed = parseArgs({
      args: argv[0] === name ? argv.slice(1) : argv,
      allowPositionals: true,
      options: { all: { type: 'boolean', default: false }, check: { type: 'boolean', default: false } },
    });
  } catch (error) {
    throw new Error(`audit: ${(error as Error).message}\n${USAGE}`);
  }
  const { values, positionals } = parsed;
  if (values.all ? positionals.length > 0 : positionals.length === 0) throw new Error(USAGE);
  const roots = { dataRoot: options.dataRoot ?? DATA_ROOT, scratchRoot: options.scratchRoot ?? SCRATCH_ROOT };
  const versions = values.all ? (options.releases ?? (() => releases(roots.dataRoot)))().releases : positionals;
  const check = values.check;

  const results = [];
  for (const version of versions) {
    const surface = loadSurface(version, roots, { optional: true });
    const { audit, shapes, tarballs } = await auditRelease(version, {
      surface,
      surfaceFile: surfacePath(version, roots),
      packages: options.packages?.(version),
      typePackages: typePackagesOf(version, roots.dataRoot),
      cacheDir: options.cacheDir,
      pack: options.pack,
    });
    const totals = summarize(audit);
    const fetched = tarballs.filter((t) => t.status === 'fetched').length;
    log(
      `audit ${version}: ${totals.packages} packages (${totals.unpublished} unpublished, ${fetched} fetched), ` +
        `${totals.modules} modules, ${totals.tokens} tokens, ${totals.missing} exports targets missing, ` +
        `${Object.keys(shapes.shapes).length} shapes, surface ${surface ? 'compared' : 'not found'}`
    );
    results.push(writeArtifact(auditPath(version, roots), audit, { scratch: true }));
    results.push(writeArtifact(shapesPath(version, roots), shapes, { scratch: true }));
  }
  return report(results, { check, command: 'audit' });
}
