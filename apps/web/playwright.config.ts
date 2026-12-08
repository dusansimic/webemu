import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.WEBEMU_E2E_PORT ?? 5174);
const PROD_PORT = Number(process.env.WEBEMU_E2E_PROD_PORT ?? 5175);
const CI = !!process.env.CI;

export default defineConfig({
  testDir: "./e2e",
  outputDir: "test-results/artifacts",
  // leave cores free so the laptop stays usable
  workers: 2,
  fullyParallel: true,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: CI ? [["list"], ["html", { open: "never" }]] : [["list"]],
  use: {
    viewport: { width: 1440, height: 900 },
    trace: "retain-on-failure",
  },
  projects: [
    {
      // dev server: all specs except the production smoke suite (they use the `window.__webemu` handle)
      name: "chromium",
      testIgnore: /smoke\.spec\.ts/,
      use: {
        ...devices["Desktop Chrome"],
        baseURL: `http://localhost:${PORT}`,
        viewport: { width: 1440, height: 900 },
      },
    },
    {
      // production build served by `vite preview`: UI-only smoke tests
      name: "chromium-prod",
      testMatch: /smoke\.spec\.ts/,
      use: {
        ...devices["Desktop Chrome"],
        baseURL: `http://localhost:${PROD_PORT}`,
        viewport: { width: 1440, height: 900 },
      },
    },
  ],
  webServer: [
    {
      command: `pnpm exec vite --port ${PORT} --strictPort`,
      url: `http://localhost:${PORT}`,
      reuseExistingServer: !CI,
      timeout: 60_000,
    },
    {
      command: `pnpm exec vite build && pnpm exec vite preview --port ${PROD_PORT} --strictPort`,
      url: `http://localhost:${PROD_PORT}`,
      reuseExistingServer: !CI,
      timeout: 180_000,
    },
  ],
});
