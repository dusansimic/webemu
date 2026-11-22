// Node resolve hook: lets `node --experimental-transform-types` load the monorepo's TS sources
// that use extensionless relative imports ("./cpu", "../decode").
import { register } from "node:module";

export function installHook() {
  register(import.meta.url);
}

export async function resolve(specifier, context, nextResolve) {
  try {
    return await nextResolve(specifier, context);
  } catch (err) {
    if (specifier.startsWith(".") || specifier.startsWith("/")) {
      for (const suffix of [".ts", "/index.ts"]) {
        try {
          return await nextResolve(specifier + suffix, context);
        } catch {}
      }
    }
    throw err;
  }
}
