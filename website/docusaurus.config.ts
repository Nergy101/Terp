import {themes as prismThemes} from 'prism-react-renderer';
import type {Config} from '@docusaurus/types';
import type * as Preset from '@docusaurus/preset-classic';

const config: Config = {
  title: 'Terp',
  tagline: 'Your calm spot above the swarm.',
  favicon: 'favicon.ico',
  url: 'https://nergy101.github.io',
  baseUrl: '/Terp/',
  trailingSlash: false,
  organizationName: 'Nergy101',
  projectName: 'Terp',
  onBrokenLinks: 'throw',
  markdown: {hooks: {onBrokenMarkdownLinks: 'throw'}},
  i18n: {defaultLocale: 'en', locales: ['en']},
  clientModules: ['./src/clientModules/zoom.ts'],
  headTags: [
    {tagName: 'link', attributes: {rel: 'icon', type: 'image/svg+xml', href: '/Terp/favicon.svg'}},
    {tagName: 'link', attributes: {rel: 'icon', type: 'image/png', sizes: '32x32', href: '/Terp/favicon-32.png'}},
    {tagName: 'link', attributes: {rel: 'icon', type: 'image/png', sizes: '16x16', href: '/Terp/favicon-16.png'}},
    {tagName: 'link', attributes: {rel: 'apple-touch-icon', href: '/Terp/apple-touch-icon.png'}},
    {tagName: 'link', attributes: {rel: 'mask-icon', href: '/Terp/safari-pinned-tab.svg', color: '#0b1f2a'}},
    {tagName: 'link', attributes: {rel: 'manifest', href: '/Terp/site.webmanifest'}},
    {tagName: 'meta', attributes: {name: 'theme-color', content: '#0b1f2a'}},
  ],
  presets: [
    [
      'classic',
      {
        docs: {
          routeBasePath: 'docs',
          sidebarPath: './sidebars.ts',
          editUrl: 'https://github.com/Nergy101/Terp/tree/main/website/',
        },
        blog: false,
        theme: {customCss: './src/css/custom.css'},
      } satisfies Preset.Options,
    ],
  ],
  themeConfig: {
    image: 'img/social/og-image.png',
    colorMode: {defaultMode: 'dark', respectPrefersColorScheme: true},
    navbar: {
      title: 'Terp',
      logo: {alt: 'Terp', src: 'img/app-icon/terp-app-icon.svg'},
      items: [
        {type: 'docSidebar', sidebarId: 'docs', position: 'left', label: 'Docs'},
        {to: '/docs/themes', label: 'Themes', position: 'left'},
        {to: '/docs/cli', label: 'CLI', position: 'left'},
        {to: '/docs/install', label: 'Download', position: 'left'},
        {href: 'https://github.com/Nergy101/Terp/blob/main/CHANGELOG.md', label: 'Changelog', position: 'right'},
        {href: 'https://github.com/Nergy101/Terp', label: 'GitHub', position: 'right'},
      ],
    },
    footer: {
      style: 'dark',
      links: [
        {
          title: 'Docs',
          items: [
            {label: 'Getting started', to: '/docs/getting-started'},
            {label: 'Install', to: '/docs/install'},
            {label: 'Agents & needs you', to: '/docs/agents'},
            {label: 'Themes', to: '/docs/themes'},
            {label: 'Command line', to: '/docs/cli'},
          ],
        },
        {
          title: 'Project',
          items: [
            {label: 'GitHub', href: 'https://github.com/Nergy101/Terp'},
            {label: 'Releases', href: 'https://github.com/Nergy101/Terp/releases'},
            {label: 'Changelog', href: 'https://github.com/Nergy101/Terp/blob/main/CHANGELOG.md'},
            {label: 'Issues', href: 'https://github.com/Nergy101/Terp/issues'},
          ],
        },
      ],
      copyright: `Terp is free and open source. Docs built with Docusaurus.`,
    },
    prism: {
      theme: prismThemes.github,
      darkTheme: prismThemes.dracula,
      additionalLanguages: ['bash', 'toml'],
    },
  } satisfies Preset.ThemeConfig,
};

export default config;
