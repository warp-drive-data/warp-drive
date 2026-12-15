<script setup lang="ts">
import DefaultTheme from "vitepress/theme";

import CopyPageButton from "./CopyPageButton.vue";
import VersionBanner from "./VersionBanner.vue";
import VersionSwitcher from "./VersionSwitcher.vue";
</script>

<template>
  <DefaultTheme.Layout>
    <!-- `doc-before` only exists in the doc layout, so the home page and any `layout: page` page get no button -->
    <template #doc-before>
      <VersionBanner />
      <CopyPageButton />
    </template>
    <template #nav-bar-content-after>
      <VersionSwitcher />
    </template>
    <template #nav-screen-content-after>
      <VersionSwitcher screen />
    </template>
  </DefaultTheme.Layout>
</template>
