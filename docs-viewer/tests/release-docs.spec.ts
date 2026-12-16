#!/usr/bin/env node
/**
 * Spec for the release docs reconciler (src/release-docs.ts) and the pure parts of its CLI
 * (src/release-docs-cli.ts): which release each site should show, and what a run deploys, for
 * every kind of release the release workflow makes.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

import { siteHeaders, parseLsRemote, siteWranglerConfig } from '../src/release-docs-cli.ts';
import {
  type BuildInfo,
  confirmPlan,
  desiredState,
  parseBuildInfo,
  parseReleaseDocsConfig,
  planReleaseDocs,
  type ReleaseTag,
} from '../src/release-docs.ts';

const config = (overrides: Record<string, unknown> = {}) =>
  parseReleaseDocsConfig({ floor: '5.8', stableMirror: true, ...overrides });
const sha = (tag: string) => `sha-${tag}`;
const tags = (...names: string[]): ReleaseTag[] => names.map((tag) => ({ tag, sha: sha(tag) }));
const npm = (...names: string[]) => new Set(names.map((tag) => tag.slice(1)));

const BASE_TAGS = ['v4.12.8', 'v5.7.3', 'v5.8.0', 'v5.8.1', 'v5.9.0', 'v5.9.1', 'v5.10.0-alpha.27'];
const BASE = desiredState(tags(...BASE_TAGS), npm(...BASE_TAGS), config());

/** The live sites as a deploy of `desired` would have left them. */
function deployed(desired = BASE): Map<string, BuildInfo | null> {
  return new Map(desired.sites.map((site) => [site.worker, { tag: site.tag, sha: site.sha }]));
}

function planAfter(newTags: string[], options: { published?: string[]; config?: ReturnType<typeof config> } = {}) {
  const all = [...BASE_TAGS, ...newTags];
  const desired = desiredState(tags(...all), npm(...(options.published ?? all)), options.config ?? config());
  return planReleaseDocs(desired, deployed(), BASE.manifest);
}

const summary = (plan: ReturnType<typeof planAfter>) => ({
  deploy: plan.deploy.map((site) => `${site.worker}@${site.tag}`),
  manifest: plan.manifest !== null,
});

