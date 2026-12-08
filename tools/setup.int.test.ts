import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Contract of the mise based dev setup: CI, README and mise.toml must agree. */

const root = new URL("..", import.meta.url).pathname;
const read = (p: string) => readFileSync(join(root, p), "utf8");

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

const misetoml = read("mise.toml");

/** Task name -> body text of its [tasks.x] section. */
function tasks(): Map<string, string> {
  const out = new Map<string, string>();
  const parts = misetoml.split(/^(?=\[)/m);
  for (const part of parts) {
    const m = /^\[tasks\.(?:"([^"]+)"|([A-Za-z0-9_-]+))\]/.exec(part);
    if (m) out.set((m[1] ?? m[2]) as string, part);
  }
  return out;
}
const taskMap = tasks();

function ciFiles(): string[] {
  const files: string[] = [];
  const wf = join(root, ".github/workflows");
  if (existsSync(wf)) files.push(...walk(wf).filter((f) => /\.ya?ml$/.test(f)));
  const actions = join(root, ".github/actions");
  if (existsSync(actions)) files.push(...walk(actions).filter((f) => /\.ya?ml$/.test(f)));
  return files;
}

describe("mise tasks", () => {
  it("defines tasks", () => {
    expect(taskMap.size).toBeGreaterThan(5);
    for (const t of ["install", "test:unit", "test:integration", "lint", "typecheck"])
      expect(taskMap.has(t), t).toBe(true);
  });

  it("every task has a description", () => {
    for (const [name, body] of taskMap) {
      expect(/^description\s*=\s*"[^"]+"/m.test(body), `task ${name} needs a description`).toBe(
        true,
      );
    }
  });

  it("every `mise run <task>` in CI files exists", () => {
    const files = ciFiles();
    expect(files.length).toBeGreaterThan(0);
    let used = 0;
    for (const f of files) {
      const text = readFileSync(f, "utf8");
      for (const m of text.matchAll(/mise run\s+["']?([A-Za-z0-9_:.-]+)/g)) {
        used++;
        expect(taskMap.has(m[1] as string), `${f}: unknown mise task "${m[1]}"`).toBe(true);
      }
    }
    expect(used).toBeGreaterThan(0);
  });
});

describe("tool versions", () => {
  it("pnpm version in mise.toml equals package.json packageManager", () => {
    const pkg = JSON.parse(read("package.json")) as { packageManager?: string };
    const fromPkg = /^pnpm@(\d+\.\d+\.\d+)/.exec(pkg.packageManager ?? "")?.[1];
    const fromMise = /^pnpm\s*=\s*"(\d+\.\d+\.\d+)"/m.exec(misetoml)?.[1];
    expect(fromPkg).toBeDefined();
    expect(fromMise).toBe(fromPkg);
  });

  it("root package.json has no scripts (mise owns tasks)", () => {
    const pkg = JSON.parse(read("package.json")) as Record<string, unknown>;
    expect(pkg.scripts).toBeUndefined();
  });
});

describe("removed files", () => {
  it("mprocs.yaml and docs/plan.html are gone", () => {
    expect(existsSync(join(root, "mprocs.yaml"))).toBe(false);
    expect(existsSync(join(root, "docs/plan.html"))).toBe(false);
  });
});

describe("worktree safe ports", () => {
  it("derives the port base from config_root", () => {
    const line = /^WEBEMU_PORT_BASE\s*=.*$/m.exec(misetoml)?.[0] ?? "";
    expect(line).toContain("config_root");
  });

  const names = [
    "WEBEMU_WEB_PORT",
    "WEBEMU_E2E_PORT",
    "WEBEMU_E2E_PROD_PORT",
    "WEBEMU_PREVIEW_PORT",
  ];
  // `mise run` exports these; a bare `vitest` run does not, so skip then.
  const set = names.every((n) => process.env[n] !== undefined);
  it.skipIf(!set)("env ports are distinct integers in 1024..65535", () => {
    const ports = names.map((n) => Number(process.env[n]));
    for (const [i, p] of ports.entries())
      expect(Number.isInteger(p) && p >= 1024 && p <= 65535, `${names[i]}=${p}`).toBe(true);
    expect(new Set(ports).size).toBe(ports.length);
  });
});
