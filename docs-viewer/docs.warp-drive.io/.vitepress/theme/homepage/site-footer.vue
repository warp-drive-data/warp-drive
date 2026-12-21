<script setup lang="ts">
import Starfield from "./starfield.vue";

const linkGroups = [
  {
    title: "Community",
    links: [
      { text: "GitHub", link: "https://github.com/warp-drive-data/warp-drive" },
      { text: "Bluesky", link: "https://bsky.app/profile/warp-drive.io" },
      { text: "Discord", link: "https://discord.gg/PHBbnWJx5S" },
    ],
  },
  {
    title: "Docs",
    links: [
      { text: "Warp Drive Documentation", link: "/guides" },
      { text: "Ember Warp Drive", link: "/guides/configuration/ember" },
      { text: "React Warp Drive", link: "/guides/configuration/react" },
      { text: "Frequently Asked Questions", link: "/guides/faq" },
    ],
  },
  {
    title: "More",
    links: [{ text: "Blog", link: "/blog" }],
  },
];

const year = new Date().getFullYear();
</script>

<template>
  <footer class="site-footer">
    <div class="background-container">
      <Starfield :speed="0.4" :trail-length="0.004" :origin="[0.5, 1]" :max-fps="60" />
    </div>
    <div class="content">
      <div v-for="group in linkGroups" :key="group.title" class="link-group">
        <h2>{{ group.title }}</h2>
        <ul>
          <li v-for="item in group.links" :key="item.link">
            <a :href="item.link">{{ item.text }}</a>
          </li>
        </ul>
      </div>
      <p class="copyright">&copy; {{ year }} Warp Drive</p>
    </div>
  </footer>
</template>

<style scoped>
.site-footer {
  position: relative;
  isolation: isolate;
  overflow: hidden;
  background: #0b0411;
  font-family:
    "Cantarell", ui-sans-serif, system-ui, sans-serif, "Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol",
    "Noto Color Emoji";
  letter-spacing: 0.05em;
}

.background-container {
  position: absolute;
  inset: 0;
  pointer-events: none;
  opacity: 0.35;
  z-index: -1;
}

.content {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2.5rem;
  max-width: 1344px;
  margin: 0 auto;
  padding: 4rem 2rem 6rem;
  text-align: center;

  /* The four columns need about 570px plus three 2rem gaps, so they fit in a row from 768px */
  @media (min-width: 768px) {
    flex-direction: row;
    align-items: flex-start;
    /* The gap is 2rem at 768px and grows to 10rem at 1280px */
    gap: clamp(2rem, 25vw - 10rem, 10rem);
    text-align: left;
  }

  @media (min-width: 980px) {
    padding: 4rem 4rem 6rem;
  }
}

.link-group {
  h2 {
    margin: 0 0 1.25rem;
    color: #ffc474;
    font-size: 1.25rem;
    font-weight: 700;
  }

  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }

  li {
    margin: 0 0 0.75rem;
  }

  a {
    color: #fff;
    font-size: 1rem;
    text-decoration: none;
    transition: color 0.2s ease;

    &:hover {
      color: #ffc474;
    }
  }
}

.copyright {
  margin: 0;
  color: #fff;
  font-size: 1rem;

  @media (min-width: 768px) {
    margin-left: auto;
  }
}
</style>
