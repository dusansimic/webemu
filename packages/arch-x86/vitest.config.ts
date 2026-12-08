import { availableParallelism } from "node:os";
import { defineConfig } from "vitest/config";

// Used when running vitest from inside packages/arch-x86 (the root config covers repo-wide runs and splits
// tiers). Here the include matches both unit (*.test.ts) and integration (*.int.test.ts) files.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    pool: "threads",
    maxWorkers: process.env.CI ? undefined : Math.max(1, availableParallelism() - 2),
  },
});
