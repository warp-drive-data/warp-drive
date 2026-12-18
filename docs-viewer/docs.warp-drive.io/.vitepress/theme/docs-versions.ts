/**
 * The version switcher's state, shared by VersionSwitcher.vue and VersionBanner.vue.
 *
 * `__DOCS_BUILD__` is which site this build is, set by config.mts from the docs workflows'
 * environment (see `docsBuildFromEnv` in src/docs-versions.ts). The list of other sites starts as
 * the fallback baked into the build and is replaced by `versions.json` from versions.warp-drive.io once it
 * loads, so an older site still offers releases made after it was built.
 */
import { ref } from 'vue';

import {
  type DocsBuild,
  type DocsVersion,
  fallbackManifest,
  isCurrentVersion,
  parseStableTag,
  parseVersionsManifest,
  VERSIONS_MANIFEST_URL,
} from '../../../src/docs-versions.ts';

declare const __DOCS_BUILD__: DocsBuild;

export const DOCS_BUILD: DocsBuild = __DOCS_BUILD__;

const versions = ref<DocsVersion[]>(fallbackManifest(DOCS_BUILD.latestTag).versions);
let loading: Promise<void> | null = null;

/** Fetches `versions.json` once per page load; call from `onMounted` only, never during SSR. */
export function loadVersions(): Promise<void> {
  loading ??= fetch(VERSIONS_MANIFEST_URL, { credentials: 'omit' })
    .then((response) => (response.ok ? response.json() : null))
    .then((data) => {
      const manifest = parseVersionsManifest(data);
      if (manifest && manifest.versions.length) versions.value = manifest.versions;
    })
    .catch(() => {
      // offline, blocked, or not published yet: keep the fallback list
    });
  return loading;
}

export function useVersions() {
  return versions;
}

/**
 * The entry for the site being viewed. The latest release is deployed to both warp-drive.io and
 * its minor line's host, so the origin decides first; the build's own channel and tag decide on
 * any other host (a local preview, a workers.dev URL).
 */
export function currentVersion(list: DocsVersion[], origin: string): DocsVersion | undefined {
  return (
    list.find((version) => version.url === origin) ?? list.find((version) => isCurrentVersion(DOCS_BUILD, version))
  );
}

/** The latest stable release in the list, if it has one. */
export function latestVersion(list: DocsVersion[]): DocsVersion | undefined {
  return list.find((version) => version.kind === 'latest');
}

/** Whether this build is an older minor line than the latest release in the list. */
export function isOutdated(list: DocsVersion[]): boolean {
  if (DOCS_BUILD.channel !== 'stable' || !DOCS_BUILD.tag) return false;
  const latest = latestVersion(list);
  const own = parseStableTag(DOCS_BUILD.tag);
  const newest = latest?.tag ? parseStableTag(latest.tag) : null;
  if (!own || !newest) return false;
  return own.major < newest.major || (own.major === newest.major && own.minor < newest.minor);
}

/** The page at `location` (the browser's `window.location`) on another version's site. */
export function sameUrlOn(version: DocsVersion, location: { pathname: string; search: string; hash: string }): string {
  const { pathname, search, hash } = location;
  return `${version.url}${pathname}${search}${hash}`;
}
