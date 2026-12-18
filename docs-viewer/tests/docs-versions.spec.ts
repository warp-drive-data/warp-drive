#!/usr/bin/env node
/**
 * Spec for the docs version switcher's data (src/docs-versions.ts).
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  buildVersionsManifest,
  docsBuildFromEnv,
  fallbackManifest,
  isCurrentVersion,
  newestTagPerMinor,
  parseStableTag,
  parseVersionsManifest,
} from '../src/docs-versions.ts';

const TAGS = [
  'v4.12.8',
  'v5.3.12',
  'v5.3.13',
  'v5.8.0',
  'v5.8.2',
  'v5.8.1',
  'v5.9.0',
  'v5.9.1',
  'v5.10.0-alpha.27',
  'v5.10.0-beta.1',
  'release-v5.9.1',
];

describe('parseStableTag', () => {
  test('parses vX.Y.Z only', () => {
    assert.deepEqual(parseStableTag('v5.9.1'), { tag: 'v5.9.1', major: 5, minor: 9, patch: 1 });
    assert.equal(parseStableTag('v5.10.0-alpha.27'), null);
    assert.equal(parseStableTag('5.9.1'), null);
    assert.equal(parseStableTag('release-v5.9.1'), null);
  });
});

describe('newestTagPerMinor', () => {
  test('keeps the newest stable tag of each minor line from 5.x on, newest line first', () => {
    assert.deepEqual(
      newestTagPerMinor(TAGS).map((v) => v.tag),
      ['v5.9.1', 'v5.8.2', 'v5.3.13']
    );
  });

  test('orders minors numerically, not as strings', () => {
    assert.deepEqual(
      newestTagPerMinor(['v5.9.0', 'v5.10.0', 'v5.2.0']).map((v) => v.tag),
      ['v5.10.0', 'v5.9.0', 'v5.2.0']
    );
  });
});

describe('buildVersionsManifest', () => {
  test('lists latest, canary, then each minor line; never a canary or beta tag', () => {
    assert.deepEqual(buildVersionsManifest(TAGS), {
      versions: [
        { kind: 'latest', label: 'latest (v5.9.1)', url: 'https://warp-drive.io', tag: 'v5.9.1' },
        { kind: 'canary', label: 'canary', url: 'https://canary.warp-drive.io' },
        { kind: 'stable', label: 'v5.9.1', url: 'https://v5-9.warp-drive.io', tag: 'v5.9.1' },
        { kind: 'stable', label: 'v5.8.2', url: 'https://v5-8.warp-drive.io', tag: 'v5.8.2' },
        { kind: 'stable', label: 'v5.3.13', url: 'https://v5-3.warp-drive.io', tag: 'v5.3.13' },
      ],
    });
  });

  test('with no stable tags, offers canary alone', () => {
    assert.deepEqual(
      buildVersionsManifest(['v5.10.0-alpha.1']).versions.map((v) => v.kind),
      ['canary']
    );
  });
});

describe('fallbackManifest', () => {
  test('names the latest release when the build knew it', () => {
    assert.deepEqual(fallbackManifest('v5.9.1').versions[0], {
      kind: 'latest',
      label: 'latest (v5.9.1)',
      url: 'https://warp-drive.io',
      tag: 'v5.9.1',
    });
    assert.equal(fallbackManifest().versions[0]?.label, 'latest');
  });
});

describe('docsBuildFromEnv', () => {
  test('a stable build is labelled with its tag', () => {
    assert.deepEqual(docsBuildFromEnv({ DOCS_CHANNEL: 'stable', DOCS_TAG: 'v5.9.1' }), {
      channel: 'stable',
      label: 'v5.9.1',
      tag: 'v5.9.1',
    });
  });

  test('canary and PR builds carry the short commit sha', () => {
    const sha = '1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b';
    assert.deepEqual(docsBuildFromEnv({ DOCS_CHANNEL: 'canary', DOCS_SHA: sha }), {
      channel: 'canary',
      label: 'canary · 1a2b3c4',
      sha: '1a2b3c4',
    });
    assert.deepEqual(docsBuildFromEnv({ DOCS_CHANNEL: 'pr', DOCS_PR: '123', DOCS_SHA: sha }), {
      channel: 'pr',
      label: 'PR #123 · 1a2b3c4',
      pr: 123,
      sha: '1a2b3c4',
    });
  });

  test('DOCS_LATEST_TAG is kept only when it is a stable tag', () => {
    assert.equal(docsBuildFromEnv({ DOCS_CHANNEL: 'canary', DOCS_LATEST_TAG: 'v5.9.1' }).latestTag, 'v5.9.1');
    assert.equal(docsBuildFromEnv({ DOCS_CHANNEL: 'canary', DOCS_LATEST_TAG: 'v5.10.0-beta.1' }).latestTag, undefined);
    assert.equal(docsBuildFromEnv({ DOCS_CHANNEL: 'canary', DOCS_LATEST_TAG: '' }).latestTag, undefined);
  });

  test('a local build with nothing set is canary', () => {
    assert.deepEqual(docsBuildFromEnv({}), { channel: 'canary', label: 'canary', sha: undefined });
  });

  test('rejects a stable build without a stable tag, and a PR build without a number', () => {
    assert.throws(() => docsBuildFromEnv({ DOCS_CHANNEL: 'stable', DOCS_TAG: 'v5.10.0-alpha.1' }), /DOCS_TAG/);
    assert.throws(() => docsBuildFromEnv({ DOCS_CHANNEL: 'pr', DOCS_PR: 'abc' }), /DOCS_PR/);
    assert.throws(() => docsBuildFromEnv({ DOCS_CHANNEL: 'nightly' }), /DOCS_CHANNEL/);
  });
});

describe('isCurrentVersion', () => {
  const manifest = buildVersionsManifest(TAGS);

  test('a stable build matches its own minor line, whichever patch it is', () => {
    const build = docsBuildFromEnv({ DOCS_CHANNEL: 'stable', DOCS_TAG: 'v5.8.1' });
    assert.deepEqual(
      manifest.versions.filter((v) => isCurrentVersion(build, v)).map((v) => v.label),
      ['v5.8.2']
    );
  });

  test('canary matches the canary entry; a PR matches nothing', () => {
    const canary = docsBuildFromEnv({ DOCS_CHANNEL: 'canary' });
    const pr = docsBuildFromEnv({ DOCS_CHANNEL: 'pr', DOCS_PR: '1' });
    assert.deepEqual(
      manifest.versions.filter((v) => isCurrentVersion(canary, v)).map((v) => v.kind),
      ['canary']
    );
    assert.equal(manifest.versions.filter((v) => isCurrentVersion(pr, v)).length, 0);
  });
});

describe('parseVersionsManifest', () => {
  test('accepts a manifest the builder made', () => {
    const manifest = buildVersionsManifest(TAGS);
    assert.deepEqual(parseVersionsManifest(JSON.parse(JSON.stringify(manifest))), manifest);
    assert.deepEqual(parseVersionsManifest(fallbackManifest()), fallbackManifest());
  });

  test('rejects anything malformed or pointing off warp-drive.io', () => {
    assert.equal(parseVersionsManifest(null), null);
    assert.equal(parseVersionsManifest({ versions: 'nope' }), null);
    assert.equal(parseVersionsManifest({ versions: [{ kind: 'pr', label: 'x', url: 'https://warp-drive.io' }] }), null);
    assert.equal(
      parseVersionsManifest({ versions: [{ kind: 'stable', label: 'x', url: 'https://evil.example' }] }),
      null
    );
    assert.equal(
      parseVersionsManifest({ versions: [{ kind: 'stable', label: 'x', url: 'https://warp-drive.io.evil.example' }] }),
      null
    );
    assert.equal(
      parseVersionsManifest({ versions: [{ kind: 'stable', label: 'x', url: 'http://warp-drive.io' }] }),
      null
    );
    assert.equal(
      parseVersionsManifest({ versions: [{ kind: 'stable', label: 'x', url: 'javascript:alert(1)' }] }),
      null
    );
  });
});
