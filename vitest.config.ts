import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // leave 2 of 12 cores free so the laptop stays usable during the SingleStepTests suite;
    // CI runners have few cores, so use vitest's default there (oversubscribing breaks timing tests)
    maxWorkers: process.env.CI ? undefined : 10,
    projects: [
      { test: { name: "packages", environment: "node", include: ["packages/*/src/**/*.test.ts"] } },
      "apps/web",
    ],
  },
});
