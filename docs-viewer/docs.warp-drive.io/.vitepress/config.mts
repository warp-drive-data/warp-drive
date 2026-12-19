import { footnote } from '@mdit/plugin-footnote';
import { withPwa } from '@vite-pwa/vitepress';
import { createRequire } from 'node:module';
import { defineConfig, type DefaultTheme, type Plugin } from 'vitepress';
import { withMermaid } from 'vitepress-plugin-mermaid';
import { tabsMarkdownPlugin } from 'vitepress-plugin-tabs';

import { docsBuildFromEnv } from '../../src/docs-versions.ts';
import { BLOG_FEED_PATH, emitBlogFeed } from '../../src/emit-blog-feed.ts';
import {
  draftPages,
  getBlogStructure,
  getGuidesStructure,
  getRfcsStructure,
  getSkillsStructure,
  getUpgradingStructure,
  legacyDocsPackageNames,
  legacyGuidePages,
  postProcessApiDocs,
} from '../../src/site-utils.ts';

// Legacy API pages stay out of llms.txt and llms-full.txt so an agent working on a modern app isn't
// steered toward Models, Adapters, or packages that only re-export modern ones.
// src/emit-legacy-llms.ts lists them in llms-legacy.txt and llms-legacy-full.txt instead, and each
// page keeps its `.md` twin.
// The plugin matches the path it publishes a page to, and it publishes a package's `index.md`
// landing page as `api/<name>.md`, so that form is listed alongside the pages under it.
const LEGACY_API_PAGES = legacyDocsPackageNames().flatMap((name) => [`api/${name}.md`, `api/${name}/**`]);
// Guides whose frontmatter sets `legacy: true` follow the same route, and draft pages stay out of
// every llms file while keeping their page and `.md` twin. Both are matched by the path the plugin
// publishes them to.
const LLMS_TXT_IGNORED = [...LEGACY_API_PAGES, ...legacyGuidePages().map((page) => page.published), ...draftPages()];
const LEGACY_PACKAGE_LIST = legacyDocsPackageNames()
  .map((name) => `\`${name}\``)
  .join(', ');
const SITE_ORIGIN = (process.env.HOSTNAME || 'https://canary.warp-drive.io').replace(/\/$/, '');
// VitePress doesn't prefix `head` hrefs with `base`, so the feed link carries it explicitly to stay
// correct on PR previews, which are served from a sub-path.
const SITE_BASE = (process.env.BASE || '/').replace(/\/?$/, '/');

// Which docs site this build is (stable release, canary or PR preview), for the version switcher
// in theme/VersionSwitcher.vue. The docs workflows set DOCS_CHANNEL and friends; see
// src/docs-versions.ts.
const DOCS_BUILD = docsBuildFromEnv(process.env);

const TypeDocSidebar = await postProcessApiDocs();

import svgJar from '@svg-jar/plugin/vite';
import { ViteImageOptimizer } from 'vite-plugin-image-optimizer';
import { groupIconMdPlugin, groupIconVitePlugin } from 'vitepress-plugin-group-icons';
import llmstxt from 'vitepress-plugin-llms';

const require = createRequire(import.meta.url);

const GuidesStructure = await getGuidesStructure();
const SkillsStructure = await getSkillsStructure();
const UpgradingStructure = await getUpgradingStructure();
const BlogStructure = await getBlogStructure();
const RfcsStructure = await getRfcsStructure();

