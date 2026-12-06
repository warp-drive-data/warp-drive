/* eslint-disable no-console -- a command reports on stdout, as report() does */
/**
 * `update [--check]`: refreshes what the working tree changes. The surface of head and the
 * history from the newest release to it (both scratch), then the product diff from the newest
 * release to head, then `judge --check`; finally the `*-head.json` diff of an older release, left
 * behind when a release lands, is removed, and any other file in `diffs/` or `decisions/` that
 * `releases.json` does not produce fails the run.
 */
import { existsSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { DATA_ROOT, releases, SCRATCH_ROOT } from '../artifacts.mts';
import { runSteps, type Context } from '../cli.mts';

export const name = 'update';
export const describe = 'surface head, history and diff <newest release> head, judge --check';

export async function run(
  argv: string[],
  { dataRoot = DATA_ROOT, scratchRoot = SCRATCH_ROOT, cwd = process.cwd() }: Partial<Context> = {}
): Promise<number> {
  const { values } = parseArgs({ args: argv, options: { check: { type: 'boolean', default: false } } });
  const listed = releases(dataRoot).releases;
  const newest = listed.at(-1);
  if (!newest) throw new Error(`update: ${path.join(dataRoot, 'releases.json')} lists no release`);
  const code = await runSteps('update', steps(newest), {
    check: values.check,
    context: { dataRoot, scratchRoot, cwd },
  });
  if (code && !values.check) return code;
  const pruned = pruneHeadDiffs(newest, { dataRoot, check: values.check });
  const stray = strayProductFiles(listed, { dataRoot });
  for (const file of stray) console.log(`update: releases.json does not produce ${file}; remove it`);
  return Math.max(code, pruned, stray.length ? 1 : 0);
}

/**
 * The files in `diffs/` and `decisions/` that `releases.json` does not produce. The diffs are the
 * pairs of consecutive releases, then the newest release and head; decisions are for a release
 * before the newest. The head diff of a listed release before the newest is left to
 * `pruneHeadDiffs`. These files are reported and never removed, because nothing tells a mistyped
 * command from a hand-made file.
 * @param listed  the releases, oldest first
 */
export function strayProductFiles(listed: string[], { dataRoot }: { dataRoot: string }): string[] {
  const order = [...listed, 'head'];
  const produced = {
    diffs: new Set([
      ...order.slice(1).map((b, i) => `${order[i]}-${b}.json`),
      ...listed.map((version) => `${version}-head.json`),
    ]),
    decisions: new Set(listed.slice(0, -1).map((version) => `${version}.json`)),
  };
  return Object.entries(produced).flatMap(([folder, files]) => {
    const dir = path.join(dataRoot, folder);
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter((file) => !files.has(file))
      .sort()
      .map((file) => `${folder}/${file}`);
  });
}

/**
 * The steps `update` runs, which `release` runs too once a release has landed.
 * @param newest  the newest release
 */
export function steps(newest: string): [string, string[]][] {
  return [
    ['surface', ['head']],
    ['history', [newest, 'head']],
    ['diff', [newest, 'head']],
    // decisions are judged against the newest release; a choice that the surfaces no longer
    // carry is stale and fails here, whether or not --check was given (judge never calls the model in this mode)
    ['judge', ['--check']],
  ];
}

/**
 * Removes `diffs/<v>-head.json` for every release `v` that `releases.json` lists before the newest:
 * an earlier run wrote it, and head follows the newest release only. A head diff of a version that
 * `releases.json` does not list stays, and `strayProductFiles` reports it. In check mode it prints
 * what it would remove and returns 1.
 */
export function pruneHeadDiffs(newest: string, { dataRoot, check }: { dataRoot: string; check: boolean }) {
  const dir = path.join(dataRoot, 'diffs');
  if (!existsSync(dir)) return 0;
  const older = new Set(
    releases(dataRoot)
      .releases.filter((version) => version !== newest)
      .map((version) => `${version}-head.json`)
  );
  const stale = readdirSync(dir)
    .filter((file) => older.has(file))
    .sort();
  for (const file of stale) {
    if (!check) rmSync(path.join(dir, file));
    console.log(`update: ${check ? 'would remove' : 'removed'} diffs/${file} (head follows ${newest} now)`);
  }
  return check && stale.length ? 1 : 0;
}
