/* eslint-disable no-console -- a command prints its summary and the surface's diagnostics */
/**
 * `surface <version|head> [--check] [--keep] [--verbose]`, `surface --all [--check] [--keep]`
 *
 * Scans the tag `v<version>` (a detached worktree, removed after) or the working tree for `head`.
 * The baseline's surface is a product file, `surface.<baseline>.json`, which `--check` compares;
 * every other surface is scratch and is written whatever the mode. The command fails on a package
 * that turned private and that `preferences.ignorePackages` lacks (see {@link turnedPrivate}).
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { DATA_ROOT, readJson, releases, report, SCRATCH_ROOT, writeArtifact } from '../artifacts.mts';
import type { Context } from '../cli.mts';
import { isBaseline, loadSurface, releasesIn, surfacePath } from '../data.mts';
import type { Pack } from '../published.mts';
import { discoverWorkspace, surfaceOf, type Diagnostic, type Surface } from '../surface.mts';
import { addTypePackages, openTypePackages, typePackagesOf } from '../type-packages.mts';
import { tagOf, withReleaseTree } from '../worktrees.mts';

export const name = 'surface';
export const describe =
  'the surface of a release from its tag, or of the working tree for head; --all for every release and head';

const USAGE = 'usage: surface <version|head> [--check] [--keep] [--verbose] | surface --all [--check] [--keep]';

/** Diagnostics printed per code unless --verbose. */
const SHOWN = 5;

export async function run(
  argv: string[],
  { dataRoot = DATA_ROOT, scratchRoot = SCRATCH_ROOT }: Partial<Context> = {}
): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      all: { type: 'boolean', default: false },
      check: { type: 'boolean', default: false },
      keep: { type: 'boolean', default: false },
      verbose: { type: 'boolean', default: false },
    },
  });
  if (values.all ? positionals.length > 0 : positionals.length !== 1) throw new Error(USAGE);
  const versions = values.all ? [...releases(dataRoot).releases, 'head'] : positionals;
  for (const version of versions) {
    if (version !== 'head' && !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) {
      throw new Error(`surface: '${version}' is neither a version nor head\n${USAGE}`);
    }
  }

  const results = [];
  const turned = [];
  for (const version of versions) {
    const written = await writeSurface(version, { ...values, dataRoot, scratchRoot });
    results.push(written.artifact);
    turned.push(...written.turnedPrivate);
  }
  for (const message of turned) console.error(message);
  return Math.max(report(results, { check: values.check, command: 'surface' }), turned.length ? 1 : 0);
}

/** `preferences.json` of `dataRoot`, or an empty object while the directory has none (tests build bare ones). */
function preferencesOf(dataRoot: string): { report?: Record<string, string>; ignorePackages?: string[] } {
  const file = path.join(dataRoot, 'preferences.json');
  return existsSync(file) ? readJson(file) : {};
}

/**
 * One message for each package that left the released set while the tree at `dir` still has it.
 * Such a package is public in a listed release before `version` (every listed release for
 * `head`), and the tree has it as a workspace package with `"private": true`. The surface of
 * `version` leaves it out, so the diffs say that its modules went away, and the rule reports each
 * import of it as unresolved. A package in `preferences.ignorePackages` is not a finding, because
 * the rule does not map it. A package that the tree does not have is not a finding, because it
 * went away as the diffs say.
 */
export function turnedPrivate(dir: string, version: string, roots: { dataRoot: string; scratchRoot: string }) {
  const listed = releasesIn(roots.dataRoot)?.releases ?? [];
  const earlier = version === 'head' ? listed : listed.slice(0, Math.max(0, listed.indexOf(version)));
  const ignored = new Set(preferencesOf(roots.dataRoot).ignorePackages ?? []);
  const candidates = new Set(
    discoverWorkspace(dir, () => {})
      .filter((pkg) => pkg.private && !ignored.has(pkg.name))
      .map((pkg) => pkg.name)
  );
  const lastPublic = new Map<string, string>();
  for (const release of candidates.size ? earlier : []) {
    // a release whose surface nothing derives yet fails the step that needs it, not this check
    const surface: Surface | null = loadSurface(release, roots, { optional: true });
    for (const name of Object.keys(surface?.packages ?? {})) {
      if (candidates.has(name)) lastPublic.set(name, release);
    }
  }
  return [...lastPublic.keys()]
    .sort()
    .map(
      (name) =>
        `surface ${version}: ${name} is a private workspace package, and ${lastPublic.get(name)} is the last listed release that has it as public. ` +
        'Add it to ignorePackages in preferences.json, because the rule else reports each import of it as unresolved.'
    );
}

