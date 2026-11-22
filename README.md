# webemu

Client-side (no backend) multi-architecture CPU emulator IDE for the browser, emu8086-style:
write assembly, assemble, step through execution, inspect registers, flags and memory.
First target: Intel 8086. See `docs/plan.html` for the full spec.

Stack: pnpm workspaces, TypeScript, Vite, React, shadcn/ui, Dockview, CodeMirror 6, Biome, Vitest.

## Commands

```sh
pnpm install
pnpm dev         # web app dev server
pnpm build       # production build of apps/web
pnpm lint        # biome check
pnpm format      # biome check --write
pnpm typecheck   # tsc -b (project references)
pnpm test        # vitest run
mprocs           # web + vitest watch + tsc watch
```
