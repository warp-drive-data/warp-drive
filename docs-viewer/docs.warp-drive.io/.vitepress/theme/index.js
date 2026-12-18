import 'virtual:group-icons.css';
import './custom.css';

import { enhanceAppWithTabs } from 'vitepress-plugin-tabs/client';
import DefaultTheme from 'vitepress/theme';

import BlogPostList from './BlogPostList.vue';
import KindBadge from './KindBadge.vue';
import Layout from './Layout.vue';
import ModuleBadge from './ModuleBadge.vue';
import SinceBadge from './SinceBadge.vue';
import StatusBadge from './StatusBadge.vue';

export default {
  extends: DefaultTheme,
  // wraps the default layout to add the version switcher to the nav bar, and the version banner
  // and "Copy page" button above every doc page's title
  Layout,
  enhanceApp({ app }) {
    enhanceAppWithTabs(app);
    app.component('ModuleBadge', ModuleBadge);
    app.component('SinceBadge', SinceBadge);
    app.component('KindBadge', KindBadge);
    app.component('StatusBadge', StatusBadge);
    app.component('BlogPostList', BlogPostList);
  },
};
