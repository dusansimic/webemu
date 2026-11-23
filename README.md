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

## Downloading

The IDE toolbar's download menu saves the active source file, all project sources as a `.zip`,
the assembled binary and the assembler listing (`.lst`). Binaries depend on the output format:
x86 `.com` / `.exe` (MZ with relocation table) / `.bin` (also boot sectors), 6502 raw `.bin` and
Commodore `.prg`. Binary and listing downloads are disabled until the program is assembled, and
again when the source changes after assembling. Each project on the projects page also has a
"Download .zip" button.

PR screenshots of the download UI: `PR_SCREENS=1 pnpm --filter @webemu/web e2e download-screens`
(written to `apps/web/test-results/pr-screens/`).
