import { readFileSync } from "node:fs";
import type { ReadOnlyBus } from "@webemu/emu-core";
import { describe, expect, it } from "vitest";
import { x86Disassembler } from "../disasm";
import { x86EmuDialect } from "./dialect";

interface Fixture {
  id: string;
  ours: string;
  data: boolean;
  bytes: string;
}

const fixtures = JSON.parse(
  readFileSync(new URL("./__fixtures__/nasm.json", import.meta.url), "utf8"),
) as { dataOurs: string; entries: Fixture[] };

const ORG = 0x100;

/** Entries whose round trip is intentionally not byte-identical, with the reason. */
const EXCEPTIONS: Record<string, string> = {
  e554: "NASM encodes `int 3` as CD 03; the disassembler prints INT 3 and our assembler emits the one-byte CC",
  e587: "a lone prefix has no instruction to attach to: the decoder consumes the bytes that follow",
  e589: "a lone prefix has no instruction to attach to: the decoder consumes the bytes that follow",
  e590: "a lone prefix has no instruction to attach to: the decoder consumes the bytes that follow",
  e591: "a lone prefix has no instruction to attach to: the decoder consumes the bytes that follow",
};

/** Entries made only of data directives (DB/DW/DD): there is no instruction to disassemble. */
const isDataOnly = (src: string) =>
  src.split("\n").every((l) => /^\s*(\w+:\s*)?(d[bwd]\b|even\b|align\b)/i.test(l));

const hex = (b: ArrayLike<number>) => Buffer.from(Uint8Array.from(b)).toString("hex");

function busOver(bytes: Uint8Array): ReadOnlyBus {
  const rd = (a: number) => bytes[a - ORG] ?? 0;
  return {
    read8: rd,
    read16: (a) => rd(a) | (rd(a + 1) << 8),
    read32: (a) => (rd(a) | (rd(a + 1) << 8) | (rd(a + 2) << 16) | (rd(a + 3) << 24)) >>> 0,
    readBytes: (a, n) => Uint8Array.from({ length: n }, (_, i) => rd(a + i)),
  };
}

function assembleBytes(src: string): { bytes: string; errors: string[] } {
  const r = x86EmuDialect.assemble({ files: { "t.asm": src }, entry: "t.asm" });
  const errors = r.diagnostics.filter((d) => d.severity === "error").map((d) => d.message);
  return { bytes: hex(Buffer.concat(r.chunks.map((c) => Buffer.from(c.bytes)))), errors };
}

describe("disassemble -> assemble round trip over the NASM corpus", () => {
  for (const e of fixtures.entries) {
    it(`${e.id}: ${e.ours.replace(/\n/g, " ; ").slice(0, 50)}`, () => {
      const all = Uint8Array.from(Buffer.from(e.bytes, "hex"));
      // For `data` entries the trailing bytes are the data definitions, not code.
      const dataLen = e.data
        ? Buffer.from(assembleBytes(`org 100h\n${fixtures.dataOurs}\n`).bytes, "hex").length
        : 0;
      const codeLen = all.length - dataLen;
      const bus = busOver(all);
      const texts: string[] = [];
      for (let off = 0; off < codeLen; ) {
        const d = x86Disassembler.decode(bus, ORG + off);
        expect(d.len, `${e.id} zero length`).toBeGreaterThan(0);
        texts.push(d.text);
        off += d.len;
      }
      const src = `org 100h\n${texts.join("\n")}${e.data ? `\n${fixtures.dataOurs}` : ""}\n`;
      const again = assembleBytes(src);
      if (EXCEPTIONS[e.id] || isDataOnly(e.ours)) return;
      expect(again.errors, `source:\n${src}`).toEqual([]);
      expect(again.bytes, `source:\n${src}`).toBe(e.bytes);
    });
  }
});
