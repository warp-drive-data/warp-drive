/**
 * Which docs site a build is, and which other docs sites the version switcher offers.
 *
 * Every docs site is its own Cloudflare Worker on its own host:
 *
 * - `warp-drive.io` mirrors the latest stable release
 * - `v<major>-<minor>.warp-drive.io` keeps each stable minor line, built from its newest tag
 * - `canary.warp-drive.io` is built from `main`
 * - each PR preview is a Worker Preview on `workers.dev`
 *
 * The list of versions can't be fixed at build time, or an older site would never learn about
 * newer releases. So the release docs deploy (src/release-docs.ts) publishes a `versions.json`
 * manifest from its own small Worker on `versions.warp-drive.io` (see `manifestFromLines`), and
 * the switcher fetches it when the page loads. It has a host of its own so that a patch to an
 * older minor line can update the list without redeploying the latest release.
 * `fallbackManifest` is what a build offers until that fetch succeeds, or if it fails.
 *
 * This module runs in the browser too (theme/VersionSwitcher.vue), so it must not import Node APIs.
 */

export const STABLE_ORIGIN = 'https://warp-drive.io';
export const CANARY_ORIGIN = 'https://canary.warp-drive.io';
export const VERSIONS_ORIGIN = 'https://versions.warp-drive.io';
export const VERSIONS_MANIFEST_URL = `${VERSIONS_ORIGIN}/versions.json`;

/** Docs for majors before this one live elsewhere, so their tags never get a docs site here. */
export const FIRST_DOCS_MAJOR = 5;

export type DocsChannel = 'stable' | 'canary' | 'pr';

export interface DocsBuild {
  channel: DocsChannel;
  /** what the switcher's button shows, e.g. `v5.9.1`, `canary · 1a2b3c4`, `PR #123 · 1a2b3c4` */
  label: string;
  /** the exact tag for a stable build */
  tag?: string;
  /** the commit, shortened, for canary and PR builds */
  sha?: string;
  /** the PR number, for a PR preview */
  pr?: number;
  /** the latest stable release when this was built, so the fallback list can name it */
  latestTag?: string;
}

export type DocsVersionKind = 'latest' | 'canary' | 'stable';

export interface DocsVersion {
  kind: DocsVersionKind;
  /** what the switcher lists, e.g. `latest (v5.9.1)`, `canary`, `v5.8.2` */
  label: string;
  /** the site's origin, no trailing slash */
  url: string;
  /** for `latest` and `stable` entries, the tag the site was built from */
  tag?: string;
}

export interface DocsVersionsManifest {
  versions: DocsVersion[];
}

export interface StableVersion {
  tag: string;
  major: number;
  minor: number;
  patch: number;
}

const STABLE_TAG = /^v(\d+)\.(\d+)\.(\d+)$/;

/** Parses a stable release tag (`v5.9.1`). Anything else, prereleases included, returns null. */
export function parseStableTag(tag: string): StableVersion | null {
  const match = STABLE_TAG.exec(tag.trim());
  if (!match) return null;
  return { tag: tag.trim(), major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) };
}

export function compareVersions(a: StableVersion, b: StableVersion): number {
  return a.major - b.major || a.minor - b.minor || a.patch - b.patch;
}

/** The host a stable minor line is pinned at: `v5.9.x` → `https://v5-9.warp-drive.io`. */
export function minorLineOrigin(version: Pick<StableVersion, 'major' | 'minor'>): string {
  return `https://v${version.major}-${version.minor}.warp-drive.io`;
}

/**
 * The newest tag of each stable minor line that gets docs, newest line first. Prerelease tags
 * (canary `-alpha.N`, `-beta.N`) and majors before `FIRST_DOCS_MAJOR` are left out.
 */
export function newestTagPerMinor(tags: Iterable<string>): StableVersion[] {
  const lines = new Map<string, StableVersion>();
  for (const tag of tags) {
    const version = parseStableTag(tag);
    if (!version || version.major < FIRST_DOCS_MAJOR) continue;
    const key = `${version.major}.${version.minor}`;
    const current = lines.get(key);
    if (!current || compareVersions(version, current) > 0) lines.set(key, version);
  }
  return [...lines.values()].sort((a, b) => compareVersions(b, a));
}

/**
 * The manifest published as `versions.json`: `latest`, then `canary`, then every stable minor
 * line, newest first. Built from the repository's tags, so canary releases never appear and each
 * minor line appears once, labelled with its newest tag.
 */
export function buildVersionsManifest(tags: Iterable<string>): DocsVersionsManifest {
  return manifestFromLines(newestTagPerMinor(tags));
}

/**
 * The manifest for a list of stable minor lines, newest first, each given as the tag its site
 * shows. The first line is the latest release.
 */