describe('desiredState', () => {
  test('one site per minor line at or above the floor, at its newest tag, then the latest mirror', () => {
    assert.deepEqual(
      BASE.sites.map((site) => [site.worker, site.origin, site.tag, site.pinned]),
      [
        ['docs-v5-9', 'https://v5-9.warp-drive.io', 'v5.9.1', true],
        ['docs-v5-8', 'https://v5-8.warp-drive.io', 'v5.8.1', true],
        ['docs-stable', 'https://warp-drive.io', 'v5.9.1', false],
      ]
    );
    assert.equal(BASE.latestTag, 'v5.9.1');
    assert.deepEqual(
      BASE.manifest.versions.map((version) => version.label),
      ['latest (v5.9.1)', 'canary', 'v5.9.1', 'v5.8.1']
    );
  });

  test('without stableMirror, nothing is deployed to warp-drive.io, but the switcher still links it', () => {
    const desired = desiredState(tags('v5.9.1'), npm('v5.9.1'), config({ stableMirror: false }));
    assert.deepEqual(
      desired.sites.map((site) => site.worker),
      ['docs-v5-9']
    );
    assert.equal(desired.manifest.versions[0]?.url, 'https://warp-drive.io');
  });

  test('a tag that is not on npm yet is left out and reported', () => {
    const desired = desiredState(tags('v5.9.0', 'v5.9.1'), npm('v5.9.0'), config());
    assert.equal(desired.latestTag, 'v5.9.0');
    assert.deepEqual(desired.excluded, [{ tag: 'v5.9.1', reason: 'not published on npm' }]);
  });

  test('a skipped tag is left out and reported', () => {
    const desired = desiredState(tags('v5.9.0', 'v5.9.1'), npm('v5.9.0', 'v5.9.1'), config({ skip: ['v5.9.1'] }));
    assert.equal(desired.latestTag, 'v5.9.0');
    assert.match(desired.excluded[0]?.reason ?? '', /skip/);
  });

  test('a hold keeps its minor line at the held tag, and holds warp-drive.io when it is the newest line', () => {
    const desired = desiredState(
      tags('v5.9.0', 'v5.9.1', 'v5.9.2'),
      npm('v5.9.0', 'v5.9.1', 'v5.9.2'),
      config({ holds: { '5.9': 'v5.9.1' } })
    );
    assert.deepEqual(
      desired.sites.map((site) => `${site.worker}@${site.tag}`),
      ['docs-v5-9@v5.9.1', 'docs-stable@v5.9.1']
    );
    assert.match(desired.excluded[0]?.reason ?? '', /held at v5\.9\.1/);
  });

  test('a hold on a tag that was never released fails loudly', () => {
    assert.throws(
      () => desiredState(tags('v5.9.1'), npm('v5.9.1'), config({ holds: { '5.9': 'v5.9.4' } })),
      /not a released tag/
    );
  });

  test('uses the peeled commit of an annotated tag', () => {
    assert.deepEqual(
      parseLsRemote(['aaa\trefs/tags/v5.9.1', 'bbb\trefs/tags/v5.9.1^{}', 'ccc\trefs/tags/v5.9.0', ''].join('\n')).sort(
        (a, b) => a.tag.localeCompare(b.tag)
      ),
      [
        { tag: 'v5.9.0', sha: 'ccc' },
        { tag: 'v5.9.1', sha: 'bbb' },
      ]
    );
  });
});

