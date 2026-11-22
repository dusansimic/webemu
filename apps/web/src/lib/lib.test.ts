import type { AssembledProgram, SourceMapEntry } from "@webemu/emu-core";
import { toy8Arch } from "@webemu/emu-core/testing";
import { describe, expect, test } from "vitest";
import { lineBreakpointsToAddresses, toggleLine } from "./breakpoints";
import { computeControls } from "./controls";
import { delayToIndex, indexToDelay } from "./delay";
import { bytesToWord, parseField, wordToBytes } from "./inspector";
import { aliasesOf, byteSplit, regValue, resolveWrite } from "./registers";
import { SourceMapIndex } from "./sourcemap";

const e = (
  addr: number,
  len: number,
  line: number,
  extra: Partial<SourceMapEntry> = {},
): SourceMapEntry => ({
  addr,
  len,
  file: "main.asm",
  line,
  colFrom: 0,
  colTo: 1,
  ...extra,
});

describe("SourceMapIndex", () => {
  const idx = new SourceMapIndex([
    e(0x10, 3, 2),
    e(0x0, 2, 1),
    e(0x13, 1, 3, { macroStack: [{ file: "main.asm", line: 9 }] }),
    e(0x14, 0, 4),
    e(0x20, 2, 2), // second entry for line 2 must not replace the first
  ]);
  test("addr lookup covers the whole instruction", () => {
    expect(idx.lookupAddr(0x0)?.line).toBe(1);
    expect(idx.lookupAddr(0x1)?.line).toBe(1);
    expect(idx.lookupAddr(0x2)).toBeUndefined();
    expect(idx.lookupAddr(0x10)?.line).toBe(2);
    expect(idx.lookupAddr(0x12)?.line).toBe(2);
    expect(idx.lookupAddr(0x13)?.line).toBe(3);
    expect(idx.lookupAddr(0x14)).toBeUndefined();
    expect(idx.lookupAddr(0x21)?.line).toBe(2);
    expect(idx.lookupAddr(0x999)).toBeUndefined();
  });
  test("line lookup returns the first entry; macro call sites are indexed", () => {
    expect(idx.lookupLine("main.asm", 2)?.addr).toBe(0x10);
    expect(idx.lookupLine("main.asm", 4)?.len).toBe(0);
    expect(idx.lookupLine("other.asm", 1)).toBeUndefined();
    expect([...idx.macroCallLines("main.asm")]).toEqual([9]);
  });
});

describe("breakpoints", () => {
  const program = { sourceMap: [e(0x10, 2, 5), e(0x12, 1, 6)] } as unknown as AssembledProgram;
  test("source lines map to pc breakpoints, lines without code are dropped", () => {
    const bps = lineBreakpointsToAddresses(program, { "main.asm": [5, 6, 99] });
    expect(bps.map((b) => (b.kind === "pc" ? b.addr : -1))).toEqual([0x10, 0x12]);
    expect(bps[0]?.enabled).toBe(true);
  });
  test("no program → no breakpoints", () => {
    expect(lineBreakpointsToAddresses(null, { a: [1] })).toEqual([]);
  });
  test("toggleLine adds sorted and removes", () => {
    expect(toggleLine([5], 2)).toEqual([2, 5]);
    expect(toggleLine([2, 5], 2)).toEqual([5]);
  });
});

describe("inspector parsing", () => {
  test("bare digits use the field radix", () => {
    expect(parseField("hex", "ff", 16)).toEqual({ ok: true, value: 0xffn });
    expect(parseField("bin", "1010 0101", 8)).toEqual({ ok: true, value: 0xa5n });
    expect(parseField("oct", "17", 8)).toEqual({ ok: true, value: 15n });
    expect(parseField("sdec", "-1", 8)).toEqual({ ok: true, value: 0xffn });
    expect(parseField("udec", "300", 8)).toEqual({ ok: true, value: 44n }); // wraps
  });
  test("parseValue syntax still works", () => {
    expect(parseField("hex", "1Ah", 16)).toEqual({ ok: true, value: 0x1an });
    expect(parseField("udec", "'A'", 8)).toEqual({ ok: true, value: 65n });
    expect(parseField("hex", "zz", 8).ok).toBe(false);
  });
  test("memory word <-> bytes honours endianness", () => {
    expect(Array.from(wordToBytes(0x1234n, 16, "little"))).toEqual([0x34, 0x12]);
    expect(Array.from(wordToBytes(0x1234n, 16, "big"))).toEqual([0x12, 0x34]);
    expect(bytesToWord(Uint8Array.of(0x34, 0x12), "little")).toBe(0x1234n);
    expect(bytesToWord(Uint8Array.of(0x12, 0x34), "big")).toBe(0x1234n);
  });
});

