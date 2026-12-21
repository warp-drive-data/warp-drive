<script setup lang="ts">
import SectionIntro from "./section-intro.vue";

const features = [
  "Relationships",
  "Parallel Queries",
  "Intelligent Caching",
  "Auto Refetching",
  "Dependent Queries",
  "Request Middleware",
  "Offline Support",
  "Paginated Queries",
  "Built in Testing Mocks",
  "SSR Ready",
  "Realtime Queries",
  "Request Cancellation",
  "Source Agnostic",
  "Infinite Scroll",
  "And more...",
];
</script>

<template>
  <section class="features">
    <SectionIntro title="Feature Packed">
      With over a decade of learning as Ember Data we know all there is to know regarding frontend data management. Warp
      Drive comes with everything you need to build anything you can imagine.
    </SectionIntro>

    <ul class="feature-grid">
      <li v-for="feature in features" :key="feature">{{ feature }}</li>
    </ul>
  </section>
</template>

<style scoped>
.features {
  padding: 6rem 0 4rem;

  @media (min-width: 980px) {
    padding: 12rem 0 6rem;
  }
}

.feature-grid {
  display: grid;
  grid-template-columns: 1fr;
  list-style: none;
  margin: 3.5rem 0 0;
  padding: 0;
  border-top: 1px solid rgb(234 150 255 / 8%);

  @media (min-width: 640px) {
    grid-template-columns: repeat(2, 1fr);
  }

  @media (min-width: 980px) {
    grid-template-columns: repeat(3, 1fr);
  }

  li {
    margin: 0;
    padding: 1.5rem 1rem;
    border-bottom: 1px solid rgb(234 150 255 / 8%);
    color: #7e624a;
    font-family: var(--vp-font-family-base);
    font-size: clamp(1.5rem, 2.5vw, 2.125rem);
    font-weight: 200;
    letter-spacing: 0.02em;
    line-height: 1.3;
    text-align: center;
  }

  @media (min-width: 640px) and (max-width: 979px) {
    li:not(:nth-child(2n)) {
      border-right: 1px solid rgb(234 150 255 / 8%);
    }

    li:last-child {
      grid-column: span 2;
      border-right: none;
    }
  }

  @media (min-width: 980px) {
    li:not(:nth-child(3n)) {
      border-right: 1px solid rgb(234 150 255 / 8%);
    }
  }
}
</style>