describe('planReleaseDocs: what each kind of release deploys', () => {
  test('nothing new: nothing to do', () => {
    assert.deepEqual(summary(planAfter([])), { deploy: [], manifest: false });
  });

  test('a canary release changes nothing', () => {
    assert.deepEqual(summary(planAfter(['v5.10.0-alpha.28'])), { deploy: [], manifest: false });
  });

  test('a beta release changes nothing', () => {
    assert.deepEqual(summary(planAfter(['v5.10.0-beta.0'])), { deploy: [], manifest: false });
  });

  test('a new minor gets its own site and becomes warp-drive.io', () => {
    assert.deepEqual(summary(planAfter(['v5.10.0'])), {
      deploy: ['docs-v5-10@v5.10.0', 'docs-stable@v5.10.0'],
      manifest: true,
    });
  });

  test('a patch to the latest minor updates its site and warp-drive.io', () => {
    assert.deepEqual(summary(planAfter(['v5.9.2'])), {
      deploy: ['docs-v5-9@v5.9.2', 'docs-stable@v5.9.2'],
      manifest: true,
    });
  });

  test('a patch to an older minor or LTS line updates only that line', () => {
    assert.deepEqual(summary(planAfter(['v5.8.2'])), { deploy: ['docs-v5-8@v5.8.2'], manifest: true });
  });

  test('a patch below the floor, or to an older major, changes nothing', () => {
    assert.deepEqual(summary(planAfter(['v5.7.4', 'v4.12.9'])), { deploy: [], manifest: false });
  });

  test('a release whose npm publish failed waits, then deploys once it is published', () => {
    assert.deepEqual(summary(planAfter(['v5.9.2'], { published: BASE_TAGS })), { deploy: [], manifest: false });
    assert.deepEqual(summary(planAfter(['v5.9.2'])).deploy, ['docs-v5-9@v5.9.2', 'docs-stable@v5.9.2']);
  });

  test('a site that was never deployed, or whose deploy failed, is deployed', () => {
    const live = deployed();
    live.set('docs-v5-8', null);
    live.set('docs-stable', { tag: 'v5.9.0', sha: sha('v5.9.0') });
    const plan = planReleaseDocs(BASE, live, BASE.manifest);
    assert.deepEqual(summary(plan), { deploy: ['docs-v5-8@v5.8.1', 'docs-stable@v5.9.1'], manifest: false });
    assert.deepEqual(plan.upToDate, ['docs-v5-9']);
  });

  test('a tag that now points at another commit is held back, not deployed', () => {
    const live = deployed();
    live.set('docs-v5-9', { tag: 'v5.9.1', sha: 'some-other-commit' });
    live.set('docs-stable', { tag: 'v5.9.1', sha: 'some-other-commit' });
    const plan = planReleaseDocs(BASE, live, BASE.manifest);
    assert.deepEqual(summary(plan), { deploy: [], manifest: false });
    assert.deepEqual(plan.moved, [
      { worker: 'docs-v5-9', tag: 'v5.9.1', deployed: 'some-other-commit', now: sha('v5.9.1') },
      { worker: 'docs-stable', tag: 'v5.9.1', deployed: 'some-other-commit', now: sha('v5.9.1') },
    ]);
  });

  test('a moved tag does not hold back other sites', () => {
    const live = deployed();
    live.set('docs-v5-9', { tag: 'v5.9.1', sha: 'some-other-commit' });
    live.set('docs-v5-8', null);
    const plan = planReleaseDocs(BASE, live, BASE.manifest);
    assert.deepEqual(summary(plan).deploy, ['docs-v5-8@v5.8.1']);
    assert.deepEqual(
      plan.moved.map((entry) => entry.worker),
      ['docs-v5-9']
    );
  });

  test('redeploy deploys a moved tag on purpose', () => {
    const live = deployed();
    live.set('docs-v5-9', { tag: 'v5.9.1', sha: 'some-other-commit' });
    const plan = planReleaseDocs(BASE, live, BASE.manifest, { redeploy: true });
    assert.ok(plan.deploy.some((site) => site.worker === 'docs-v5-9'));
    assert.deepEqual(plan.moved, []);
  });

  test('before any release reaches the floor, nothing deploys, not even versions.json', () => {
    const all = ['v5.9.0', 'v5.9.1', 'v5.10.0-alpha.27', 'v5.10.0-beta.1'];
    const desired = desiredState(tags(...all), npm(...all), config({ floor: '5.10' }));
    assert.equal(desired.latestTag, null);
    assert.deepEqual(summary(planReleaseDocs(desired, new Map(), null, { redeploy: true })), {
      deploy: [],
      manifest: false,
    });
  });

  test('the first release at the floor deploys its site and versions.json', () => {
    const all = ['v5.9.1', 'v5.10.0-beta.1', 'v5.10.0'];
    const desired = desiredState(tags(...all), npm(...all), config({ floor: '5.10' }));
    assert.deepEqual(summary(planReleaseDocs(desired, new Map(), null)), {
      deploy: ['docs-v5-10@v5.10.0', 'docs-stable@v5.10.0'],
      manifest: true,
    });
  });

  test('a missing or malformed live versions.json is published', () => {
    assert.equal(planReleaseDocs(BASE, deployed(), null).manifest, BASE.manifest);
    assert.equal(planReleaseDocs(BASE, deployed(), { versions: 'nope' }).manifest, BASE.manifest);
  });

  test('builds each release once, even when two sites show it', () => {
    assert.deepEqual(planAfter(['v5.9.2']).builds, [{ tag: 'v5.9.2', sha: sha('v5.9.2') }]);
  });

  test('redeploy deploys every site and the manifest', () => {
    assert.deepEqual(summary(planReleaseDocs(BASE, deployed(), BASE.manifest, { redeploy: true })), {
      deploy: ['docs-v5-9@v5.9.1', 'docs-v5-8@v5.8.1', 'docs-stable@v5.9.1'],
      manifest: true,
    });
  });
});

