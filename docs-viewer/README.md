# Internal Docs Viewer

## warp-drive.io

### Development

From this directory (`docs-viewer/`), with the repo's toolchain installed per
[Setting Up The Project](../guides/contributing/setting-up-the-project.md), run:

```bash
pnpm start
```

This runs `node ./src/sync-guides.ts`, which:

- builds the API docs with TypeDoc
- watches every package `src/` directory plus `guides/`, `upgrading/`, `blog/`, and
  `warp-drive-packages/memory-alpha/skills/`, re-syncing content and rebuilding API docs on change
- runs `vitepress dev` with hot reload

The sidebar is computed once, when VitePress loads its config. A page you add while the server is
running is served at its URL but does not appear in the sidebar until you restart `pnpm start`.

### Checking Links

```bash
# from the repo root
pnpm lint:docs
```

This runs `docs-viewer/src/check-content-links.ts`, which renders every page in `guides/`,
`upgrading/`, `blog/`, `rfcs/`, and `warp-drive-packages/memory-alpha/skills/` and fails on any
link whose target page or `#anchor` does not exist. CI runs it in the lint job. It does not check
package `README.md` files, which are rendered by GitHub and npm rather than by this site, and it
does not catch markdown that fails to compile; only `pnpm build` does that. The most common
compile failure is a bare `<thing>` in prose, which VitePress parses as a Vue element. Put angle
brackets in code spans.

It skips `/api/` links, because the API pages only exist once TypeDoc has run. After a build, run
`pnpm check:links --api` from this directory to also check the generated API pages in
`./docs.warp-drive.io/api/` (the site directory, not a URL) and every `/api/` link. The build's
own dead-link check does not cover that: it never checks an `#anchor`, and it misses any link in
a `::: tip <title>` container title.

### Testing The Scripts

```bash
# from this directory
pnpm test
```

This runs the `node:test` specs in `tests/`, which drive `pnpm check:links`, `pnpm build`, and
`pnpm start` against fixture trees, with stub `typedoc` and `vitepress` bins for the latter two.

### Static Preview

To preview the built site without watching for changes, build it and then serve the output:

```bash
# full TypeDoc rebuild, then vitepress build
pnpm build

# serve the built output with vitepress preview
pnpm preview
```

### LLM-Friendly Markdown

`pnpm build` also writes, via `vitepress-plugin-llms` (see `.vitepress/config.mts`):

- an LLM-friendly `.md` twin of every page next to its `.html`, so `/guides/foo` is also
  `/guides/foo.md`
- `llms.txt` (a table of contents of those twins) and `llms-full.txt` (all of them in one file)

Links in those files are absolute, using the same `HOSTNAME` env var as the sitemap
(`https://canary.warp-drive.io` when unset; the production deploy sets `https://warp-drive.io`).
A page whose source is `foo/index.md` gets the URL `/foo/` but the twin `/foo.md`, so after the
build `src/emit-index-markdown.ts` also copies that twin to `/foo/index.md`. The **Copy page**
button on every page (`.vitepress/theme/CopyPageButton.vue`) fetches the twin for the current URL.
The human-facing summary is [`llm-docs.md`](./docs.warp-drive.io/llm-docs.md); agents get the same
rules from the `docs/read-the-docs-as-markdown` skill in `@warp-drive/memory-alpha`.

A page's frontmatter `description` becomes the text after its link in `llms.txt`, and content
wrapped in `<llm-only>` or `<llm-exclude>` tags is kept for or dropped from the Markdown outputs
respectively (and the reverse for the HTML site); see
[Writing Guides](../guides/contributing/writing-documentation/writing-guides.md#frontmatter-and-agent-only-content).
To validate a deployment, `npx llms-txt-check https://warp-drive.io` fetches the served `llms.txt`
and every URL it lists, and exits nonzero if any stopped serving.

Three things to know when testing this locally:

- Only `pnpm build` produces the twins and `llms*.txt`. The `pnpm start` dev server does not.
- The site's service worker answers navigations with `index.html` unless the URL is on its
  denylist, and `.md`/`.txt` were only added to that list in September 2026. A browser still
  holding an older worker gets a VitePress 404 for the first `.md` navigation, updates the worker
  in the background, and works from the next load on. When testing, unregister the worker first
  (DevTools → Application → Service Workers) rather than chasing a cache that isn't there.
- `pnpm preview` snapshots file sizes when it starts. After a rebuild, restart it, or it serves the
  new `sw.js` with the old `Content-Length` and the browser installs a truncated worker.

### PR Preview

Pull requests from branches in this repository labeled `:label: doc`, `:label: feat`, or `:label: rfc` (the label names literally
contain `:label:`), and any pull request a maintainer labels `docs-preview`, get a full build of the site deployed as a Cloudflare Workers Preview at `https://pr-<number>-warp-drive-docs.<subdomain>.workers.dev/`, linked from a
sticky comment on the PR. The preview deploys as soon as one of those labels is added and redeploys on each
push. Pull requests from forks only get one once a maintainer adds the `docs-preview` label by hand, and the label is taken off again after each deploy, so a maintainer reviews and re-applies it for every push they want previewed. The PR's code is built by
[`docs-preview-build.yml`](../.github/workflows/docs-preview-build.yml), which has no secrets, and the result is
published as static files by [`docs-preview-deploy.yml`](../.github/workflows/docs-preview-deploy.yml), which does,
and never runs anything from the PR. The same Worker serves `canary.warp-drive.io` as its production
deployment ([`deploy.yml`](../.github/workflows/deploy.yml)).

Previews stay online after their PR closes (Cloudflare prunes the oldest once the account reaches its
limit). To take one down, for example one that should not have been published, run
`pnpm exec wrangler preview delete --name pr-<number>` from this directory with `CLOUDFLARE_API_TOKEN` and
`CLOUDFLARE_ACCOUNT_ID` set for the account that owns the Worker.

### Deploying

The latest commit on main can be deployed to [warp-drive.io](https://warp-drive.io)
by manually triggering the GithubAction in [github.com/warp-drive-data/docs](https://github.com/warp-drive-data/docs/actions/workflows/deploy.yml)

