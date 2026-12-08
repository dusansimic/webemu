import { availableParallelism } from "node:os";
import { defineConfig } from "vitest/config";
import { webViteOptions } from "./vitest.shared";

// Used when running vitest from inside apps/web (the root config covers repo-wide runs).
export default defineConfig({
  ...webViteOptions,
  test: {
    name: "web",
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
    maxWorkers: process.env.CI ? undefined : Math.max(1, availableParallelism() - 2),
  },
});
