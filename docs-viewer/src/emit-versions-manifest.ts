#!/usr/bin/env node
/**
 * Writes `versions.json`, the list of docs sites the version switcher offers, from the
 * repository's release tags.
 *
 * Usage: node src/emit-versions-manifest.ts <out-dir>
 *
 * Run by the stable release deploy into the build it publishes on warp-drive.io. It needs every
 * tag fetched (`git fetch --tags`), not only the one being released.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { buildVersionsManifest, type DocsVersionsManifest } from './docs-versions.ts';

export function emitVersionsManifest(outDir: string, tags: string[]): DocsVersionsManifest {
  const manifest = buildVersionsManifest(tags);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'versions.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

function releaseTags(): string[] {
  return execFileSync('git', ['tag', '--list', 'v*'], { encoding: 'utf8' }).split('\n').filter(Boolean);
}

if (import.meta.main) {
  const outDir = process.argv[2];
  if (!outDir) {
    console.error('usage: emit-versions-manifest.ts <out-dir>');
    process.exit(1);
  }
  const manifest = emitVersionsManifest(outDir, releaseTags());
  console.log(`wrote ${join(outDir, 'versions.json')} with ${manifest.versions.length} versions`);
}
