import { type AssembledProgram, Debugger, flatImage } from "@webemu/emu-core";
import { describe, expect, it } from "vitest";
import { arch6502, ca65LiteDialect } from "./index";
import { bare64kMachineProfile, SCREEN_BASE } from "./machine";
import { samples6502 } from "./samples";
import { asm } from "./test-utils";

/**
 * Pipeline: assemble -> export .bin / .prg -> load ONLY the exported bytes into a fresh machine
 * -> run -> check screen memory. Proves the export output is runnable.
 */

const exported = (prog: AssembledProgram, ext: string): Uint8Array => {
  const art = ca65LiteDialect.exportBinary?.(prog)?.find((a) => a.ext === ext);
  if (!art) throw new Error(`no .${ext} artifact`);
  return art.bytes;
};

function imageProgram(base: number, bytes: Uint8Array): AssembledProgram {
  return {
    arch: arch6502.id,
    dialect: ca65LiteDialect.id,
    format: "raw",
    chunks: [{ loadAddr: base, bytes }],
    entry: { pc: base },
    sourceMap: [],
    symbols: [],
    listing: [],
    diagnostics: [],
  };
}

/** PRG: two byte little-endian load address, then the image. */
const fromPrg = (prg: Uint8Array) =>
  imageProgram((prg[0] as number) | ((prg[1] as number) << 8), prg.subarray(2));

function runToHalt(p: AssembledProgram) {
  const m = bare64kMachineProfile.create(arch6502);
  const dbg = new Debugger(m);
  dbg.load(p);
  const slice = dbg.runSlice({ maxInstr: 100_000, deadlineMs: 5000, now: () => 0 });
  return { m, reason: slice?.reason };
}

const screen = (m: { memory: { readRange(a: number, n: number): Uint8Array } }, n: number) =>
  String.fromCharCode(...m.memory.readRange(SCREEN_BASE, n));

const CASES = [
  { id: "hello", text: "Hello, 6502!" },
  { id: "counter", text: "0123456789" },
  { id: "calls", text: "Hi!" },
];

describe("6502: exported images run from their own bytes", () => {
  for (const c of CASES) {
    const source = samples6502.find((s) => s.id === c.id)?.source ?? "";

    it(`${c.id}: .prg`, () => {
      const prog = asm(source);
      expect(prog.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
      const { m, reason } = runToHalt(fromPrg(exported(prog, "prg")));
      expect(reason).toBe("halt");
      expect(screen(m, c.text.length)).toBe(c.text);
    });

    it(`${c.id}: .bin at the original base`, () => {
      const prog = asm(source);
      const bin = exported(prog, "bin");
      expect(bin).toEqual(flatImage(prog).bytes);
      const { m, reason } = runToHalt(imageProgram(flatImage(prog).base, bin));
      expect(reason).toBe("halt");
      expect(screen(m, c.text.length)).toBe(c.text);
    });
  }

  it("the PRG header carries the load address", () => {
    const prg = exported(asm(".org $0801\nlda #1\nbrk\n"), "prg");
    expect([prg[0], prg[1]]).toEqual([0x01, 0x08]);
    expect(prg[2]).toBe(0xa9);
  });
});
