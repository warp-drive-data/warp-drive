<script setup lang="ts">
import { VPNavBarSearch } from "vitepress/theme";
import { nextTick, onMounted, onUnmounted, ref } from "vue";

import logo from "./logo.svg";
import word from "./word.svg";

const isMenuOpen = ref(false);
const navigation = ref<HTMLElement | null>(null);
const menu = ref<HTMLUListElement | null>(null);
const menuButton = ref<HTMLButtonElement | null>(null);

async function toggleMenu() {
  isMenuOpen.value = !isMenuOpen.value;
  if (isMenuOpen.value) {
    await nextTick();
    menu.value?.querySelector("a")?.focus();
  }
}

function closeMenuOnLinkClick(event: MouseEvent) {
  if (event.target instanceof Element && event.target.closest("a")) {
    isMenuOpen.value = false;
  }
}

function closeMenuOnOutsidePointer(event: PointerEvent) {
  if (isMenuOpen.value && event.target instanceof Node && !navigation.value?.contains(event.target)) {
    isMenuOpen.value = false;
  }
}

function closeMenuOnEscape(event: KeyboardEvent) {
  if (isMenuOpen.value && event.key === "Escape") {
    isMenuOpen.value = false;
    menuButton.value?.focus();
  }
}

onMounted(() => {
  document.addEventListener("pointerdown", closeMenuOnOutsidePointer);
  document.addEventListener("keydown", closeMenuOnEscape);
});

onUnmounted(() => {
  document.removeEventListener("pointerdown", closeMenuOnOutsidePointer);
  document.removeEventListener("keydown", closeMenuOnEscape);
});
</script>

<template>
  <header class="container">
    <nav ref="navigation" class="navigation">
      <a href="/" class="logo-mark">
        <logo class="logo" />
        <word class="word" />
      </a>
      <ul id="site-menu" ref="menu" :class="{ open: isMenuOpen }" @click="closeMenuOnLinkClick">
        <li><a href="/" class="active">Home</a></li>
        <li><a href="/guides">Guides</a></li>
        <li><a href="/api">API</a></li>
        <li><a href="/skills">Skills</a></li>
      </ul>
      <div class="search"><VPNavBarSearch /></div>
      <button
        ref="menuButton"
        class="menu-button"
        type="button"
        aria-controls="site-menu"
        :aria-expanded="isMenuOpen"
        @click="toggleMenu"
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" width="24" height="24">
          <path d="M4 6h16M4 12h16M4 18h16" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
        </svg>
        <span class="visually-hidden">Menu</span>
      </button>
    </nav>
  </header>
</template>

<style scoped lang="postcss">
.container {
  position: sticky;
  top: 0;
  max-width: 1344px;
  padding: 0;
  margin: 0 auto;
  z-index: 10;

  @media (min-width: 980px) {
    padding: 0 2rem;
    top: 1.5rem;
  }
}

.navigation {
  display: flex;
  width: 100%;
  margin: 0 auto;
  background: rgba(255 255 255 / 0.03);
  border-bottom-left-radius: 0.5rem;
  border-bottom-right-radius: 0.5rem;
  backdrop-filter: blur(13px);
  padding: 1rem 2rem;
  box-shadow: 0 2px 12px rgba(0 0 0 / 0.05);
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  font-size: 1rem;

  @media (min-width: 540px) {
    gap: 2rem;
    padding: 1rem 2rem;
  }

  &::before {
    content: "";
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    border-bottom-left-radius: 0.5rem;
    border-bottom-right-radius: 0.5rem;
    padding: 1px;
    background: linear-gradient(to bottom, rgba(255 255 255 / 0.15), rgba(0 0 0 / 0.15));
    mask:
      linear-gradient(#fff 0 0) content-box,
      linear-gradient(#fff 0 0);
    mask-composite: exclude;
    pointer-events: none;
    z-index: -1;
  }

  @media (min-width: 980px) {
    border-radius: 0.5rem;

    &::before {
      border-radius: 0.5rem;
    }
  }

  ul {
    display: none;
    justify-content: center;
    list-style: none;
    margin: 0;
    padding: 0;
    gap: 0.25rem;

    @media (max-width: 979px) {
      &.open {
        display: flex;
        flex-direction: column;
        position: absolute;
        top: calc(100% + 0.5rem);
        right: 1rem;
        min-width: 12rem;
        padding: 0.5rem;
        background: rgb(17 8 25 / 95%);
        border: 1px solid rgba(255 255 255 / 0.15);
        border-radius: 0.5rem;
        box-shadow: 0 8px 24px rgba(0 0 0 / 0.4);

        a {
          padding: 0.5rem 1rem;
        }
      }
    }

    @media (min-width: 980px) {
      display: flex;
    }

    a {
      display: block;
      color: #ffc474;
      padding: 0.25rem 1rem;
      border-radius: 20rem;
      -webkit-text-stroke: 3px #110819a7;
      paint-order: stroke fill;
      font-weight: bold;

      &:hover,
      &.active {
        background: rgba(255 196 166 / 0.13);
      }
    }
  }
}

.logo-mark {
  display: flex;
  align-items: center;
  gap: 1rem;
  text-decoration: none;
  filter: drop-shadow(0 0 6px #110819);
}

/*
 * On phones narrower than about 390px the logo and word mark shrink together so the nav still fits.
 * The padding, gaps, search and menu buttons take about 156px, and the logo and word mark are 235px wide together.
 */
.logo {
  width: min(66px, calc((100vw - 180px) * 66 / 235));
  height: auto;
  aspect-ratio: 66 / 42;
}

.word {
  width: min(169px, calc((100vw - 180px) * 169 / 235));
  height: auto;
  aspect-ratio: 169 / 18;
}

.menu-button {
  display: flex;
  padding: 0.5rem;
  background: #0b0411;
  border: none;
  border-radius: 0.5rem;
  color: #ffc474;
  cursor: pointer;

  &:hover,
  &[aria-expanded="true"] {
    background: #572859;
  }

  /* The nav gap grows to 2rem from 540px, but the search and menu buttons stay 1rem apart */
  @media (min-width: 540px) {
    margin-left: -1rem;
  }

  @media (min-width: 980px) {
    display: none;
  }
}

.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

.search {
  width: 66px;
  display: flex;
  justify-content: flex-end;

  @media (max-width: 979px) {
    margin-left: auto;
  }

  @media (min-width: 980px) {
    width: 250px;
  }

  .VPNavBarSearch {
    padding-left: 0;
    flex: 0;
  }
}

.search :deep(.VPNavBarSearchButton) {
  height: 36px;
}

/* Below 48rem VitePress shows only the magnifier, so match it to the menu button */
@media (max-width: 47.99rem) {
  .search :deep(.VPNavBarSearchButton) {
    justify-content: center;
    width: 40px;
    height: 40px;
    padding: 0;
    background-color: #0b0411;
    border-radius: 0.5rem;
    color: #ffc474;

    &:hover {
      background-color: #572859;
    }
  }
}

/* VitePress only gives the button a background from 48rem, where it shows the "Search" label */
@media (min-width: 48rem) {
  .search :deep(.VPNavBarSearchButton) {
    background-color: #0b0411;
    height: 36px;
    border-radius: 20rem;
  }
}
</style>
