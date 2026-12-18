/**
 * Works out which stable release each docs site should show, and what a deploy has to change to
 * get there. The IO (git, npm, the live sites, wrangler) lives in release-docs-cli.ts; this module
 * is only the decisions, so the tests can cover every kind of release.
 *
 * The release docs deploy (.github/workflows/docs-release.yml) reconciles rather than reacting to
 * whatever triggered it. Each run:
 *
 * 1. reads every `vX.Y.Z` tag, keeps the ones that are at or above the floor, not skipped, and
 *    published on npm, and picks the newest tag of each minor line (`desiredState`);
 * 2. reads which tag each site shows now, from the `docs-build.json` every deploy writes into it;
 * 3. deploys only the sites that differ, then `versions.json` if the list changed (`planReleaseDocs`).
 *
 * So canary (`-alpha.N`) and beta (`-beta.N`) releases change nothing, a patch to an older minor or
 * an LTS line updates only that minor's site, a release whose npm publish failed waits until it is
 * published, and a deploy that failed or was never queued is caught up by the next run.
 *
 * The sites, each its own Cloudflare Worker:
 *
 * - `docs-v<major>-<minor>` at `v<major>-<minor>.warp-drive.io`: a minor line, at its newest tag
 * - `docs-stable` at `warp-drive.io`: the same build as the newest minor line, indexed by search
 *   engines; every other site sends `X-Robots-Tag: noindex`
 * - `docs-versions` at `versions.warp-drive.io`: only `versions.json`, which the switcher fetches
 *
 * `release-docs.json` (next to this package's package.json) steers it:
 *
 * - `floor`: the oldest minor line (`"5.10"`) that gets a site. Until a release at or above it
 *   is published, nothing deploys, `versions.json` included
 * - `skip`: tags never to deploy, e.g. one whose docs won't build
 * - `holds`: `{ "5.8": "v5.8.2" }` keeps a minor line at that tag, e.g. after rolling its Worker
 *   back with `wrangler rollback`, until the hold is removed. A hold on the newest minor line holds
 *   `warp-drive.io` too.
 * - `stableMirror`: whether to deploy `docs-stable` at `warp-drive.io`. Off until the cutover from
 *   the gh-pages site: Cloudflare can't attach a domain whose DNS points elsewhere. The switcher's
 *   "latest" entry links to `warp-drive.io` either way.
 */
import {
  compareVersions,
  type DocsVersionsManifest,
  FIRST_DOCS_MAJOR,
  manifestFromLines,
  minorLineOrigin,
  parseStableTag,
  parseVersionsManifest,
  STABLE_ORIGIN,
  type StableVersion,
} from './docs-versions.ts';

export const STABLE_WORKER = 'docs-stable';
export const VERSIONS_WORKER = 'docs-versions';
/** The file every deploy writes into a site, naming the tag and commit it was built from. */
export const BUILD_INFO_FILE = 'docs-build.json';

export interface ReleaseDocsConfig {
  floor: { major: number; minor: number };
  skip: string[];
  holds: Record<string, string>;
  stableMirror: boolean;
}

/** A release tag and the commit it points at (peeled, for an annotated tag). */
export interface ReleaseTag {
  tag: string;
  sha: string;
}

/** What a site's `docs-build.json` says it was built from. */
export interface BuildInfo {
  tag: string;
  sha: string;
}

export interface SiteTarget {
  worker: string;
  /** e.g. `https://v5-9.warp-drive.io`, no trailing slash */
  origin: string;
  tag: string;
  sha: string;
  /** a pinned copy: everything but `warp-drive.io`, which search engines should not index */
  pinned: boolean;
}

export interface Excluded {
  tag: string;
  reason: string;
}

export interface DesiredState {
  /** each minor line's site, newest line first, then `docs-stable` (if `stableMirror` is on) */
  sites: SiteTarget[];
  manifest: DocsVersionsManifest;
  latestTag: string | null;
  /** stable tags at or above the floor that get no site, and why */
  excluded: Excluded[];
}

export interface ReleaseDocsPlan {
  /** sites to deploy, in order: minor lines first, `docs-stable` last */
  deploy: SiteTarget[];
  /** each distinct release to build for `deploy` */
  builds: ReleaseTag[];
  /** the manifest to publish, or null if the live one already matches */
  manifest: DocsVersionsManifest | null;
  latestTag: string | null;
  excluded: Excluded[];
  /** sites that already show the right release */
  upToDate: string[];
  /** sites held back because their tag now points at another commit; see `planReleaseDocs` */
  moved: MovedTag[];
}

