import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";

// Shared by apps/web/vitest.config.ts and the root vitest.config.ts web projects.
export const webViteOptions = {
  plugins: [react()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
};
