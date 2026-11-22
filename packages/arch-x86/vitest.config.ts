import { defineConfig } from "vitest/config";

// Used when running vitest from inside packages/arch-x86 (the root config covers repo-wide runs).
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    pool: "threads",
    maxWorkers: 10,
  },
});
