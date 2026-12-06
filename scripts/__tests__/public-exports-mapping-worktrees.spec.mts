/**
 * Area A of scripts/public-exports-mapping: the release trees of worktrees.mts. Every test runs
 * against a fixture repository in a temp directory and puts its trees there too. The fixture
 * tags (v90.0.0, v90.1.0) do not exist in this repository.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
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
    'a detached worktree with an ignored file': (repo, dir) => {
      git(repo, ['worktree', 'add', '--quiet', '--detach', dir, 'v90.0.0']);
      writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '.env\n');
      writeFileSync(path.join(dir, '.env'), 'SECRET=1\n');
      return '.env';
    },
    'a detached worktree at a commit that no ref holds': (repo, dir) => {
      git(repo, ['worktree', 'add', '--quiet', '--detach', dir, 'v90.0.0']);
      writeFileSync(path.join(dir, 'VERSION'), 'work in progress\n');
      git(dir, ['commit', '--quiet', '--all', '-m', 'wip']);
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

test('a lock that a person set stays, and the error names the two commands that remove the tree', (t) => {
  for (const gone of [false, true]) {
    const { repo, dir, commit } = fixture(t);
    git(repo, ['worktree', 'add', '--quiet', '--detach', '--lock', '--reason', 'on a USB drive', dir, 'v90.0.0']);
    if (gone) rmSync(dir, { recursive: true });
    assert.throws(
      () => addReleaseTree('90.0.0', { repo, dir }),
      (error: Error) =>
        error.message ===
        `release tree ${dir}: it is locked, so the pipeline does not remove it; ` +
          `if you do not need it, run git worktree unlock ${dir}, then git worktree remove ${dir}`,
      `directory gone: ${gone}`
    );
    assert.equal(registered(repo, dir), true, 'the entry stays');
    git(repo, ['worktree', 'unlock', dir]);
    git(repo, ['worktree', 'remove', dir]);
    assert.equal(addReleaseTree('90.0.0', { repo, dir }), dir, 'the two commands are enough');
    assert.equal(git(dir, ['rev-parse', 'HEAD']), commit('90.0.0'));
  }
});

test('a tree that a killed git worktree add left is replaced, with or without its directory', (t) => {
  for (const gone of [false, true]) {
    const { repo, dir, commit } = fixture(t);
    // the checkout of VERSION kills the `git worktree add` that runs it, as SIGKILL or a crash does
    writeFileSync(path.join(repo, '.git', 'info', 'attributes'), 'VERSION filter=kill\n');
    git(repo, ['config', 'filter.kill.smudge', 'kill -9 $(ps -o ppid= -p $PPID); cat']);
    assert.throws(() => addReleaseTree('90.0.0', { repo, dir }));
    git(repo, ['config', '--unset', 'filter.kill.smudge']);
    assert.ok(
      git(repo, ['worktree', 'list', '--porcelain']).includes(`worktree ${dir}\n`) &&
        git(repo, ['worktree', 'list', '--porcelain']).includes('locked initializing'),
      'git left the tree locked'
    );
    if (gone) rmSync(dir, { recursive: true });

    assert.equal(addReleaseTree('90.0.0', { repo, dir }), dir, `directory gone: ${gone}`);
    assert.equal(git(dir, ['rev-parse', 'HEAD']), commit('90.0.0'));
    assert.equal(readFileSync(path.join(dir, 'VERSION'), 'utf8'), '90.0.0\n');
    assert.doesNotMatch(git(repo, ['worktree', 'list', '--porcelain']), /^locked/m, 'not locked');
  }
});

test('an entry whose directory is gone is replaced, unless no ref holds its HEAD', (t) => {
  for (const held of [true, false]) {
    const { repo, dir, commit } = fixture(t);
    git(repo, ['worktree', 'add', '--quiet', '--detach', dir, 'v90.1.0']);
    if (!held) {
      writeFileSync(path.join(dir, 'VERSION'), 'work in progress\n');
      git(dir, ['commit', '--quiet', '--all', '-m', 'wip']);
    }
    const head = git(dir, ['rev-parse', 'HEAD']);
    rmSync(dir, { recursive: true });

    if (held) {
      assert.equal(addReleaseTree('90.0.0', { repo, dir }), dir);
      assert.equal(git(dir, ['rev-parse', 'HEAD']), commit('90.0.0'));
      continue;
    }
    assert.throws(
      () => addReleaseTree('90.0.0', { repo, dir }),
      (error: Error) =>
        error.message ===
        `release tree ${dir}: its directory is gone and no ref holds its HEAD ${head}, so the pipeline does not ` +
          `remove it; to keep the commit, run git branch <name> ${head}; to drop it, run git worktree prune`
    );
    git(repo, ['branch', 'wip', head]);
    assert.equal(addReleaseTree('90.0.0', { repo, dir }), dir, 'a branch holds the commit now');
    assert.equal(git(repo, ['rev-parse', 'wip']), head);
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
