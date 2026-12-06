/**
 * A detached git worktree per release tag, next to the main checkout and never inside it:
 * `<main checkout>/../warp-drive-worktrees/releases/<version>`. `head` is the working tree itself.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, realpathSync, rmSync } from 'node:fs';
import path from 'node:path';

import { REPO_ROOT } from './artifacts.mts';

/**
 * @returns trimmed stdout
 */
function git(args: string[], { cwd = REPO_ROOT }: { cwd?: string } = {}): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 1 << 26,
  }).trim();
}

/**
 * The main checkout: the first entry of `git worktree list`, whichever worktree this runs in.
 */
export function mainCheckout(): string {
  const first = git(['worktree', 'list', '--porcelain']).split('\n')[0];
  return first.replace(/^worktree /, '');
}

/**
 * Where the worktree for `version` lives.
 */
export function releaseTreeDir(version: string): string {
  const main = mainCheckout();
  const dir = path.join(path.dirname(main), 'warp-drive-worktrees', 'releases', version);
  for (const repo of new Set([main, REPO_ROOT])) {
    const rel = path.relative(repo, dir);
    if (!rel.startsWith('..') && !path.isAbsolute(rel)) {
      throw new Error(`release worktree ${dir} would be inside ${repo}`);
    }
  }
  return dir;
}

/**
 * @returns the git tag of a release, null for `head`
 */
export function tagOf(version: string): string | null {
  return version === 'head' ? null : `v${version}`;
}

/** One entry of `git worktree list --porcelain`. */
interface Worktree {
  path: string;
  head: string | null;
  detached: boolean;
  locked: boolean;
}

function worktreesOf(repo: string): Worktree[] {
  return git(['worktree', 'list', '--porcelain'], { cwd: repo })
    .split(/\n\n+/)
    .map((record) => {
      const lines = record.split('\n');
      const value = (key: string) => lines.find((line) => line.startsWith(`${key} `))?.slice(key.length + 1) ?? null;
      return {
        path: value('worktree') ?? '',
        head: value('HEAD'),
        detached: lines.includes('detached'),
        locked: lines.some((line) => line === 'locked' || line.startsWith('locked ')),
      };
    });
}

/** What is at the path of a release tree, and so what the pipeline may do with it. */
type Found =
  | { state: 'absent' }
  /** a tree of this pipeline at the release commit */
  | { state: 'reusable' }
  /** a tree of this pipeline at another commit */
  | { state: 'replaceable' }
  /** anything else: a person's checkout, a folder, a tree with changes */
  | { state: 'foreign'; reason: string };

/**
 * A directory is the pipeline's own when it is a registered, detached, unlocked worktree of
 * `repo` with no uncommitted and no untracked files: nothing in it is lost when it goes.
 */
function inspect(dir: string, commit: string, repo: string): Found {
  if (!existsSync(dir)) return { state: 'absent' };
  const real = realpathSync(dir);
  const entry = worktreesOf(repo).find(
    (tree) => (existsSync(tree.path) ? realpathSync(tree.path) : tree.path) === real
  );
  if (!entry) return { state: 'foreign', reason: 'it is not a worktree of this repository' };
  if (!entry.detached) return { state: 'foreign', reason: 'it has a branch checked out' };
  if (entry.locked) return { state: 'foreign', reason: 'it is locked' };
  let status;
  try {
    status = git(['status', '--porcelain', '--untracked-files=normal'], { cwd: dir });
  } catch {
    return { state: 'foreign', reason: 'git cannot read its status' };
  }
  if (status !== '') return { state: 'foreign', reason: 'it has uncommitted or untracked files' };
  return { state: entry.head === commit ? 'reusable' : 'replaceable' };
}

export interface TreeOptions {
  /** the repository whose tag is checked out; tests pass a fixture repository */
  repo?: string;
  /** where the tree goes; defaults to {@link releaseTreeDir} */
  dir?: string;
}

/**
 * Checks out `v<version>` as a detached worktree, reusing one an earlier run left at the same
 * commit and replacing one an earlier run left at another commit. Anything else at that path
 * stays: the call throws and names it.
 * @returns the worktree directory
 */
export function addReleaseTree(version: string, { repo = REPO_ROOT, dir }: TreeOptions = {}): string {
  const tag = tagOf(version) as string;
  let commit;
  try {
    commit = git(['rev-parse', '--verify', '--quiet', `${tag}^{commit}`], { cwd: repo });
  } catch {
    throw new Error(`tag ${tag} does not exist in this repository (fetch tags first: git fetch --tags)`);
  }
  const target = dir ?? releaseTreeDir(version);
  const found = inspect(target, commit, repo);
  if (found.state === 'reusable') return target;
  if (found.state === 'foreign') {
    throw new Error(
      `release tree ${target}: ${found.reason}, so the pipeline does not remove it; remove or move it by hand`
    );
  }
  if (found.state === 'replaceable') removeReleaseTree(target, repo);
  mkdirSync(path.dirname(target), { recursive: true });
  git(['worktree', 'add', '--detach', '--force', target, commit], { cwd: repo });
  return target;
}

/**
 * Removes a release tree that {@link inspect} proved the pipeline's own, or that this run added.
 */
function removeReleaseTree(dir: string, repo: string) {
  try {
    git(['worktree', 'remove', '--force', '--force', dir], { cwd: repo });
  } catch {
    // already gone from git's list: clear the directory below
  }
  rmSync(dir, { recursive: true, force: true });
  git(['worktree', 'prune'], { cwd: repo });
}

/**
 * Runs `fn` against the tree of `version`: the working tree for `head`, else a worktree of
 * `v<version>` that is removed afterwards unless `keep` is set.
 */
export async function withReleaseTree<T>(
  version: string,
  fn: (dir: string) => T | Promise<T>,
  { keep = false, repo = REPO_ROOT, dir }: { keep?: boolean } & TreeOptions = {}
): Promise<T> {
  if (version === 'head') return fn(repo);
  const tree = addReleaseTree(version, { repo, dir });
  try {
    return await fn(tree);
  } finally {
    if (!keep) removeReleaseTree(tree, repo);
  }
}