// insert the Skills section right below "The Manual" in the guides sidebar
const sidebarItems = [...GuidesStructure.paths];
const theManualIndex = sidebarItems.findIndex((item) => item.text === 'The Manual');
sidebarItems.splice(theManualIndex + 1, 0, {
  text: 'Skills',
  link: '/skills/index.md',
  collapsed: true,
  items: SkillsStructure.paths,
});
// RFCs sits right below Contributing, its own top-level sidebar group (see guides/_meta.json's
// root `items` order) -- WarpDrive-specific RFCs are drafted and tracked in this repo (see
// rfcs/index.md) rather than only in emberjs/rfcs.
const contributingIndex = sidebarItems.findIndex((item) => item.text === 'Contributing');
sidebarItems.splice(contributingIndex + 1, 0, {
  text: 'RFCs',
  link: '/rfcs/index.md',
  collapsed: true,
  items: RfcsStructure.paths,
});
// Upgrading and Blog are top-level, permanent-URL sections (see /upgrading and /blog) — kept
// as their own sidebar groups alongside "The Manual" rather than nested underneath it.
sidebarItems.push(
  {
    text: 'Upgrading',
    link: '/upgrading/index.md',
    collapsed: true,
    items: UpgradingStructure.paths,
  },
  {
    text: 'Blog',
    link: '/blog/index.md',
    collapsed: true,
    items: BlogStructure.paths,
  }
);
// `getContentStructure`'s `deepConvert` (src/site-utils.ts) deliberately copies a collapsed
// sidebar group's first child's `.link` onto the group itself, so a real visitor gets a
// clickable header instead of one that only toggles the group open (e.g. "Older Packages
// (Ember Only)" borrows its "Overview" child's link, and "Setup" borrows its first child's
// link). VitePress's own sidebar renderer treats that borrowed `.link` as the header's target
// and never adds a second, separate entry for it -- but vitepress-plugin-llms's TOC walker
// does: it resolves a group with a `.link` as a leaf in its own right (see `resolveLeafItems`
// in vitepress-plugin-llms/dist/index.js), in addition to recursing into `.items`, so the same
// page is listed once for the group and again for the child it borrowed the link from. Give the
// plugin a clone of the real sidebar with that borrowed `.link` stripped wherever it only
// duplicates a link already reachable through `.items`, so llms.txt lists each page once while
// the visible sidebar (built straight from `themeConfig.sidebar` below) is untouched.
function dropBorrowedGroupLink(item: DefaultTheme.SidebarItem): DefaultTheme.SidebarItem {
  if (!Array.isArray(item.items) || item.items.length === 0) return item;
  const items = item.items.map(dropBorrowedGroupLink);
  const borrowsChildLink = typeof item.link === 'string' && items.some((child) => child.link === item.link);
  const clone = { ...item, items };
  if (borrowsChildLink) delete clone.link;
  return clone;
}
function dedupeSidebarForLlms(configSidebar: DefaultTheme.Sidebar | undefined): DefaultTheme.Sidebar | undefined {
  if (!configSidebar) return configSidebar;
  if (Array.isArray(configSidebar)) return configSidebar.map(dropBorrowedGroupLink);
  return Object.fromEntries(
    Object.entries(configSidebar).map(([base, section]) => [
      base,
      Array.isArray(section)
        ? section.map(dropBorrowedGroupLink)
        : { ...section, items: section.items.map(dropBorrowedGroupLink) },
    ])
  );
}

