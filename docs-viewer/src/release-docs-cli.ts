#!/usr/bin/env node
/**
 * The IO half of the release docs deploy; the decisions are in release-docs.ts, which explains how
 * the deploy works. Run by .github/workflows/docs-release.yml, always from `main`'s copy.
 *
 *   node src/release-docs-cli.ts plan [--redeploy] --out <plan.json>
 *     Reads the release tags (git ls-remote), npm, and each live site's docs-build.json, and writes
 *     what to deploy. Writes `plan` (the same plan, as one line of JSON), `builds`, `has_builds`,
 *     `has_work`, `has_moved` and `latest_tag` to $GITHUB_OUTPUT and a summary to $GITHUB_STEP_SUMMARY when
 *     those are set. The workflow hands the plan to its deploy job as that job output, not as an
 *     artifact: the build jobs run release code, and an artifact is something a job can replace.
 *
 *   node src/release-docs-cli.ts confirm --plan <plan.json> --out <confirmed.json>
 *     Re-reads the tags and npm just before deploying and drops anything a newer release changed.
 *
 *   node src/release-docs-cli.ts stage --plan <confirmed.json> --builds <dir> --out <dir>
 *     Lays out one directory per Worker to deploy, in deploy order: the site's files (copied from
 *     <dir>/docs-release-<tag>, already stripped by check-dist.sh --untrusted), the trusted
 *     `_headers` and docs-build.json, and a wrangler.json. Lists them in <out>/order.tsv.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { VERSIONS_MANIFEST_URL, VERSIONS_ORIGIN } from './docs-versions.ts';
import {
  BUILD_INFO_FILE,
  type BuildInfo,
  confirmPlan,
  desiredState,
  type DesiredState,
  parseBuildInfo,
  parseReleaseDocsConfig,
  planReleaseDocs,
  type ReleaseDocsPlan,
  type ReleaseTag,
  type SiteTarget,
  VERSIONS_WORKER,
} from './release-docs.ts';

const PACKAGE_DIR = fileURLToPath(new URL('..', import.meta.url));
const CONFIG_FILE = join(PACKAGE_DIR, 'release-docs.json');
/** Every release publishes this package, so its versions on npm are the releases. */
const NPM_PACKAGE = '@warp-drive/core';
/** Same as docs-viewer/wrangler.jsonc, which configures canary and the PR previews. */
const COMPATIBILITY_DATE = '2026-12-10';
const TIMEOUT_MS = 20_000;

/** Every `v*` tag on the remote with the commit it points at. */
export function parseLsRemote(output: string): ReleaseTag[] {
  const direct = new Map<string, string>();
  const peeled = new Map<string, string>();
  for (const line of output.split('\n')) {
    const [sha, ref] = line.trim().split(/\s+/);
    if (!sha || !ref?.startsWith('refs/tags/')) continue;
    const name = ref.slice('refs/tags/'.length);
    if (name.endsWith('^{}')) peeled.set(name.slice(0, -3), sha);
    else direct.set(name, sha);
  }
  return [...direct].map(([tag, sha]) => ({ tag, sha: peeled.get(tag) ?? sha }));
}

function releaseTags(remote: string): ReleaseTag[] {
  const output = execFileSync('git', ['ls-remote', '--tags', remote, 'refs/tags/v*'], { encoding: 'utf8' });
  const tags = parseLsRemote(output);
  if (!tags.length) throw new Error(`git ls-remote found no release tags on ${remote}`);
  return tags;
}