/**
 * The surface of the tree at `dir` for `version`: the scan of its source, then the names of the
 * type packages `releases.json` lists for it (`type-packages.mts`). The modules of
 * `preferences.report` get no such names, because the rule reports them whole. Fetches a type
 * package that the tarball cache lacks; a version without type packages needs no network.
 */
export async function surfaceOfRelease(
  dir: string,
  {
    version,
    diagnostics = [],
    dataRoot = DATA_ROOT,
    cacheDir,
    pack,
  }: { version: string; diagnostics?: Diagnostic[]; dataRoot?: string; cacheDir?: string; pack?: Pack }
): Promise<Surface> {
  const typePackages = await openTypePackages(typePackagesOf(version, dataRoot), { cacheDir, pack });
  const surface = surfaceOf(dir, { version, tag: tagOf(version), diagnostics });
  if (!typePackages.length) return surface;
  const skip = Object.keys(preferencesOf(dataRoot).report ?? {});
  const report = (code: string, message: string) => diagnostics.push({ code, message });
  return addTypePackages(surface, typePackages, { skip, report });
}

/**
 * Computes the surface of `version` and writes its file (the baseline's is compared instead with
 * `check`). `turnedPrivate` holds the messages of {@link turnedPrivate} for its tree.
 * @param options  `repo`: the repository whose tree is scanned; tests pass a fixture
 */
export async function writeSurface(
  version: string,
  {
    check = false,
    keep = false,
    verbose = false,
    dataRoot = DATA_ROOT,
    scratchRoot = SCRATCH_ROOT,
    repo,
  }: {
    check?: boolean;
    keep?: boolean;
    verbose?: boolean;
    dataRoot?: string;
    scratchRoot?: string;
    repo?: string;
  } = {}
) {
  return withReleaseTree(
    version,
    async (dir) => {
      const diagnostics: Diagnostic[] = [];
      const surface = await surfaceOfRelease(dir, { version, diagnostics, dataRoot });
      printSummary(version, surface, diagnostics, verbose);
      const roots = { dataRoot, scratchRoot };
      const artifact = writeArtifact(surfacePath(version, roots), surface, {
        check,
        scratch: !isBaseline(version, dataRoot),
      });
      return { artifact, turnedPrivate: turnedPrivate(dir, version, roots) };
    },
    { keep, repo }
  );
}

function printSummary(version: string, surface: Surface, diagnostics: Diagnostic[], verbose: boolean) {
  const modules = Object.values(surface.modules);
  const exports = modules.flatMap((m) => Object.values(m.exports));
  const external = exports.filter((e) => e.decl.startsWith('external:')).length;
  console.log(
    `surface ${version}: ${modules.length} modules, ${exports.length} exports (${external} external), ${diagnostics.length} notes`
  );
  const byCode: Map<string, string[]> = new Map();
  for (const d of diagnostics) byCode.set(d.code, [...(byCode.get(d.code) ?? []), d.message]);
  for (const [code, messages] of [...byCode].sort(([a], [b]) => (a < b ? -1 : 1))) {
    console.error(`  ${code} (${messages.length})`);
    for (const message of verbose ? messages : messages.slice(0, SHOWN)) console.error(`    ${message}`);
    if (!verbose && messages.length > SHOWN) console.error(`    ... ${messages.length - SHOWN} more (--verbose)`);
  }
}
