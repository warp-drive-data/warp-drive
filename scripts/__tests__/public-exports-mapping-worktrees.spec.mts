/**
 * Area A of scripts/public-exports-mapping: the release trees of worktrees.mts. Every test runs
 * against a fixture repository in a temp directory and puts its trees there too. The fixture
 * tags (v90.0.0, v90.1.0) do not exist in this repository.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { addReleaseTree, withReleaseTree } from '../public-exports-mapping/worktrees.mts';
import { tempDir } from './-run-script.mjs';

/** Git for fixture repositories, isolated from the user's configuration. */
const GIT_ENV = (() => {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Fixture',
    GIT_AUTHOR_EMAIL: 'fixture@example.com',
    GIT_COMMITTER_NAME: 'Fixture',
    GIT_COMMITTER_EMAIL: 'fixture@example.com',
  };
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY']) {
    delete env[key];
  }
  return env;
})();

function git(cwd: string, args: string[]) {
  return execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args], {
    cwd,
    encoding: 'utf8',
    env: GIT_ENV,
  }).trim();
}

/**
 * A repository with two tagged releases, and the directory its release trees go to.
 */
function fixture(t: TestContext) {
  const root = realpathSync(tempDir(t, 'public-exports-mapping-worktrees-'));
  const repo = path.join(root, 'repo');
  mkdirSync(repo);
  git(repo, ['init', '--quiet', '--initial-branch=main']);
  for (const version of ['90.0.0', '90.1.0']) {
    writeFileSync(path.join(repo, 'VERSION'), `${version}\n`);
    git(repo, ['add', '--all']);
    git(repo, ['commit', '--quiet', '-m', version]);
    git(repo, ['tag', `v${version}`]);
  }
  const commit = (version: string) => git(repo, ['rev-parse', `v${version}^{commit}`]);
  return { repo, dir: path.join(root, 'releases', 'tree'), commit };
}

/** Whether `git worktree list` of `repo` names `dir`. */
function registered(repo: string, dir: string) {
  return git(repo, ['worktree', 'list', '--porcelain']).split('\n').includes(`worktree ${dir}`);
}

test('a clean tree of the pipeline is reused at the release commit and replaced at another', (t) => {
  const { repo, dir, commit } = fixture(t);

  assert.equal(addReleaseTree('90.0.0', { repo, dir }), dir);
  assert.equal(git(dir, ['rev-parse', 'HEAD']), commit('90.0.0'));
  assert.equal(addReleaseTree('90.0.0', { repo, dir }), dir, 'reused');
  assert.equal(addReleaseTree('90.1.0', { repo, dir }), dir);
  assert.equal(git(dir, ['rev-parse', 'HEAD']), commit('90.1.0'), 'replaced');
  assert.equal(readFileSync(path.join(dir, 'VERSION'), 'utf8'), '90.1.0\n');
});

test('anything else at the path of a release tree stays, and the error names the path', (t) => {
  const cases: Record<string, (repo: string, dir: string) => string> = {
    'a folder of a person': (_repo, dir) => {
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, 'notes.md'), 'mine\n');
      return 'notes.md';
    },
    'a worktree with a branch checked out': (repo, dir) => {
      git(repo, ['worktree', 'add', '--quiet', '-b', 'work', dir, 'v90.0.0']);
      return 'VERSION';
    },
    'a detached worktree with an untracked file': (repo, dir) => {
      git(repo, ['worktree', 'add', '--quiet', '--detach', dir, 'v90.0.0']);
      writeFileSync(path.join(dir, 'draft.ts'), 'export {};\n');
      return 'draft.ts';
    },
    'a detached worktree with a changed file': (repo, dir) => {
      git(repo, ['worktree', 'add', '--quiet', '--detach', dir, 'v90.0.0']);
      writeFileSync(path.join(dir, 'VERSION'), 'edited\n');
      return 'VERSION';
    },
    'a locked detached worktree': (repo, dir) => {
      git(repo, ['worktree', 'add', '--quiet', '--detach', '--lock', dir, 'v90.0.0']);
      return 'VERSION';
    },
    'a detached worktree of another repository': (_repo, dir) => {
      const other = fixture(t).repo;
      git(other, ['worktree', 'add', '--quiet', '--detach', dir, 'v90.0.0']);
      return 'VERSION';
    },
  };
  for (const [name, setUp] of Object.entries(cases)) {
    const { repo, dir } = fixture(t);
    const file = path.join(dir, setUp(repo, dir));
    const before = readFileSync(file, 'utf8');
    for (const version of ['90.0.0', '90.1.0']) {
      assert.throws(
        () => addReleaseTree(version, { repo, dir }),
        (error: Error) =>
          error.message.startsWith(`release tree ${dir}: `) &&
          error.message.endsWith('remove or move it by hand') &&
          !error.message.includes('\n'),
        `${name}, ${version}`
      );
    }
    assert.equal(readFileSync(file, 'utf8'), before, `${name}: its files stay`);
  }
});

test('withReleaseTree removes the tree it added unless asked to keep it; head is the repository itself', async (t) => {
  const { repo, dir } = fixture(t);

  const seen = await withReleaseTree(
    '90.0.0',
    (tree) => {
      // what the run leaves in its own tree does not keep the tree alive
      writeFileSync(path.join(tree, 'scan.log'), 'scanned\n');
      return readFileSync(path.join(tree, 'VERSION'), 'utf8');
    },
    { repo, dir }
  );
  assert.equal(seen, '90.0.0\n');
  assert.equal(existsSync(dir), false);
  assert.equal(registered(repo, dir), false);

  await withReleaseTree('90.1.0', () => {}, { repo, dir, keep: true });
  assert.equal(registered(repo, dir), true, 'kept');
  assert.equal(await withReleaseTree('head', (tree) => tree, { repo, dir }), repo);
});
