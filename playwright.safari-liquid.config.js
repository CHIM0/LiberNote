const {defineConfig} = require('@playwright/test');

module.exports = defineConfig({
  testDir: './e2e/safari-liquid',
  testMatch: '**/*.spec.js',
  timeout: 90_000,
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  projects: [
    {
      name: 'webkit-liquid',
      use: {
        browserName: 'webkit',
        headless: true,
        viewport: {width: 1280, height: 800},
        trace: 'retain-on-failure',
      },
    },
  ],
});