describe('confirmPlan', () => {
  test('keeps a plan that still matches the releases', () => {
    const plan = planAfter(['v5.9.2']);
    const now = desiredState(tags(...BASE_TAGS, 'v5.9.2'), npm(...BASE_TAGS, 'v5.9.2'), config());
    assert.deepEqual(confirmPlan(plan, now), { plan, dropped: [] });
  });

  test('deploys the site as it is now, whatever else the plan says about it', () => {
    const plan = planAfter(['v5.9.2']);
    const tampered = {
      ...plan,
      deploy: plan.deploy.map((site) => ({ ...site, origin: 'https://canary.warp-drive.io', pinned: false })),
    };
    const now = desiredState(tags(...BASE_TAGS, 'v5.9.2'), npm(...BASE_TAGS, 'v5.9.2'), config());
    const { plan: confirmed } = confirmPlan(tampered, now);
    assert.deepEqual(
      confirmed.deploy.map((site) => [site.worker, site.origin, site.pinned]),
      [
        ['docs-v5-9', 'https://v5-9.warp-drive.io', true],
        ['docs-stable', 'https://warp-drive.io', false],
      ]
    );
  });

  test('drops what a release made since the plan changed, including the manifest', () => {
    const plan = planAfter(['v5.8.2', 'v5.9.2']);
    const now = desiredState(
      tags(...BASE_TAGS, 'v5.8.2', 'v5.9.2', 'v5.10.0'),
      npm(...BASE_TAGS, 'v5.8.2', 'v5.9.2', 'v5.10.0'),
      config()
    );
    const { plan: confirmed, dropped } = confirmPlan(plan, now);
    // the 5.8 and 5.9 sites still show what they should; warp-drive.io is now 5.10's
    assert.deepEqual(summary(confirmed), { deploy: ['docs-v5-9@v5.9.2', 'docs-v5-8@v5.8.2'], manifest: false });
    assert.equal(dropped.length, 2);
  });
});

describe('parseReleaseDocsConfig', () => {
  test('rejects a bad floor, skip list or hold', () => {
    assert.throws(() => parseReleaseDocsConfig({ floor: '5' }), /floor/);
    assert.throws(() => parseReleaseDocsConfig({ floor: '5.9', skip: ['5.9.1'] }), /skip/);
    assert.throws(() => parseReleaseDocsConfig({ floor: '5.9', holds: { '5.9': 'v5.8.1' } }), /hold/);
  });

  test('the checked-in release-docs.json is valid', () => {
    const data: unknown = JSON.parse(readFileSync(new URL('../release-docs.json', import.meta.url), 'utf8'));
    assert.doesNotThrow(() => parseReleaseDocsConfig(data));
  });
});

describe('parseBuildInfo', () => {
  test('accepts what a deploy writes, and nothing else', () => {
    assert.deepEqual(parseBuildInfo({ tag: 'v5.9.1', sha: 'abc' }), { tag: 'v5.9.1', sha: 'abc' });
    assert.equal(parseBuildInfo({ tag: 'canary', sha: 'abc' }), null);
    assert.equal(parseBuildInfo('<!doctype html>'), null);
    assert.equal(parseBuildInfo(null), null);
  });
});

describe('deploy files', () => {
  const [minor, , stable] = BASE.sites;

  test('pinned copies are noindex; warp-drive.io is not', () => {
    assert.match(siteHeaders(minor!), /X-Robots-Tag: noindex/);
    assert.doesNotMatch(siteHeaders(stable!), /X-Robots-Tag/);
  });

  test('each Worker gets its own custom domain and no workers.dev URL', () => {
    assert.deepEqual((siteWranglerConfig(minor!) as { routes: unknown }).routes, [
      { pattern: 'v5-9.warp-drive.io', custom_domain: true },
    ]);
    assert.equal((siteWranglerConfig(stable!) as { name: string }).name, 'docs-stable');
  });
});
