<script setup lang="ts">
/**
 * The docs version picker in the nav bar (see Layout.vue), shown at every screen width.
 *
 * It lists `latest`, `canary` and each stable minor line from `versions.json`. A PR preview, or a
 * release not yet in the list, adds itself at the top so the picker always shows the site being
 * viewed. Picking another version opens the same page on that version's site; if the page doesn't
 * exist there, that site's 404 page links to its home.
 */
import { computed, onMounted, ref } from "vue";

import { currentVersion, DOCS_BUILD, loadVersions, sameUrlOn, useVersions } from "./docs-versions.ts";

const versions = useVersions();
const origin = ref("");

onMounted(() => {
  origin.value = window.location.origin;
  void loadVersions();
});

const current = computed(() => currentVersion(versions.value, origin.value));

// the value of this site's own option; `this` stands for a build the list doesn't name
const selected = computed(() => current.value?.url ?? "this");

function labelFor(url: string, label: string): string {
  // the switcher names the commit of the site being viewed, e.g. "canary · 1a2b3c4"
  return current.value?.url === url && DOCS_BUILD.channel === "canary" ? DOCS_BUILD.label : label;
}

function onChange(event: Event): void {
  const url = (event.target as HTMLSelectElement).value;
  const version = versions.value.find((entry) => entry.url === url);
  if (version && version.url !== origin.value) window.location.href = sameUrlOn(version, window.location);
}
</script>

<template>
  <div class="version-switcher">
    <label class="version-switcher-label">
      <span class="visually-hidden">Documentation version</span>
      <select class="version-switcher-select" :value="selected" @change="onChange">
        <option v-if="!current" value="this">{{ DOCS_BUILD.label }}</option>
        <option v-for="version in versions" :key="version.url" :value="version.url">
          {{ labelFor(version.url, version.label) }}
        </option>
      </select>
    </label>
  </div>
</template>

<style scoped>
.version-switcher {
  display: flex;
  align-items: center;
  margin-left: 12px;
}

.version-switcher-select {
  height: 32px;
  max-width: 14rem;
  padding: 0 28px 0 10px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  background-color: var(--vp-c-bg-alt);
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23888' stroke-width='2'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E");
  background-position: right 8px center;
  background-repeat: no-repeat;
  background-size: 14px;
  color: var(--vp-c-text-1);
  font-size: 13px;
  font-weight: 500;
  appearance: none;
  cursor: pointer;
}

.version-switcher-select:hover,
.version-switcher-select:focus-visible {
  border-color: var(--vp-c-brand-1);
}

@media (max-width: 400px) {
  .version-switcher {
    margin-left: 4px;
  }

  .version-switcher-select {
    max-width: 8.5rem;
  }
}

.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}
</style>
