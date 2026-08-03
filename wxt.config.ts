import { defineConfig } from 'wxt';

export default defineConfig({
  manifestVersion: 3,
  modules: ['@wxt-dev/module-react'],
  publicDir: 'src/static',
  manifest: {
    name: 'LiberNote',
    description: 'Liber to Note',
    version: '0.1.0',
    homepage_url: 'https://chim0.github.io',
    permissions: ['storage', 'tabs', 'downloads'],
    web_accessible_resources: [
      {
        resources: ['screenshot.js'],
        matches: ['<all_urls>'],
      },
    ],
    icons: {
      48: 'images/icon-48.png',
      96: 'images/icon-96.png',
      128: 'images/icon-128.png',
      256: 'images/icon-256.png',
      512: 'images/icon-512.png',
    },
    action: {
      default_icon: {
        16: 'images/toolbar-icon-16.png',
        32: 'images/toolbar-icon-32.png',
        38: 'images/icon-48.png',
        128: 'images/icon-128.png',
      },
    },
  },
});