export interface MovedTag {
  worker: string;
  tag: string;
  /** the commit the site was built from */
  deployed: string;
  /** the commit the tag points at now */
  now: string;
}

const MINOR_KEY = /^(\d+)\.(\d+)$/;

function minorKey(version: Pick<StableVersion, 'major' | 'minor'>): string {
  return `${version.major}.${version.minor}`;
}

export function minorLineWorker(version: Pick<StableVersion, 'major' | 'minor'>): string {
  return `docs-v${version.major}-${version.minor}`;
}

/** Validates `release-docs.json`; throws with what is wrong, so a bad edit fails the run loudly. */
export function parseReleaseDocsConfig(data: unknown): ReleaseDocsConfig {
  if (!data || typeof data !== 'object') throw new Error('release-docs.json must be an object');
  const { floor, skip = [], holds = {}, stableMirror = false } = data as Record<string, unknown>;

  const floorMatch = typeof floor === 'string' ? MINOR_KEY.exec(floor) : null;
  if (!floorMatch)
    throw new Error(`release-docs.json "floor" must be a minor line like "5.9", got ${JSON.stringify(floor)}`);

  if (!Array.isArray(skip) || !skip.every((tag) => typeof tag === 'string' && parseStableTag(tag))) {
    throw new Error('release-docs.json "skip" must be a list of stable tags like "v5.9.0"');
  }

  if (!holds || typeof holds !== 'object' || Array.isArray(holds)) {
    throw new Error('release-docs.json "holds" must be an object like { "5.8": "v5.8.2" }');
  }
  for (const [line, tag] of Object.entries(holds)) {
    const version = typeof tag === 'string' ? parseStableTag(tag) : null;
    if (!MINOR_KEY.test(line) || !version || minorKey(version) !== line) {
      throw new Error(
        `release-docs.json hold ${JSON.stringify(line)}: ${JSON.stringify(tag)} must be a tag of that minor line`
      );
    }
  }

  if (typeof stableMirror !== 'boolean') throw new Error('release-docs.json "stableMirror" must be true or false');

  return {
    floor: { major: Number(floorMatch[1]), minor: Number(floorMatch[2]) },
    skip: skip as string[],
    holds: holds as Record<string, string>,
    stableMirror,
  };
}

function belowFloor(version: StableVersion, floor: ReleaseDocsConfig['floor']): boolean {
  return version.major < floor.major || (version.major === floor.major && version.minor < floor.minor);
}

/**
 * Which release each site should show. `published` holds the versions (`5.9.1`, no `v`) that are
 * on npm; a tag counts as released only once it is published.
 */
export function desiredState(
  tags: ReleaseTag[],
  published: ReadonlySet<string>,
  config: ReleaseDocsConfig
): DesiredState {
  const excluded: Excluded[] = [];
  const candidates = new Map<string, { version: StableVersion; sha: string }>();

  for (const { tag, sha } of tags) {
    const version = parseStableTag(tag);
    // canary and beta tags, older majors, and lines below the floor never get a site
    if (!version || version.major < FIRST_DOCS_MAJOR || belowFloor(version, config.floor)) continue;
    if (config.skip.includes(tag)) {
      excluded.push({ tag, reason: 'listed in "skip" in release-docs.json' });
      continue;
    }
    if (!published.has(tag.slice(1))) {
      excluded.push({ tag, reason: 'not published on npm' });
      continue;
    }
    candidates.set(tag, { version, sha });
  }

  const lines = new Map<string, { version: StableVersion; sha: string }>();
  for (const candidate of candidates.values()) {
    const key = minorKey(candidate.version);
    const current = lines.get(key);
    if (!current || compareVersions(candidate.version, current.version) > 0) lines.set(key, candidate);
  }

  for (const [key, tag] of Object.entries(config.holds)) {
    const held = candidates.get(tag);
    if (!held) {
      throw new Error(`release-docs.json holds ${key} at ${tag}, which is not a released tag at or above the floor`);
    }
    const newest = lines.get(key);
    if (newest && newest.version.tag !== tag) {
      excluded.push({ tag: newest.version.tag, reason: `${key} is held at ${tag} in release-docs.json` });
    }
    lines.set(key, held);
  }

  const ordered = [...lines.values()].sort((a, b) => compareVersions(b.version, a.version));
  const sites: SiteTarget[] = ordered.map(({ version, sha }) => ({
    worker: minorLineWorker(version),
    origin: minorLineOrigin(version),
    tag: version.tag,
    sha,
    pinned: true,
  }));

  const latest = ordered[0];
  if (latest && config.stableMirror) {
    sites.push({
      worker: STABLE_WORKER,
      origin: STABLE_ORIGIN,
      tag: latest.version.tag,
      sha: latest.sha,
      pinned: false,
    });
  }

  return {
    sites,
    manifest: manifestFromLines(ordered.map(({ version }) => version)),
    latestTag: latest?.version.tag ?? null,
    excluded,
  };
}