export function manifestFromLines(lines: StableVersion[]): DocsVersionsManifest {
  const versions: DocsVersion[] = [];
  const latest = lines[0];
  if (latest) {
    versions.push({ kind: 'latest', label: `latest (${latest.tag})`, url: STABLE_ORIGIN, tag: latest.tag });
  }
  versions.push({ kind: 'canary', label: 'canary', url: CANARY_ORIGIN });
  for (const line of lines) {
    versions.push({ kind: 'stable', label: line.tag, url: minorLineOrigin(line), tag: line.tag });
  }
  return { versions };
}

/**
 * What a build offers before `versions.json` loads, or when it can't be fetched. `latestTag` is
 * the latest release as of the build, if the build knew it.
 */
export function fallbackManifest(latestTag?: string): DocsVersionsManifest {
  const latest: DocsVersion = latestTag
    ? { kind: 'latest', label: `latest (${latestTag})`, url: STABLE_ORIGIN, tag: latestTag }
    : { kind: 'latest', label: 'latest', url: STABLE_ORIGIN };
  return {
    versions: [latest, { kind: 'canary', label: 'canary', url: CANARY_ORIGIN }],
  };
}

/**
 * Reads which site a build is from the environment the docs workflows set:
 *
 * - `DOCS_CHANNEL`: `stable`, `canary` or `pr` (default `canary`)
 * - `DOCS_TAG`: the release tag, for `stable`
 * - `DOCS_SHA`: the commit, for `canary` and `pr`
 * - `DOCS_PR`: the PR number, for `pr`
 * - `DOCS_LATEST_TAG`: the latest stable release, for any channel (optional; ignored unless it is
 *   a stable tag)
 *
 * A local build sets none of them and comes out as canary with no commit.
 */
export function docsBuildFromEnv(env: Record<string, string | undefined>): DocsBuild {
  const channel = (env.DOCS_CHANNEL || 'canary') as DocsChannel;
  const sha = env.DOCS_SHA ? env.DOCS_SHA.slice(0, 7) : undefined;
  const withSha = (label: string) => (sha ? `${label} · ${sha}` : label);
  const latest = env.DOCS_LATEST_TAG ? parseStableTag(env.DOCS_LATEST_TAG) : null;
  const extra = latest ? { latestTag: latest.tag } : {};

  switch (channel) {
    case 'stable': {
      const tag = env.DOCS_TAG;
      if (!tag || !parseStableTag(tag)) {
        throw new Error(`DOCS_CHANNEL=stable needs DOCS_TAG set to a stable release tag (vX.Y.Z), got "${tag ?? ''}"`);
      }
      return { channel, label: tag, tag, ...extra };
    }
    case 'pr': {
      const pr = Number(env.DOCS_PR);
      if (!Number.isInteger(pr) || pr <= 0) {
        throw new Error(`DOCS_CHANNEL=pr needs DOCS_PR set to the PR number, got "${env.DOCS_PR ?? ''}"`);
      }
      return { channel, label: withSha(`PR #${pr}`), pr, sha, ...extra };
    }
    case 'canary':
      return { channel, label: withSha('canary'), sha, ...extra };
    default:
      throw new Error(`DOCS_CHANNEL must be stable, canary or pr, got "${String(channel)}"`);
  }
}

/** Whether a manifest entry is the site this build is. */
export function isCurrentVersion(build: DocsBuild, version: DocsVersion): boolean {
  switch (build.channel) {
    case 'canary':
      return version.kind === 'canary';
    case 'stable': {
      if (version.kind !== 'stable' || !version.tag || !build.tag) return false;
      const a = parseStableTag(version.tag);
      const b = parseStableTag(build.tag);
      return !!a && !!b && a.major === b.major && a.minor === b.minor;
    }
    case 'pr':
      return false;
  }
}

/**
 * Validates a fetched `versions.json`. Anything malformed yields null, and the switcher keeps
 * the fallback list; only https URLs on warp-drive.io are accepted, so a bad manifest can't
 * send readers anywhere else.
 */
export function parseVersionsManifest(data: unknown): DocsVersionsManifest | null {
  if (!data || typeof data !== 'object' || !Array.isArray((data as DocsVersionsManifest).versions)) return null;
  const versions: DocsVersion[] = [];
  for (const entry of (data as DocsVersionsManifest).versions) {
    if (!entry || typeof entry !== 'object') return null;
    const { kind, label, url, tag } = entry;
    if (kind !== 'latest' && kind !== 'canary' && kind !== 'stable') return null;
    if (typeof label !== 'string' || typeof url !== 'string') return null;
    if (tag !== undefined && typeof tag !== 'string') return null;
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return null;
    }
    if (parsed.protocol !== 'https:') return null;
    if (parsed.hostname !== 'warp-drive.io' && !parsed.hostname.endsWith('.warp-drive.io')) return null;
    versions.push({ kind, label, url: parsed.origin, ...(tag ? { tag } : {}) });
  }
  return { versions };
}