describe("register helpers (derived from aliasOf)", () => {
  // synthetic arch with a 16-bit register and two 8-bit halves: no hardcoded names in the UI code
  const arch = {
    registers: [
      { id: "R", name: "R", bits: 16, group: "gp", editable: true },
      {
        id: "Rh",
        name: "Rh",
        bits: 8,
        group: "gp",
        editable: true,
        aliasOf: { parent: "R", shift: 8 },
      },
      {
        id: "Rl",
        name: "Rl",
        bits: 8,
        group: "gp",
        editable: true,
        aliasOf: { parent: "R", shift: 0 },
      },
      { id: "Q", name: "Q", bits: 16, group: "gp", editable: true },
    ],
  } as unknown as typeof toy8Arch;
  const snap = { regs: { R: 0x1234n, Q: 1n } } as never;
  test("byte split + alias values", () => {
    expect(byteSplit(arch, "R")?.map((r) => r.id)).toEqual(["Rh", "Rl"]);
    expect(byteSplit(arch, "Q")).toBeUndefined();
    expect(aliasesOf(arch, "R").map((r) => r.id)).toEqual(["Rh", "Rl"]);
    expect(regValue(arch, { R: 0x1234n }, "Rh")).toBe(0x12n);
    expect(regValue(arch, { R: 0x1234n }, "Rl")).toBe(0x34n);
  });
  test("writes to aliases merge into the parent", () => {
    expect(resolveWrite(arch, snap, "Rh", 0xabn)).toEqual({ id: "R", value: 0xab34n });
    expect(resolveWrite(arch, snap, "Rl", 0x1ffn)).toEqual({ id: "R", value: 0x12ffn });
    expect(resolveWrite(arch, snap, "Q", 0x1_0002n)).toEqual({ id: "Q", value: 2n });
  });
  test("toy8 has no splittable registers", () => {
    for (const r of toy8Arch.registers) expect(byteSplit(toy8Arch, r.id)).toBeUndefined();
  });
});

describe("controls & delay", () => {
  const base = {
    loaded: true,
    stale: false,
    assembling: false,
    status: "paused" as const,
    canStepBack: true,
  };
  test("paused", () => {
    const c = computeControls(base);
    expect(c).toMatchObject({
      stepInto: true,
      run: true,
      pause: false,
      stepBack: true,
      primary: "run",
    });
  });
  test("not loaded or stale → F5 assembles", () => {
    expect(computeControls({ ...base, loaded: false }).primary).toBe("assemble");
    expect(computeControls({ ...base, stale: true }).primary).toBe("assemble");
    expect(computeControls({ ...base, loaded: false }).stepInto).toBe(false);
  });
  test("running only allows pause/reset", () => {
    const c = computeControls({ ...base, status: "running" });
    expect(c).toMatchObject({
      stepInto: false,
      run: false,
      pause: true,
      stepBack: false,
      reset: true,
    });
  });
  test("halted allows step back but not stepping", () => {
    const c = computeControls({ ...base, status: "halted" });
    expect(c).toMatchObject({ stepInto: false, run: false, stepBack: true });
  });
  test("delay steps", () => {
    expect(indexToDelay(0)).toBe(0);
    expect(indexToDelay(7)).toBe(2000);
    expect(delayToIndex(200)).toBe(4);
    expect(delayToIndex(150)).toBe(3);
  });
});