const plugin = groupIconVitePlugin({
  customIcon: {
    ember: 'vscode-icons:file-type-ember',
    emberjs: 'vscode-icons:file-type-ember',
    'ember.js': 'vscode-icons:file-type-ember',
    'Ember.js': 'vscode-icons:file-type-ember',
    glimmer: 'vscode-icons:file-type-glimmer',
    glimmerjs: 'vscode-icons:file-type-glimmer',
    'glimmer.js': 'vscode-icons:file-type-glimmer',
    'glimmer-ts': 'vscode-icons:file-type-glimmer',
    'glimmer-js': 'vscode-icons:file-type-glimmer',
    '.gts': 'vscode-icons:file-type-glimmer',
    '.gjs': 'vscode-icons:file-type-glimmer',
    '.hbs': 'vscode-icons:file-type-ember',
  },
}) as unknown as Plugin[];
// https://vitepress.dev/reference/site-config
// withMermaid renders ```mermaid fences as diagrams. It must wrap defineConfig directly:
// withPwa returns a Promise, so calling withMermaid on its result mutates the Promise and
// the diagrams silently never render. The plugin's published peer range predates VitePress
// 2; see the note on it in pnpm-workspace.yaml.
export default withPwa(
  withMermaid(
    defineConfig({
      title: 'WarpDrive',
      description: 'Boldly go where no App has gone before',

      markdown: {
        config(md) {
          md.use(groupIconMdPlugin);
          md.use(tabsMarkdownPlugin);
          md.use(footnote);
        },
      },

      pwa: {
        // PR previews are torn down when the PR closes, so a service worker that
        // cached them would keep serving a dead preview's assets from a visitor's
        // browser indefinitely -- skip registering one for those builds entirely.
        disable: process.env.DISABLE_PWA === 'true',
        // default is 2MB but the search index is much larger
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        workbox: {
          // This service worker is only ever built for production (see `disable`
          // above), but it registers with scope '/' -- the whole origin -- so a
          // browser that already has it installed from a prior visit to the production
          // site still has it intercepting navigations to /pr-preview/pr-<n>/ too.
          // Without this denylist, workbox's default SPA fallback serves *this*
          // service worker's own (production) index.html for those navigations
          // instead of hitting the network, and VitePress's router then renders a
          // 404 for a path it doesn't recognize -- fixed by a hard refresh only
          // because that bypasses the service worker for that one navigation.
          //
          // The same fallback also swallows a navigation to any URL the precache does not
          // know about, and the precache glob is `**/*.{js,wasm,css,html}`. So in a browser
          // that has this worker installed, typing `/guides/foo.md` into the address bar (or
          // the "View as Markdown" button doing the equivalent) got this worker's index.html
          // and a VitePress 404 instead of the Markdown twin vitepress-plugin-llms wrote,
          // while curl and a fresh browser profile got the file. Same for /llms.txt and
          // /llms-full.txt. Let those navigations through to the network.
          navigateFallbackDenylist: [/^\/pr-preview\//, /\.md$/, /\.txt$/],
          // Without these, a new service worker build (like the denylist above)
          // sits "installed but waiting" in already-open browsers indefinitely --
          // this site's minimal registerSW.js never sends the SKIP_WAITING message
          // workbox's default waiting behavior expects, and nothing else prompts a
          // visitor to reload. The still-*active* old worker keeps controlling
          // every normal navigation until every tab to the site is fully closed,
          // which reproduces as: a hard refresh (the one navigation that bypasses
          // the service worker) briefly shows the right content, then a normal
          // refresh or link click goes through the old worker again and is back to
          // 404ing. skipWaiting activates a new build the moment it installs, and
          // clientsClaim hands it control of already-open tabs immediately, so a
          // fix like the denylist above actually reaches visitors instead of
          // waiting on them to close every tab first.
          skipWaiting: true,
          clientsClaim: true,
        },
      },

      vite: {
        define: {
          __DOCS_BUILD__: JSON.stringify(DOCS_BUILD),
        },
        resolve: {
          // withMermaid injects `import Mermaid from 'vitepress-plugin-mermaid/Mermaid.vue'`
          // into VitePress's own client entry, which cannot see this package under pnpm's
          // strict layout. The plugin's README says to install with --shamefully-hoist;
          // this workspace sets `hoist: false` on purpose, so resolve the file by path.
          alias: {
            'vitepress-plugin-mermaid/Mermaid.vue': require.resolve('vitepress-plugin-mermaid/Mermaid.vue'),
          },
          // vitepress-plugin-llms's client composable (used by theme/CopyPageButton.vue) imports
          // `vue`, which is not among the plugin's own dependencies, so under `hoist: false` it is
          // not resolvable from the plugin's directory. Resolve it from this package instead.
          dedupe: ['vue'],
        },

        ssr: {
          // theme/CopyPageButton.vue imports the plugin's client composable, which itself imports
          // `vue`. VitePress externalizes node_modules during the SSR render and lets Node resolve
          // them, and under this workspace's `hoist: false` layout Node cannot find `vue` from the
          // plugin's directory (it is not one of the plugin's dependencies). Bundling the plugin's
          // client entry lets Vite resolve `vue` from this package instead.
          noExternal: ['vitepress-plugin-llms'],
        },

        optimizeDeps: {
          // mermaid depends on a chain of CommonJS packages (dayjs, @braintree/sanitize-url,
          // cytoscape, fastdom and more) that fail to import as ES modules unless they are
          // pre-bundled. The plugin lists a few by bare name, which only resolves when
          // node_modules is hoisted; this workspace sets `hoist: false`. Pre-bundling mermaid
          // itself makes esbuild inline the whole chain, so none of them are named here.
          include: ['mermaid'],
        },
        plugins: [
          // Writes llms.txt, llms-full.txt, and an LLM-friendly `.md` twin of every page next to
          // its `.html`, which the "Copy page" button (theme/CopyPageButton.vue) fetches.
          llmstxt({
            // Without this the links in llms.txt and the `url:` frontmatter of every `.md` twin
            // are root-relative (`/guides/installation.md`), which an agent that fetched the
            // file has no origin to resolve against. Same env var and fallback the sitemap uses,
            // so canary, PR previews, and production each get their own absolute URLs.
            domain: SITE_ORIGIN,
            // Shown under the title of llms.txt (the plugin defaults it to the home page tagline).
            // The legacy API pages left out of this index are only reachable from here.
            details: [
              'Comprehensive Documentation for Engineers Aiming for the Stars 💫',
              '',
              `Guides for legacy setups and API reference for ${LEGACY_PACKAGE_LIST} are indexed separately in ${SITE_ORIGIN}/llms-legacy.txt, with full text in ${SITE_ORIGIN}/llms-legacy-full.txt.`,
            ].join('\n'),
            // The plugin's default ignores `blog/*` and `blog.md`. That is the plugin author's
            // preference, not ours: the writing guides say LLMs land on these pages too, and the
            // posts under blog/<version>/ already get through because the pattern is one level deep.
            excludeBlog: false,
            // Without this, groups whose sidebar header borrows a child's link (see
            // `dedupeSidebarForLlms` above) list that child's page twice in llms.txt.
            sidebar: dedupeSidebarForLlms,
            ignoreFilesPerOutput: {
              llmsTxt: LLMS_TXT_IGNORED,
              llmsFullTxt: LLMS_TXT_IGNORED,
            },
          }),
          plugin,
          svgJar({ target: 'vue' }),
          ViteImageOptimizer({
            // // Configure optimization options for different image formats
            // png: {
            //   quality: 80,
            // },
            // jpeg: {
            //   quality: 75,
            // },
            // webp: {
            //   quality: 80,
            // },
            // avif: {
            //   quality: 70,
            // },
            // svg: {
            //   plugins: [{ name: 'removeViewBox', active: false }, { name: 'sortAttrs' }],
            // },
          }) as unknown as Plugin[],
        ],
      },

      // just until we have the guides and docs in a better state
      ignoreDeadLinks: false,

      // this won't work properly until we don't need to sync the guides
      // from the repo root into the docs-viewer
      // lastUpdated: true,

      head: [
        ['link', { rel: 'manifest', href: '/site.webmanifest' }],
        ['link', { rel: 'icon', href: '/favicon.ico', sizes: '32x32' }],
        ['link', { rel: 'icon', href: '/logos/warp-drive/prefers-color-w.svg', type: 'image/svg+xml' }],
        ['link', { rel: 'apple-touch-icon', href: '/logos/favicon/logo-yellow-square-180x180.png', type: 'image/png' }],
        [
          'link',
          {
            rel: 'alternate',
            type: 'application/rss+xml',
            title: 'WarpDrive Blog',
            href: `${SITE_ORIGIN}${SITE_BASE}${BLOG_FEED_PATH}`,
          },
        ],
        [
          'meta',
          {
            name: 'keywords',
            content:
              'data-framework fetch typescript typed REST data-loading apps GraphQL JSON:API jsonapi json reactivity signals cross-framework MPA SPA',
          },
        ],
        [
          'meta',
          {
            name: 'description',
            content:
              'WarpDrive is a lightweight data library for web apps — universal, typed, reactive, and ready to scale.',
          },
        ],
        [
          'meta',
          {
            name: 'apple-mobile-web-app-title',
            content: 'WarpDrive',
          },
        ],
        [
          'meta',
          {
            itemprop: 'description',
            content:
              'WarpDrive is a lightweight data library for web apps — universal, typed, reactive, and ready to scale.',
          },
        ],

        ['meta', { property: 'og:title', content: 'WarpDrive' }],
        ['meta', { property: 'og:site_name', content: 'warp-drive.io' }],
        ['meta', { property: 'og:type', content: 'website' }],
        [
          'meta',
          {
            property: 'og:description',
            content:
              'WarpDrive is a lightweight data library for web apps — universal, typed, reactive, and ready to scale.',
          },
        ],
        ['meta', { property: 'og:url', content: 'https://warp-drive.io' }],
        ['meta', { property: 'og:image', content: '/logos/warp-drive/github-header.png' }],
        // ['meta', { property: 'og:image', content: '/logos/social1.png' }],
        // ['meta', { property: 'og:image', content: '/logos/social2.png' }],
        ['link', { rel: 'preconnect', href: 'https://fonts.googleapis.com' }],
        ['link', { rel: 'preconnect', href: 'https://fonts.gstatic.com', crossorigin: '' }],
        [
          'link',
          {
            href: 'https://fonts.googleapis.com/css2?family=Syncopate:wght@400;700&amp;display=swap',
            rel: 'stylesheet',
          },
        ],
        [
          'link',
          {
            href: 'https://fonts.googleapis.com/css2?family=Cantarell:wght@400;700&amp;display=swap',
            rel: 'stylesheet',
          },
        ],
      ],

      // github pages supports cleanURLs
      cleanUrls: true,
      base: process.env.BASE || '/',

      // we want to use rewrites but can't https://github.com/vuejs/vitepress/issues/4364
      // rewrites: GuidesStructure.rewritten,

      sitemap: {
        hostname: process.env.HOSTNAME || 'https://canary.warp-drive.io',
      },

      buildEnd(siteConfig) {
        const posts = emitBlogFeed(siteConfig.outDir, `${SITE_ORIGIN}${SITE_BASE}`);
        console.log(`emitted ${BLOG_FEED_PATH} with ${posts} posts`);
      },

      themeConfig: {
        siteTitle: false,
        logo: {
          dark: '/logos/warp-drive/word-mark-white.svg',
          light: '/logos/warp-drive/warp-drive-logo-dark.svg',
          alt: 'WarpDrive',
        },

        // https://vitepress.dev/reference/default-theme-config
        nav: [
          { text: 'Guides', link: '/guides' },
          { text: 'Upgrading', link: '/upgrading' },
          { text: 'API Docs', link: '/api' },
          { text: 'Blog', link: '/blog' },
          { text: 'Skills', link: '/skills' },
          { text: 'Contributing', link: '/guides/contributing/become-a-contributor' },
          { text: 'RFCs', link: '/rfcs' },
        ],

        sidebar: [
          ...sidebarItems,
          {
            text: 'API Docs',
            collapsed: true,
            // Makes this group active and expanded when landing on /api/ or any page under it
            link: '/api/',
            items: [
              { text: 'Universal Packages' },
              ...TypeDocSidebar.corePackages.items,
              { text: 'Framework Packages' },
              ...TypeDocSidebar.frameworkPackages.items,
              { text: 'Tooling Packages' },
              ...TypeDocSidebar.toolingPackages.items,
            ],
          },
          {
            text: 'Legacy API Docs',
            collapsed: true,
            // Deliberately no link: sharing '/api/' with the group above would make both
            // groups activate together
            items: TypeDocSidebar.oldPackages,
          },
        ],

        socialLinks: [
          { icon: 'github', link: 'https://github.com/warp-drive-data/warp-drive' },
          { icon: 'discord', link: 'https://discord.gg/PHBbnWJx5S' },
          { icon: 'bluesky', link: 'https://bsky.app/profile/warp-drive.io' },
        ],

        editLink: {
          // API doc pages are generated from TS source elsewhere in the repo, so their
          // "edit" target should be the original source file, not the generated markdown
          // in api/. postProcessApiDocs() stamps that path into frontmatter as `editSource`.
          pattern: (page) =>
            `https://github.com/warp-drive-data/warp-drive/edit/main/${page.frontmatter.editSource ?? page.filePath}`,
        },

        search: {
          provider: 'local',
        },

        outline: {
          level: 2,
        },

        footer: {
          message: 'Released under the MIT License.',
          copyright: `Copyright &copy; 2025 Ember.js and Contributors`,
        },
      },
    })
  )
);
