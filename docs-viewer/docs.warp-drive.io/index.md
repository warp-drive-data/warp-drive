---
layout: false

# The homepage's self-hosted fonts, declared in .vitepress/theme/homepage/home.vue
head:
  - - link
    - rel: preload
      href: /fonts/syncopate-700-latin.woff2
      as: font
      type: font/woff2
      crossorigin: ''
  - - link
    - rel: preload
      href: /fonts/cantarell-400-latin.woff2
      as: font
      type: font/woff2
      crossorigin: ''
  - - link
    - rel: preload
      href: /fonts/cantarell-700-latin.woff2
      as: font
      type: font/woff2
      crossorigin: ''

hero:
  name: "The Manual"
  text: Boldly Read What No Dev Has Read Before
  tagline: "WarpDrive is a universal data framework for <strong>ambitious</strong> web applications. Handling the tough
        parts for you like caching, persistence, request deduplication and testing."
  image:
    light: /logos/warp-drive/logo-chrome-slab@2x.png
    dark: /logos/warp-drive/logo-yellow-slab.svg
    alt: WarpDrive
  actions:
    - theme: brand
      text: Guides
      link: /guides
    - theme: alt
      text: API Docs
      link: /api
    - theme: alt
      text: Skills
      link: /skills
    - theme: alt
      text: LLM Docs
      link: /llm-docs
    # - theme: alt
    #   text: Contributing
    #   link: /guide/contributing/become-a-contributor

features:
  - title: Connect With Any API
    icon: 🧩
    details: Or All Of Them. No Architectural Lock-in 🔓
  - title: Universal
    icon: 🌌
    details: Fine Grained Reactivity That Works Natively With Any Framework Or Library
  - title: Typed
    icon: ts
    details: Fully Typed, Ready To Rock 💚 
  - title: For Every Scale
    icon: 🚀
    details: From Weekend Hobby To Enterprise - WarpDrive Delivers
---

<script setup lang="ts">
import Home from './.vitepress/theme/homepage/home.vue';
</script>

<Home />
