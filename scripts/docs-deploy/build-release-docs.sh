#!/usr/bin/env bash
# Builds a release's docs as a throwaway user that has no sudo, and copies the result out.
#
# Usage: build-release-docs.sh <checkout> <out-dir>
#
# Run by the `build` job of .github/workflows/docs-release.yml. That job runs in `main`'s cache
# scope (a `workflow_run` or `workflow_dispatch` run on `main`), and the release's own code (its
# install and build scripts, VitePress config, theme) runs here. As the runner's own user, with the
# sudo every hosted runner grants, that code could read the Actions runtime token out of the
# runner's memory and use it to write cache entries that `main`'s other workflows restore, or to
# replace this run's other artifacts. As a separate user without sudo it can do neither: it can't
# read another user's processes or the runner's home, and it gets only the variables listed below.
#
# The tools come from the job's own setup (`pnpm/setup`, which installs pnpm and the runtimes the
# release's package.json asks for into $PNPM_HOME): every executable there is copied somewhere the
# build user can run it. The checkout is copied into the build user's home, built there, and its
# `docs.warp-drive.io/.vitepress/dist` copied to <out-dir>, which must hold only regular files and
# directories (so a symlink can't make the artifact upload read the runner's own files).
#
# Passes through BASE, HOSTNAME, DOCS_CHANNEL, DOCS_TAG, DOCS_LATEST_TAG, GITHUB_TOKEN and
# GITHUB_REPOSITORY. GITHUB_TOKEN is the job's read-only token, which can't write caches or
# artifacts.
set -euo pipefail

checkout="$(cd "${1:?usage: build-release-docs.sh <checkout> <out-dir>}" && pwd)"
out="${2:?usage: build-release-docs.sh <checkout> <out-dir>}"

user=release-docs-build
tools=/opt/release-docs-build/bin
home="/home/$user"
src="$home/src"
dist="$src/docs-viewer/docs.warp-drive.io/.vitepress/dist"

id "$user" >/dev/null 2>&1 || sudo useradd --create-home --shell /bin/bash "$user"
# The runner keeps its own files (its credentials included) under its user's home; make sure the
# build user can't even look inside, whatever the image's default permissions are.
sudo chmod o-rwx "$HOME"

pnpm_home="${PNPM_HOME:?PNPM_HOME is not set; run pnpm/setup first}"
sudo rm -rf /opt/release-docs-build
sudo mkdir -p "$tools"
declare -A copied=()
for path in "$pnpm_home"/* "$pnpm_home"/bin/*; do
  [ -f "$path" ] && [ -x "$path" ] || continue
  real="$(readlink -f "$path")"
  dir="$(dirname "$real")"
  # the whole directory, once: some pnpm builds keep a bundled dist/ next to the executable
  if [ -z "${copied[$dir]+set}" ]; then
    copied[$dir]="/opt/release-docs-build/${#copied[@]}"
    sudo cp -a "$dir" "${copied[$dir]}"
  fi
  sudo ln -sfn "${copied[$dir]}/$(basename "$real")" "$tools/$(basename "$path")"
done
for tool in node pnpm; do
  [ -e "$tools/$tool" ] || { echo "::error::pnpm/setup installed no $tool in $pnpm_home" >&2; exit 1; }
done
sudo chmod -R a+rX /opt/release-docs-build

sudo rm -rf "$src"
sudo cp -a "$checkout/." "$src"
sudo chown -R "$user:$user" "$src"

vars=(HOME="$home" PATH="$tools:/usr/local/bin:/usr/bin:/bin" CI=true LANG=C.UTF-8)
for name in BASE HOSTNAME DOCS_CHANNEL DOCS_TAG DOCS_LATEST_TAG GITHUB_TOKEN GITHUB_REPOSITORY; do
  if [ -n "${!name+set}" ]; then vars+=("$name=${!name}"); fi
done

as_build_user() {
  sudo -u "$user" env -i "${vars[@]}" bash -c "cd '$src' && $1"
}

# a sanity check that the copied tools run as that user, so a setup change fails here, clearly
as_build_user 'node --version && pnpm --version'
status=0
as_build_user 'pnpm install --frozen-lockfile && cd docs-viewer && pnpm run build' || status=$?

# nothing the build started may outlive it, or race the copy below
sudo pkill -KILL -u "$user" || true
[ "$status" -eq 0 ] || exit "$status"

[ -d "$dist" ] || { echo "::error::the build left no $dist" >&2; exit 1; }
sudo rm -rf "$out"
sudo cp -a "$dist" "$out"
odd="$(sudo find "$out" ! -type f ! -type d -print | head -20)"
if [ -n "$odd" ]; then
  echo "::error::the build output holds something other than files and directories:" >&2
  echo "$odd" >&2
  exit 1
fi
sudo chown -R "$(id -u):$(id -g)" "$out"
