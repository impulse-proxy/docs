import {themes as prismThemes} from 'prism-react-renderer';
import type {Config} from '@docusaurus/types';
import type * as Preset from '@docusaurus/preset-classic';

// This runs in Node.js - Don't use client-side code here (browser APIs, JSX...)

const config: Config = {
  title: 'Impulse',
  tagline: 'Open-source edge runtime for high-trust APIs',
  favicon: 'favicon.svg',
  // Future flags, see https://docusaurus.io/docs/api/docusaurus-config#future
  future: {
    v4: true, // Improve compatibility with the upcoming Docusaurus v4
  },

  // Set the production url of your site here
  url: 'https://impulse-proxy.github.io',
  // Set the /<baseUrl>/ pathname under which your site is served
  // For GitHub pages deployment, it is often '/<projectName>/'
  baseUrl: '/docs/',
  trailingSlash: true,

  // GitHub pages deployment config.
  // If you aren't using GitHub pages, you don't need these.
  organizationName: 'impulse-proxy',
  projectName: 'docs',
  deploymentBranch: 'gh-pages',

  onBrokenLinks: 'throw',
  onBrokenAnchors: 'throw',

  // Even if you don't use internationalization, you can use this field to set
  // useful metadata like html lang. For example, if your site is Chinese, you
  // may want to replace "en" with "zh-Hans".
  i18n: {
    defaultLocale: 'en',
    locales: ['en'],
  },

  markdown: {
    mermaid: true,
  },

  themes: ['@docusaurus/theme-mermaid'],

  presets: [
    [
      'classic',
      {
        docs: {
          routeBasePath: '/',
          sidebarPath: './sidebars.ts',
        },
        blog: false,
        pages: false,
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
      title: 'Impulse',
      items: [
        {
          to: '/architecture/overview',
          label: 'Architecture',
          position: 'left',
        },
        {
          type: 'docSidebar',
          sidebarId: 'docsSidebar',
          position: 'left',
          label: 'Docs',
        },
        {
          href: 'https://impulse-proxy.github.io/',
          label: 'Home',
          position: 'right',
          className: 'navbar-link--quiet',
        },
        {
          href: 'https://github.com/impulse-proxy/impulse',
          label: 'GitHub',
          position: 'right',
          className: 'navbar-link--quiet',
        },
        {
          to: '/getting-started/quickstart',
          label: 'Quickstart',
          position: 'right',
          className: 'navbar-link--text-only',
        },
      ],
    },
    footer: {
      style: 'dark',
      links: [
        {
          title: 'Product',
          items: [
            {label: 'Architecture', to: '/architecture/overview'},
            {label: 'Production deployment', to: '/deployment/production'},
            {label: 'Resilience controls', to: '/configuration/resilience'},
          ],
        },
        {
          title: 'Documentation',
          items: [
            {label: 'Quickstart', to: '/getting-started/quickstart'},
            {label: 'Documentation home', to: '/'},
            {label: 'Current runtime status', to: '/reference/status-and-limitations'},
            {label: 'Plugin build profiles', to: '/configuration/plugin-builds'},
            {label: 'Security model', to: '/concepts/security-model'},
          ],
        },
        {
          title: 'Project',
          items: [
            {label: 'GitHub', href: 'https://github.com/impulse-proxy/impulse'},
            {label: 'Releases', href: 'https://github.com/impulse-proxy/impulse/releases'},
            {label: 'Apache 2.0', href: 'https://github.com/impulse-proxy/impulse/blob/master/LICENSE.md'},
          ],
        },
      ],
      copyright: 'Open source under the Apache License 2.0. Production HTTP/1.1 + HTTP/2 · Experimental HTTP/3.',
    },
    prism: {
      theme: prismThemes.github,
      darkTheme: prismThemes.dracula,
    },
  } satisfies Preset.ThemeConfig,
};

export default config;
