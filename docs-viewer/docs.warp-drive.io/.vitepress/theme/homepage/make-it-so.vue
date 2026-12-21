<script setup lang="ts">
import Button from "./button.vue";
import SectionIntro from "./section-intro.vue";
</script>

<template>
  <section class="make-it-so">
    <SectionIntro title="Make it so">
      People learn in different ways, that’s why as well as extensive documentation, we have an interactive tutorial and
      simple to complex examples ready for you to begin your Warp Drive journey.
    </SectionIntro>

    <ul class="actions">
      <li><Button class="alt" link="/guides">View Docs</Button></li>
      <li><Button class="alt" link="/guides/tutorials">Take the Tutorial</Button></li>
    </ul>
  </section>
</template>

<style scoped>
.make-it-so {
  padding: 4rem 2rem 6rem;

  @media (min-width: 980px) {
    padding: 4rem 4rem 9rem;
  }
}

.actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 1.5rem;
  list-style: none;
  margin: 3.5rem 0 0;
  padding: 0;

  li {
    margin: 0;
  }
}
</style>
