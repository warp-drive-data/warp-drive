<script setup lang="ts">
import "shiki-magic-move/dist/style.css";

import { createHighlighter } from "shiki";
import { ShikiMagicMove } from "shiki-magic-move/vue";
import { computed, ref, onMounted, onUnmounted, nextTick } from "vue";

import SectionIntro from "./section-intro.vue";

const steps = {
  ember: [
    {
      title: "Create your store",
      description: "Create a recommended store instance for your application.",
      code: `import { useRecommendedStore } from '@warp-drive/core';

export default useRecommendedStore();`,
    },
    {
      title: "Create a request",
      description: "Create a request using WarpDrive's request utilities.",
      code: `import Component from '@glimmer/component';
import { findRecord } from '@warp-drive/utilities/rest';

export default class MyComponent extends Component {
  @service store;

  get request() {
    const requestOptions = findRecord("user", this.args.userId);
    return this.store.request(requestOptions);
  }
}`,
    },
    {
      title: "Use the request in a component",
      description: "Use the request in your Ember component with the Request component.",
      code: `import Component from '@glimmer/component';
import { Request } from '@warp-drive/ember';
import { findRecord } from '@warp-drive/utilities/rest';

export default class MyComponent extends Component {
  @service store;

  get request() {
    const requestOptions = findRecord("user", this.args.userId);
    return this.store.request(requestOptions);
  }

  <template>
    <Request @request={{this.request}}>
      <:content as |result|>
        Hello {{result.data.name}}!
      </:content>

      <:loading>Loading...</:loading>
    </Request>
  </template>
}`,
    },
  ],
  react: [
    {
      title: "Create your store",
      description: "Create a recommended store instance for your application.",
      code: `import { StoreProvider } from '@warp-drive/react';
import { Store } from './store.ts';
import { UserList } from './user-list.tsx';

export function App(props) {
  return (
    <div className='App'>
      <StoreProvider Store={Store}>
        <h1>Hello React!</h1>
        <UserList />
      </StoreProvider>
    </div>
  );
}`,
    },

    {
      title: "Create a request",
      description: "Create a request using WarpDrive's request utilities.",
      code: `import { Request } from '@warp-drive/react';
import { listUsers } from './api.ts';

export function UserList() {
  return (
    <Request
      query={listUsers()}
      states={{
        loading: ({ state }) => <div>Loading Users...</div>,
        error: ({ error, features }) => (
          <div>
            <p>Error: {error.message}</p>
            <p><button onClick={features.retry}>Try Again?</button></p>
          </div>
        ),
        content: ({ result, features }) => (
          <ul>
            {result.data.map(user => <li>{user.name}</li>)}
          </ul>
        ),
      }}
    />
  );
}`,
    },
    {
      title: "Add real-time updates",
      description: "Subscribe to live data changes and keep your UI in sync automatically.",
      code: `import { Request } from '@warp-drive/react';
import { listUsers } from './api.ts';

export function UserList() {
  return (
    <Request
      query={listUsers()}
      subscribe={true}
      states={{
        loading: ({ state }) => <div>Loading Users...</div>,
        error: ({ error, features }) => (
          <div>
            <p>Error: {error.message}</p>
            <p><button onClick={features.retry}>Try Again?</button></p>
          </div>
        ),
        content: ({ result, features }) => (
          <div>
            <ul>
              {result.data.map(user => <li>{user.name}</li>)}
            </ul>
            <button onClick={features.refresh}>Refresh</button>
          </div>
        ),
      }}
    />
  );
}`,
    },
  ],
};

const highlighter = await createHighlighter({
  themes: ["aurora-x"],
  langs: ["typescript", "glimmer-ts", "tsx"],
});

const languages: Record<keyof typeof steps, string> = {
  ember: "glimmer-ts",
  react: "tsx",
};

const code = ref(steps.ember[0]);
const selectedFramework = ref<keyof typeof steps>("ember");

// Below 980px each step shows its own static code block instead of the sticky magic-move panel
const stepCodeHtml = computed(() =>
  steps[selectedFramework.value].map((step) =>
    highlighter.codeToHtml(step.code, { lang: languages[selectedFramework.value], theme: "aurora-x" })
  )
);
const activeStep = ref(0);
const stepsContainer = ref<HTMLElement | null>(null);
let observer: IntersectionObserver | null = null;

function createObserver() {
  observer?.disconnect();

  observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const index = Number(entry.target.getAttribute("data-step-index"));
        if (isNaN(index)) continue;
        activeStep.value = index;
        code.value = steps[selectedFramework.value][index];
      }
    },
    {
      rootMargin: "0px 0px -20% 0px",
      threshold: 0.01,
    }
  );

  if (stepsContainer.value) {
    const stepEls = stepsContainer.value.querySelectorAll(".step-content");
    for (const el of stepEls) {
      observer.observe(el);
    }
  }
}

function changeFramework(framework: keyof typeof steps) {
  selectedFramework.value = framework;
  activeStep.value = 0;
  code.value = steps[framework][0];
  nextTick(() => createObserver());
}

onMounted(() => {
  nextTick(() => createObserver());
});

onUnmounted(() => {
  observer?.disconnect();
});
</script>

