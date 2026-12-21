<script setup lang="ts">
interface Props {
  title: string;
}

defineProps<Props>();
</script>

<template>
  <div class="section-intro">
    <h2>{{ title }}</h2>
    <p><slot></slot></p>
  </div>
</template>

<style scoped>
.section-intro {
  max-width: calc(520px + 4rem);
  margin: 0 auto;
  padding: 0 2rem;
  text-align: center;
  font-family:
    "Cantarell", ui-sans-serif, system-ui, sans-serif, "Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol",
    "Noto Color Emoji";
}

h2 {
  margin: 0 0 1rem;
  color: #ffc474;
  font-size: clamp(2rem, 4vw, 2.5rem);
  font-weight: 700;
  line-height: 1.2;
}

p {
  margin: 0;
  color: #fff;
  font-size: 1.125rem;
  line-height: 1.5;
}
</style>
