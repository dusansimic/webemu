import { availableParallelism } from "node:os";
import { defineConfig } from "vitest/config";
import { webViteOptions } from "./apps/web/vitest.shared.ts";

// Web projects share the react plugin and `@` alias with apps/web/vitest.config.ts.
// Tiers: unit = *.test.ts(x), integration = *.int.test.ts(x). Run with
// `vitest run --project 'unit:*'` or `--project 'integration:*'`.
const INT = "**/*.int.test.{ts,tsx}";
export default defineConfig({
  test: {
    // leave 2 cores free so the laptop stays usable during the SingleStepTests suite;
    // CI runners have few cores, so use vitest's default there (oversubscribing breaks timing tests)
    maxWorkers: process.env.CI ? undefined : Math.max(1, availableParallelism() - 2),
    // integration tiers may be empty
    passWithNoTests: true,
    projects: [
      {
        test: {
          name: "unit:packages",
          environment: "node",
          include: ["packages/*/src/**/*.test.ts"],
          exclude: [INT, "**/node_modules/**"],
        },
      },
      {
        test: {
          name: "unit:redirect",
          environment: "node",
          include: ["apps/redirect/src/**/*.test.ts"],
          exclude: [INT, "**/node_modules/**"],
        },
      },
      {
        ...webViteOptions,
        test: {
          name: "unit:web",
          root: "apps/web",
          environment: "jsdom",
          include: ["src/**/*.test.{ts,tsx}"],
          exclude: [INT, "**/node_modules/**"],
        },
      },
      {
        test: {
          name: "integration:packages",
          environment: "node",
          include: ["packages/*/src/**/*.int.test.ts", "tools/**/*.int.test.ts"],
        },
      },
      {
        ...webViteOptions,
        test: {
          name: "integration:web",
          root: "apps/web",
          environment: "jsdom",
          include: ["src/**/*.int.test.{ts,tsx}"],
        },
      },
    ],
  },
});
