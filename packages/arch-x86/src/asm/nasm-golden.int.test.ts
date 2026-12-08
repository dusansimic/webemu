import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { x86EmuDialect } from "./dialect";

interface Fixture {
  id: string;
  ours: string;
  nasm?: string;
  data: boolean;
  source: "nasm" | "hand";
  bytes: string;
}

/** Documented, intentional differences from NASM (source text -> reason). */
const ALLOWED_DIFFERENCES: Record<string, string> = {
  // NASM encodes `int 3` as CD 03; emu8086 (and the task spec) use the one-byte breakpoint CC.
  "int 3": "INT 3 assembles to the one-byte CC breakpoint opcode (NASM uses CD 03)",
};

const fixtures = JSON.parse(
  readFileSync(new URL("./__fixtures__/nasm.json", import.meta.url), "utf8"),
) as { dataOurs: string; entries: Fixture[] };

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

describe("NASM golden corpus", () => {
  const entries = fixtures.entries;

  it("has at least 300 forms", () => {
    expect(entries.length).toBeGreaterThanOrEqual(300);
  });

  let failures = 0;
  for (const e of entries) {
    it(`${e.id}: ${e.ours.replace(/\n/g, " ; ").slice(0, 60)}`, () => {
      const src = `org 100h\n${e.ours}${e.data ? `\n${fixtures.dataOurs}` : ""}\n`;
      const r = x86EmuDialect.assemble({ files: { "t.asm": src }, entry: "t.asm" });
      const errors = r.diagnostics.filter((d) => d.severity === "error");
      expect(errors, JSON.stringify(errors)).toEqual([]);
      const all = Buffer.concat(r.chunks.map((c) => Buffer.from(c.bytes)));
      if (ALLOWED_DIFFERENCES[e.ours]) return;
      if (hex(all) !== e.bytes) failures++;
      expect(hex(all), `${e.ours} (nasm: ${e.nasm ?? "hand"})`).toBe(e.bytes);
    });
  }

  it("reports pass rate", () => {
    expect(failures).toBe(0);
  });
});
