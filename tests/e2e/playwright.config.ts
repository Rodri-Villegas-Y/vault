import { defineConfig, devices } from "@playwright/test";

/**
 * Playwright E2E config for Vault browser extension tests.
 *
 * Uses Chromium with the `--load-extension` flag to test the unpacked extension.
 * The mock NM host script provides canned responses over stdio.
 */
export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 30000,
  expect: {
    timeout: 10000,
  },
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  reporter: "list",

  use: {
    baseURL: "http://localhost:0",
    trace: "on-first-retry",
    headless: true,
  },

  projects: [
    {
      name: "chromium-extension",
      use: {
        ...devices["Desktop Chrome"],
        launchOptions: {
          args: [
            `--disable-extensions-except=${__dirname}/../../extension`,
            `--load-extension=${__dirname}/../../extension`,
          ],
        },
      },
    },
  ],

  // Serve test pages from a static directory
  webServer: {
    command: "npx serve tests/e2e/test-pages -p 3333",
    port: 3333,
    reuseExistingServer: !process.env.CI,
  },
});
