import {themes as prismThemes} from 'prism-react-renderer';
import type {Config} from '@docusaurus/types';
import type * as Preset from '@docusaurus/preset-classic';
import rehypeKatex from 'rehype-katex';
import remarkMath from 'remark-math';

const config: Config = {
  title: "yufoo1's Docs",
  url: 'https://yufoo1.github.io',
  baseUrl: '/',
  organizationName: 'yufoo1',
  projectName: 'yufoo1.github.io',
  trailingSlash: false,
  onBrokenLinks: 'throw',

  future: {
    v4: true,
  },

  i18n: {
    defaultLocale: 'zh-Hans',
    locales: ['zh-Hans'],
  },

  markdown: {
    // All authored content is standard Markdown. JSX/MDX is intentionally
    // disabled so writing a document never requires React knowledge.
    format: 'md',
  },

  presets: [
    [
      'classic',
      {
        docs: {
          path: './docs',
          routeBasePath: 'docs',
          showLastUpdateTime: false,
          remarkPlugins: [remarkMath],
          rehypePlugins: [rehypeKatex],
        },
        blog: false,
        theme: {
          customCss: './src/css/custom.css',
        },
      } satisfies Preset.Options,
    ],
  ],

  themeConfig: {
    colorMode: {
      respectPrefersColorScheme: true,
    },
    navbar: {
      title: 'yufoo1',
      items: [
        {
          to: '/',
          label: '今日速览',
          position: 'left',
          exact: true,
        },
        {
          to: '/docs/',
          label: '论文库',
          position: 'left',
        },
        {
          to: '/docs/category/技术博客',
          label: '技术博客',
          position: 'left',
        },
        {
          href: 'https://github.com/yufoo1',
          label: 'GitHub',
          position: 'right',
        },
      ],
    },
    footer: {
      style: 'light',
      links: [
        {
          title: '导航',
          items: [
            {
              label: '今日速览',
              to: '/',
            },
            {
              label: '论文库',
              to: '/docs/',
            },
            {
              label: '技术博客',
              to: '/docs/category/技术博客',
            },
          ],
        },
        {
          title: '链接',
          items: [
            {
              label: 'GitHub',
              href: 'https://github.com/yufoo1',
            },
          ],
        },
      ],
      copyright: `© ${new Date().getFullYear()} yufoo1`,
    },
    prism: {
      theme: prismThemes.github,
      darkTheme: prismThemes.dracula,
    },
  } satisfies Preset.ThemeConfig,
};

export default config;