<template>
  <section class="code-example">
    <SectionIntro class="intro" title="Learn the Basics">
      Getting started with WarpDrive is easy.<br />
      Starting simple but adaptable to the most complex of use cases.
    </SectionIntro>

    <div class="code-layout">
      <div class="code-panel">
        <div class="tabs">
          <button
            v-for="(_, framework) in steps"
            :key="framework"
            class="tab"
            :class="{ active: selectedFramework === framework }"
            @click="changeFramework(framework as keyof typeof steps)"
          >
            {{ framework.charAt(0).toUpperCase() + framework.slice(1) }}
          </button>
        </div>
        <div class="code-box">
          <ShikiMagicMove
            :lang="languages[selectedFramework]"
            theme="aurora-x"
            :highlighter="highlighter"
            :code="code.code"
            :options="{ duration: 300, stagger: 0.3, lineNumbers: true, containerStyle: false }"
          />
        </div>
      </div>

      <div ref="stepsContainer" class="steps-panel">
        <div class="tabs step-tabs">
          <button
            v-for="(_, framework) in steps"
            :key="framework"
            class="tab"
            :class="{ active: selectedFramework === framework }"
            @click="changeFramework(framework as keyof typeof steps)"
          >
            {{ framework.charAt(0).toUpperCase() + framework.slice(1) }}
          </button>
        </div>
        <div
          v-for="(step, index) in steps[selectedFramework]"
          :key="`${selectedFramework}-${index}`"
          class="step"
          :class="{ active: activeStep === index }"
        >
          <div :data-step-index="index" class="step-content">
            <div class="step-number">{{ index + 1 }}</div>
            <h3>{{ step.title }}</h3>
            <p>{{ step.description }}</p>
          </div>
          <div class="step-code" v-html="stepCodeHtml[index]"></div>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.code-example {
  margin: 0 auto;
  max-width: 1344px;
  padding: 3rem 2rem;

  @media (min-width: 980px) {
    padding: 5rem 4rem;
  }
}

/* The section already has side padding */
.intro {
  padding-inline: 0;
  margin-bottom: 3rem;

  @media (min-width: 980px) {
    margin-bottom: 5rem;
  }
}

/* Two-column layout */
.code-layout {
  display: flex;
  flex-direction: column;
  gap: 2rem;

  @media (min-width: 980px) {
    flex-direction: row;
    gap: 2rem;
  }
}

/* Code panel - sticky (tabs + code box) */
.code-panel {
  min-width: 0;
  background: #0b0411;
  border: 1px solid rgb(234 150 255 / 20%);
  border-radius: 8px;
  overflow: hidden;
  box-shadow: 0 0 230px -110px #ff00d6;
  position: sticky;
  top: 7rem;
  width: 100%;
  height: 40vh;
  display: none;
  flex-direction: column;
  z-index: 1;
  flex-shrink: 0;

  @media (min-width: 980px) {
    display: flex;
    flex: 1 1 70%;
    width: auto;
    top: 15rem;
    height: calc(100vh - 28rem);
    align-self: flex-start;
  }
}

/* Tabs */
.tabs {
  display: flex;
  border-bottom: 1px solid rgb(234 150 255 / 20%);
}

.tab {
  padding: 0.4rem 1rem;
  background: transparent;
  border: none;
  border-right: 1px solid rgb(234 150 255 / 20%);
  color: #a98c88;
  font-size: 0.8rem;
  font-weight: 600;
  cursor: pointer;
  transition:
    color 0.2s ease,
    background 0.2s ease;
  font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace;

  &:hover {
    color: #ffc474;
    background: rgb(255 196 116 / 5%);
  }

  &.active {
    color: #ffc474;
    background: #e42d37;
  }
}

.code-box {
  overflow: auto;
  flex: 1;
  min-height: 0;
  padding: 1rem;
  scrollbar-width: none;

  &::-webkit-scrollbar {
    display: none;
  }

  pre {
    margin: 0;
    font-size: 14px;
  }
}

.step-tabs {
  align-self: flex-start;
  border: 1px solid rgb(234 150 255 / 20%);
  border-radius: 8px;
  overflow: hidden;

  .tab:last-child {
    border-right: none;
  }

  @media (min-width: 980px) {
    display: none;
  }
}

/* Steps panel */
.steps-panel {
  flex: 1 1 40%;
  display: flex;
  flex-direction: column;
  gap: 3rem;

  @media (min-width: 980px) {
    gap: 0;
  }
}

.step {
  @media (min-width: 980px) {
    min-height: 80vh;
    transition: opacity 0.3s ease;
    opacity: 0.4;

    &:last-child {
      min-height: 0;
      height: calc(-28rem + 100vh);
    }

    &.active {
      opacity: 1;
    }
  }
}

.step-code {
  margin-top: 1.5rem;
  background: #0b0411;
  border: 1px solid rgb(234 150 255 / 20%);
  border-radius: 8px;
  overflow-x: auto;
  overflow-y: hidden;

  @media (min-width: 980px) {
    display: none;
  }
}

/* Vue compiles :deep() wrongly when it is nested, so this rule stays at the top level */
.step-code :deep(pre) {
  margin: 0;
  padding: 1rem;
  width: max-content;
  min-width: 100%;
  font-size: 14px;
  line-height: 1.6;
  /* shiki sets the theme background inline */
  background-color: transparent !important;
}

.step-content {
  .step-number {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 2rem;
    height: 2rem;
    border-radius: 50%;
    background: rgb(234 150 255 / 10%);
    border: 1px solid rgb(234 150 255 / 20%);
    color: #ffc474;
    font-size: 0.8rem;
    font-weight: 700;
    margin-bottom: 0.75rem;
    font-family:
      "cantarell", ui-sans-serif, system-ui, sans-serif, "Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol",
      "Noto Color Emoji";
  }

  h3 {
    font-family:
      "cantarell", ui-sans-serif, system-ui, sans-serif, "Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol",
      "Noto Color Emoji";
    font-size: 1.5rem;
    font-weight: 700;
    color: #ffc474;
    margin: 0 0 0.5rem;
  }

  p {
    color: #a98c88;
    font-size: 1.125rem;
    line-height: 1.6;
    margin: 0;
  }
}
</style>
