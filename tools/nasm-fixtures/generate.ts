/**
 * Generates `packages/arch-x86/src/asm/__fixtures__/nasm.json` by assembling every corpus entry
 * with a local NASM (`bits 16`, `org 0x100`, flat binary).
 *
 *   mise run nasm:fixtures
 *
 * NASM is provided by mise (`conda:nasm` in mise.nasm.toml, activated by `mise --env nasm`).
 * Lookup order: $NASM, `nasm` on PATH, legacy `.cache/nasm-env/bin/nasm` as a fallback.
 * Entries with hand-verified `bytes` skip NASM.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { corpus, DATA_NASM, DATA_OURS, toNasm } from "./corpus.ts";

function onPath(): boolean {
  try {
    execFileSync("nasm", ["-v"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const legacy = join(root, ".cache/nasm-env/bin/nasm");
const nasm = process.env.NASM ?? (existsSync(legacy) && !onPath() ? legacy : "nasm");
const version = execFileSync(nasm, ["-v"], { encoding: "utf8" }).trim();

const dir = mkdtempSync(join(tmpdir(), "nasm-fixtures-"));
const out: unknown[] = [];
const failures: string[] = [];
try {
  for (const e of corpus) {
    if (e.bytes !== undefined) {
      out.push({ id: e.id, ours: e.ours, data: !!e.data, source: "hand", bytes: e.bytes });
      continue;
    }
    const nasmText = e.nasm ?? toNasm(e.ours);
    const src = `bits 16\norg 0x100\n${nasmText}${e.data ? `\n${DATA_NASM}` : ""}\n`;
    const asm = join(dir, "t.asm");
    const bin = join(dir, "t.bin");
    writeFileSync(asm, src);
    try {
      execFileSync(nasm, ["-f", "bin", asm, "-o", bin], { stdio: "pipe" });
    } catch (err) {
      failures.push(
        `${e.id}: ${JSON.stringify(nasmText)}\n${(err as { stderr?: Buffer }).stderr?.toString() ?? err}`,
      );
      continue;
    }
    out.push({
      id: e.id,
      ours: e.ours,
      nasm: nasmText,
      data: !!e.data,
      source: "nasm",
      bytes: readFileSync(bin).toString("hex"),
    });
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
if (failures.length > 0) {
  console.error(`${failures.length} entries failed in NASM:\n${failures.join("\n")}`);
  process.exitCode = 1;
}
const dest = join(root, "packages/arch-x86/src/asm/__fixtures__/nasm.json");
mkdirSync(dirname(dest), { recursive: true });
writeFileSync(
  dest,
  `${JSON.stringify({ generator: "tools/nasm-fixtures/generate.ts", nasm: version, dataOurs: DATA_OURS, dataNasm: DATA_NASM, entries: out }, null, 1)}\n`,
);
console.log(`${out.length}/${corpus.length} fixtures written (${version})`);
