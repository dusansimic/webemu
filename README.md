![webemu: CPU emulator IDE in your browser. An 8086 chip with a window that shows a paused Hello, World program.](assets/banner.svg)

# webemu

Client-side (no backend) multi-architecture CPU emulator IDE for the browser, emu8086-style:
write assembly, assemble, step through execution, inspect registers, flags and memory.
First target: Intel 8086. See the [original spec](https://report.d4s4.xyz/p/RJuGfK6UQqJc).

Live at https://webemu.dusansimic.me. The old host webemu.d4s4.xyz redirects there (308, path and
query kept) through the small Cloudflare Worker in `apps/redirect`.

Stack: pnpm workspaces, TypeScript, Vite, React, shadcn/ui, Dockview, CodeMirror 6, Biome, Vitest.

## Setup

Prerequisites: [mise](https://mise.jdx.dev) (manages Node.js, pnpm, jactionlint, env vars, tasks
and daemons). Docker or Podman is needed only for `mise run preview`.

```sh
mise trust && mise install
mise run dev          # or: mise run dev:all
```

`mise install` also installs the pinned tools from `mise.lock`. NASM (conda) is not installed by
default: only `mise run nasm:fixtures` needs it, and it activates the `nasm` mise env
(`mise.nasm.toml`) on its own. CI does not install NASM.

## Tasks

`mise tasks` lists everything. Tasks that need `node_modules` run `install` first.

| Task                                          | What it does                                                                         |
| --------------------------------------------- | ------------------------------------------------------------------------------------ |
| `install`                                     | `pnpm install --frozen-lockfile` (skipped when fresh)                                |
| `dev`                                         | Vite dev server on `$WEBEMU_WEB_PORT`                                                |
| `dev:all`                                     | dev server + vitest watch + `tsc -b --watch` in parallel                             |
| `build`                                       | production build of `apps/web`                                                       |
| `lint` / `format`                             | Biome check (+ jactionlint for workflows) / Biome autofix                            |
| `typecheck`                                   | `tsc -b`                                                                             |
| `test`                                        | `test:unit` + `test:integration`                                                     |
| `test:unit` / `test:integration` / `test:e2e` | the three test tiers                                                                 |
| `e2e:install`                                 | install Playwright chromium                                                          |
| `fetch-tests`                                 | download SingleStepTests suites into `.cache/singlestep`                             |
| `nasm:fixtures`                               | regenerate NASM golden fixtures                                                      |
| `bench`                                       | debugger throughput benchmark (leaves two cores free)                                |
| `preview`                                     | build, then serve `dist` in an nginx container (`mise daemons stop preview` to stop) |
| `cf:preview` / `cf:deploy`                    | Cloudflare Workers preview / deploy                                                  |
| `ci`                                          | local pre-push gate: lint, typecheck, unit tests, build                              |

`mise run preview` uses Docker by default; use `CONTAINER_ENGINE=podman mise run preview` for
Podman. The container name includes the port base, so worktrees do not collide.

## Ports

Ports derive from a hash of the checkout path, so each git worktree gets its own range
(`mise env | grep WEBEMU`):

| Variable               | Value                       | Used by                            |
| ---------------------- | --------------------------- | ---------------------------------- |
| `WEBEMU_PORT_BASE`     | `20000 + (hash % 2000) * 4` | base                               |
| `WEBEMU_WEB_PORT`      | base                        | Vite dev server / `vite preview`   |
| `WEBEMU_E2E_PORT`      | base + 1                    | Playwright dev server              |
| `WEBEMU_E2E_PROD_PORT` | base + 2                    | Playwright production-build server |
| `WEBEMU_PREVIEW_PORT`  | base + 3                    | nginx preview container            |

Override any of them in a gitignored `.env` or `mise.local.toml`.

## Test tiers

| Tier        | Files                                                                                                                                           | Run                         |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| unit        | `*.test.ts(x)`: one module or package, no external data                                                                                         | `mise run test:unit`        |
| integration | `*.int.test.ts(x)`: crosses packages, or reads external data (SingleStepTests, NASM corpus)                                                     | `mise run test:integration` |
| e2e         | Playwright specs in `apps/web/e2e`: `chromium` (dev server) and `chromium-prod` (`smoke.spec.ts`, production build via `vite preview`, UI only) | `mise run test:e2e`         |

Vitest runs local workers with `nproc - 2` threads, so two cores stay free. Set `SST_ALL=1` for the
full SingleStepTests suites.

Original spec of the project: https://report.d4s4.xyz/p/RJuGfK6UQqJc

## Downloading

The IDE toolbar's download menu saves the active source file, all project sources as a `.zip`,
the assembled binary and the assembler listing (`.lst`). Binaries depend on the output format:
x86 `.com` / `.exe` (MZ with relocation table) / `.bin` (also boot sectors), 6502 raw `.bin` and
Commodore `.prg`. Binary and listing downloads are disabled until the program is assembled, and
again when the source changes after assembling. Each project on the projects page also has a
"Download .zip" button.

PR screenshots of the download UI: `PR_SCREENS=1 mise exec -- pnpm --filter @webemu/web e2e download-screens`
(written to `apps/web/test-results/pr-screens/`).
