<script setup lang="ts">
/**
 * A notice above each doc page on any site that isn't the latest release: canary, a PR preview, or
 * an older minor line. It links to the same page on the latest release. Shown only after mount,
 * since whether a stable build is outdated depends on `versions.json`.
 */
import { computed, onMounted, ref } from "vue";

import { DOCS_BUILD, isOutdated, latestVersion, loadVersions, sameUrlOn, useVersions } from "./docs-versions.ts";

const versions = useVersions();
const mounted = ref(false);

onMounted(() => {
  mounted.value = true;
  void loadVersions();
});

const latest = computed(() => latestVersion(versions.value));

const message = computed(() => {
  if (!mounted.value || !latest.value || window.location.origin === latest.value.url) return null;
  if (DOCS_BUILD.channel === "canary") return "These docs are for canary, which may include unreleased changes.";
  if (DOCS_BUILD.channel === "pr") return `This is a preview of the docs for PR #${DOCS_BUILD.pr}.`;
  if (isOutdated(versions.value)) return `These docs are for ${DOCS_BUILD.tag}, an older release.`;
  return null;
});

const latestHref = computed(() => (latest.value && mounted.value ? sameUrlOn(latest.value, window.location) : ""));
</script>

<template>
  <div v-if="message && latest" class="version-banner custom-block warning" role="note">
    <p>
      {{ message }}
      <a :href="latestHref">See this page for the latest release{{ latest.tag ? ` (${latest.tag})` : "" }}.</a>
    </p>
  </div>
</template>

<style scoped>
.version-banner {
  margin: 0 0 16px;
  padding: 8px 16px;
}

.version-banner p {
  margin: 0;
  font-size: 14px;
}
</style>
