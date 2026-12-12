#!/usr/bin/env bash
# Pre-flight for a docs build directory about to be uploaded to Cloudflare Workers as static assets.
#
# Usage: check-dist.sh <dir> [--untrusted]
#
# Always: fail on symlinks, fail when the build exceeds Workers' free-plan static asset limits
# (20,000 files per version, 25 MiB per file) so the failure names the limit instead of
# surfacing as an opaque API error, and print the totals so growth is visible in the job log.
#
# --untrusted (a build produced by a pull request, possibly from a fork): additionally strip
# the files Cloudflare treats as configuration rather than static content (`_headers`,
# `_redirects`, `.assetsignore`), plus Pages-style Worker files (`_worker.js`, `_routes.json`,
# `functions/`) that are inert here but have no business in a docs build. A PR must not be able to
# change how its preview is served. Preview deploys must only ever serve static files.
set -euo pipefail

dir="${1:?usage: check-dist.sh <dir> [--untrusted]}"
mode="${2:-}"

MAX_FILES=20000
MAX_FILE_BYTES=$((25 * 1024 * 1024))

[ -d "$dir" ] || { echo "::error::$dir is not a directory" >&2; exit 1; }

if [ "$mode" = "--untrusted" ]; then
  rm -rf "$dir/_worker.js" "$dir/_routes.json" "$dir/functions" "$dir/_headers" "$dir/_redirects" "$dir/.assetsignore"
fi

if [ -n "$(find "$dir" -type l -print -quit)" ]; then
  echo "::error::build output contains symlinks, which are not deployed" >&2
  find "$dir" -type l -print | head -20 >&2
  exit 1
fi

files="$(find "$dir" -type f | wc -l)"
bytes="$(du -sb "$dir" | cut -f1)"
echo "docs build: $files files, $((bytes / 1024 / 1024)) MiB"

if [ "$files" -gt "$MAX_FILES" ]; then
  echo "::error::$files files exceeds the Cloudflare Workers static asset limit of $MAX_FILES per version" >&2
  exit 1
fi

big="$(find "$dir" -type f -size +"${MAX_FILE_BYTES}c" -print | head -5)"
if [ -n "$big" ]; then
  echo "::error::files over 25 MiB exceed the Cloudflare per-file limit:" >&2
  echo "$big" >&2
  exit 1
fi