/** Validates a fetched `docs-build.json`; anything else counts as a site that was never deployed. */
export function parseBuildInfo(data: unknown): BuildInfo | null {
  if (!data || typeof data !== 'object') return null;
  const { tag, sha } = data as Record<string, unknown>;
  if (typeof tag !== 'string' || typeof sha !== 'string' || !parseStableTag(tag)) return null;
  return { tag, sha };
}

function sameManifest(a: DocsVersionsManifest, b: DocsVersionsManifest | null): boolean {
  return !!b && JSON.stringify(a) === JSON.stringify(b);
}

/**
 * What to deploy: every site whose live `docs-build.json` names another tag (or none), and the
 * manifest if the live one differs. `redeploy` deploys every site regardless, for when the deploy
 * itself changed (its headers, say) rather than a release.
 *
 * A site that shows the right tag but was built from another commit means the tag was moved. The
 * "All Tags" ruleset only lets the `core-data` team do that, so it is never routine: such a site is
 * held back and listed in `moved`, and the workflow fails the run so someone looks before the new
 * commit reaches readers. Dispatching with `redeploy` deploys it on purpose.
 */
export function planReleaseDocs(
  desired: DesiredState,
  live: ReadonlyMap<string, BuildInfo | null>,
  liveManifest: unknown,
  options: { redeploy?: boolean } = {}
): ReleaseDocsPlan {
  const deploy: SiteTarget[] = [];
  const upToDate: string[] = [];
  const moved: MovedTag[] = [];
  for (const site of desired.sites) {
    const current = live.get(site.worker);
    if (options.redeploy || !current || current.tag !== site.tag) {
      deploy.push(site);
    } else if (current.sha !== site.sha) {
      moved.push({ worker: site.worker, tag: site.tag, deployed: current.sha, now: site.sha });
    } else {
      upToDate.push(site.worker);
    }
  }

  const builds = new Map<string, ReleaseTag>();
  for (const site of deploy) builds.set(site.tag, { tag: site.tag, sha: site.sha });

  // Until a release at or above the floor exists, the manifest would list canary alone, and every
  // switcher would lose its link to the latest release; leave versions.json as it is instead.
  const manifestChanged =
    desired.latestTag !== null &&
    (options.redeploy || !sameManifest(desired.manifest, parseVersionsManifest(liveManifest)));

  return {
    deploy,
    builds: [...builds.values()],
    manifest: manifestChanged ? desired.manifest : null,
    latestTag: desired.latestTag,
    excluded: desired.excluded,
    upToDate,
    moved,
  };
}

/**
 * Re-checks a plan just before deploying, against the releases as they are now. A release made
 * since the plan was drawn up may have changed what a site should show: such a site is dropped,
 * and so is the manifest unless it is still what it should be. The run that release triggered
 * deploys the rest. Returns the plan to carry out and what was dropped.
 */
export function confirmPlan(plan: ReleaseDocsPlan, now: DesiredState): { plan: ReleaseDocsPlan; dropped: string[] } {
  const dropped: string[] = [];
  // Keeps the site as `now` describes it, not as the plan does: only `worker`, `tag` and `sha` are
  // compared, so everything else the deploy uses (the host above all) must come from fresh state.
  const deploy = plan.deploy.flatMap((site) => {
    const target = now.sites.find((candidate) => candidate.worker === site.worker);
    const ok = !!target && target.tag === site.tag && target.sha === site.sha;
    if (!ok) dropped.push(`${site.worker} (${site.tag}): now ${target ? target.tag : 'no longer deployed'}`);
    return ok ? [target] : [];
  });

  let manifest = plan.manifest ? now.manifest : null;
  if (plan.manifest && !sameManifest(plan.manifest, now.manifest)) {
    dropped.push(`${VERSIONS_WORKER}: the list of releases changed since the plan`);
    manifest = null;
  }

  const builds = plan.builds.filter((build) => deploy.some((site) => site.tag === build.tag));
  return { plan: { ...plan, deploy, builds, manifest }, dropped };
}
