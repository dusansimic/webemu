import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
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
