import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Ports come from mise (worktree-safe); Vite defaults when unset.
const webPort = process.env.WEBEMU_WEB_PORT ? Number(process.env.WEBEMU_WEB_PORT) : undefined;

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { port: webPort ?? 5173, strictPort: webPort !== undefined },
  preview: { port: webPort ?? 4173, strictPort: webPort !== undefined },
  worker: { format: "es" },
  build: {
    rolldownOptions: {
      output: {
        // vendor chunks: keep the projects page (main entry) small; the IDE route loads the rest
        codeSplitting: {
          groups: [
            {
              name: "codemirror",
              test: /node_modules[\\/](@codemirror|@lezer|crelt|style-mod|w3c-keyname)/,
              priority: 30,
            },
            { name: "dockview", test: /node_modules[\\/]dockview/, priority: 30 },
            {
              name: "radix",
              test: /node_modules[\\/](radix-ui|@radix-ui|@floating-ui|aria-hidden|react-remove-scroll)/,
              priority: 20,
            },
            {
              name: "webemu",
              test: /packages[\\/](arch-|emu-core|machine-|asm-kit|workers|devices)/,
              priority: 20,
            },
            {
              name: "react",
              test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
              priority: 20,
            },
          ],
        },
      },
    },
  },
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
});