async function publishedVersions(): Promise<Set<string>> {
  const url = `https://registry.npmjs.org/${NPM_PACKAGE.replace('/', '%2F')}`;
  const response = await fetch(url, {
    headers: { accept: 'application/vnd.npm.install-v1+json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`npm answered ${response.status} for ${NPM_PACKAGE}`);
  const { versions } = (await response.json()) as { versions?: Record<string, unknown> };
  const published = new Set(Object.keys(versions ?? {}));
  // An empty answer would plan every site away; never act on it.
  if (!published.size) throw new Error(`npm lists no versions of ${NPM_PACKAGE}`);
  return published;
}

/** A JSON document from a live site, or null if it isn't there (never deployed, or unreachable). */
async function fetchJson(url: string): Promise<unknown> {
  try {
    const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) {
      console.log(`${url}: ${response.status}`);
      return null;
    }
    return await response.json();
  } catch (error) {
    console.log(`${url}: ${(error as Error).message}`);
    return null;
  }
}

async function liveBuilds(sites: SiteTarget[]): Promise<Map<string, BuildInfo | null>> {
  const entries = await Promise.all(
    sites.map(
      async (site) => [site.worker, parseBuildInfo(await fetchJson(`${site.origin}/${BUILD_INFO_FILE}`))] as const
    )
  );
  return new Map(entries);
}

async function readDesired(remote: string): Promise<DesiredState> {
  const config = parseReleaseDocsConfig(JSON.parse(readFileSync(CONFIG_FILE, 'utf8')));
  return desiredState(releaseTags(remote), await publishedVersions(), config);
}

function readPlan(file: string): ReleaseDocsPlan {
  return JSON.parse(readFileSync(file, 'utf8')) as ReleaseDocsPlan;
}

function writeJson(file: string, data: unknown): void {
  mkdirSync(dirname(resolve(file)), { recursive: true });
  writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
}

function setOutputs(outputs: Record<string, string>): void {
  const file = process.env.GITHUB_OUTPUT;
  if (!file) return;
  appendFileSync(
    file,
    Object.entries(outputs)
      .map(([key, value]) => `${key}=${value}\n`)
      .join('')
  );
}

export function summarize(plan: ReleaseDocsPlan, dropped: string[] = []): string {
  const lines = ['## Release docs', ''];
  lines.push(`Latest release: ${plan.latestTag ?? 'none'}`, '');
  if (plan.deploy.length || plan.manifest) {
    lines.push('Deploying:', '');
    for (const site of plan.deploy)
      lines.push(`- \`${site.worker}\` at ${site.origin}: ${site.tag} (${site.sha.slice(0, 7)})`);
    if (plan.manifest) lines.push(`- \`${VERSIONS_WORKER}\` at ${VERSIONS_ORIGIN}: versions.json`);
  } else if (!plan.latestTag) {
    lines.push('Nothing to deploy: no release at or above the floor in release-docs.json is published yet.');
  } else {
    lines.push('Nothing to deploy: every site shows the release it should.');
  }
  if (plan.moved.length) {
    lines.push('', 'Held back, because their tag now points at another commit:', '');
    for (const { worker, tag, deployed, now } of plan.moved) {
      lines.push(
        `- \`${worker}\`: ${tag} was built from ${deployed.slice(0, 7)}, and now points at ${now.slice(0, 7)}`
      );
    }
    lines.push(
      '',
      'Only the `core-data` team can move a tag. If the move was intended, dispatch this workflow with `redeploy` to deploy the new commit; otherwise move the tag back.'
    );
  }
  if (plan.upToDate.length) lines.push('', `Up to date: ${plan.upToDate.map((worker) => `\`${worker}\``).join(', ')}`);
  if (plan.excluded.length) {
    lines.push('', 'Not deployed:', '');
    for (const { tag, reason } of plan.excluded) lines.push(`- ${tag}: ${reason}`);
  }
  if (dropped.length) {
    lines.push('', 'Dropped because a newer release changed them (the run it triggered deploys them):', '');
    for (const entry of dropped) lines.push(`- ${entry}`);
  }
  return `${lines.join('\n')}\n`;
}

function writeSummary(text: string): void {
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
}

/** The `_headers` the deploy adds to a site. Builds can't bring their own: check-dist.sh strips them. */
export function siteHeaders(site: SiteTarget): string {
  const rules: string[] = [];
  if (site.pinned) rules.push('/*', '  X-Robots-Tag: noindex');
  rules.push(`/${BUILD_INFO_FILE}`, '  Cache-Control: no-store');
  return `${rules.join('\n')}\n`;
}

export const VERSIONS_HEADERS = [
  '/versions.json',
  '  Access-Control-Allow-Origin: *',
  '  Cache-Control: public, max-age=300',
  '  X-Robots-Tag: noindex',
  '',
].join('\n');

export function siteWranglerConfig(site: SiteTarget): object {
  return {
    name: site.worker,
    compatibility_date: COMPATIBILITY_DATE,
    assets: {
      directory: './dist',
      // VitePress `cleanUrls`: serve /guides/foo from guides/foo.html
      html_handling: 'auto-trailing-slash',
      not_found_handling: '404-page',
    },
    workers_dev: false,
    preview_urls: false,
    routes: [{ pattern: new URL(site.origin).hostname, custom_domain: true }],
  };
}

export function versionsWranglerConfig(): object {
  return {
    name: VERSIONS_WORKER,
    compatibility_date: COMPATIBILITY_DATE,
    assets: { directory: './dist', not_found_handling: 'none' },
    workers_dev: false,
    preview_urls: false,
    routes: [{ pattern: new URL(VERSIONS_ORIGIN).hostname, custom_domain: true }],
  };
}

function stage(plan: ReleaseDocsPlan, buildsDir: string, outDir: string): string[] {
  mkdirSync(outDir, { recursive: true });
  const order: string[] = [];
  plan.deploy.forEach((site, index) => {
    const source = join(buildsDir, `docs-release-${site.tag}`);
    if (!existsSync(source)) throw new Error(`no build of ${site.tag} at ${source}`);
    const dir = join(outDir, `${String(index).padStart(2, '0')}-${site.worker}`);
    cpSync(source, join(dir, 'dist'), { recursive: true });
    writeFileSync(join(dir, 'dist', '_headers'), siteHeaders(site));
    writeJson(join(dir, 'dist', BUILD_INFO_FILE), { tag: site.tag, sha: site.sha } satisfies BuildInfo);
    writeJson(join(dir, 'wrangler.json'), siteWranglerConfig(site));
    order.push(`${dir}\t${site.worker}\t${site.tag}`);
  });
  if (plan.manifest) {
    const dir = join(outDir, `${String(plan.deploy.length).padStart(2, '0')}-${VERSIONS_WORKER}`);
    writeJson(join(dir, 'dist', 'versions.json'), plan.manifest);
    writeFileSync(join(dir, 'dist', '_headers'), VERSIONS_HEADERS);
    writeJson(join(dir, 'wrangler.json'), versionsWranglerConfig());
    order.push(`${dir}\t${VERSIONS_WORKER}\tversions.json`);
  }
  writeFileSync(join(outDir, 'order.tsv'), order.map((line) => `${line}\n`).join(''));
  return order;
}

async function main(): Promise<void> {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      out: { type: 'string' },
      plan: { type: 'string' },
      builds: { type: 'string' },
      remote: { type: 'string', default: 'origin' },
      redeploy: { type: 'boolean', default: false },
    },
  });
  const [command] = positionals;
  const required = (name: 'out' | 'plan' | 'builds'): string => {
    const value = values[name];
    if (!value) throw new Error(`${command} needs --${name}`);
    return value;
  };

  switch (command) {
    case 'plan': {
      const desired = await readDesired(values.remote);
      const live = await liveBuilds(desired.sites);
      const plan = planReleaseDocs(desired, live, await fetchJson(VERSIONS_MANIFEST_URL), {
        redeploy: values.redeploy,
      });
      writeJson(required('out'), plan);
      setOutputs({
        plan: JSON.stringify(plan),
        builds: JSON.stringify(plan.builds),
        has_builds: String(plan.builds.length > 0),
        has_work: String(plan.deploy.length > 0 || plan.manifest !== null),
        has_moved: String(plan.moved.length > 0),
        latest_tag: plan.latestTag ?? '',
      });
      writeSummary(summarize(plan));
      return;
    }
    case 'confirm': {
      const { plan, dropped } = confirmPlan(readPlan(required('plan')), await readDesired(values.remote));
      writeJson(required('out'), plan);
      if (dropped.length) writeSummary(summarize(plan, dropped));
      return;
    }
    case 'stage': {
      const order = stage(readPlan(required('plan')), required('builds'), required('out'));
      console.log(order.length ? order.join('\n') : 'nothing to deploy');
      return;
    }
    default:
      throw new Error(
        'usage: release-docs-cli.ts plan|confirm|stage [options]; see the comment at the top of this file'
      );
  }
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
