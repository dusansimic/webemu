import { Debugger } from "@webemu/emu-core";
import { describe, expect, it } from "vitest";
import { arch6502 } from "../arch";
import { bare64kMachineProfile, SCREEN_BASE } from "../machine";
import { asm } from "../test-utils";
import { samples6502 } from "./index";

const screenText = (m: { memory: { readRange(a: number, n: number): Uint8Array } }, n: number) =>
  String.fromCharCode(...m.memory.readRange(SCREEN_BASE, n));

function run(id: string) {
  const sample = samples6502.find((s) => s.id === id);
  if (!sample) throw new Error(id);
  const p = asm(sample.source);
  expect(p.diagnostics.filter((d) => d.severity !== "info")).toEqual([]);
  const m = bare64kMachineProfile.create(arch6502);
  const dbg = new Debugger(m);
  dbg.load(p);
  return { m, dbg };
}

describe("6502 samples", () => {
  it("have unique ids and assemble cleanly", () => {
    expect(new Set(samples6502.map((s) => s.id)).size).toBe(samples6502.length);
    expect(samples6502.length).toBeGreaterThanOrEqual(3);
    for (const s of samples6502) expect(asm(s.source).diagnostics).toEqual([]);
  });
  it("hello prints and halts", () => {
    const { m, dbg } = run("hello");
    expect(dbg.runSlice({ maxInstr: 10_000, deadlineMs: 1000, now: () => 0 })?.reason).toBe("halt");
    expect(screenText(m, 12)).toBe("Hello, 6502!");
  });
  it("counter prints digits", () => {
    const { m, dbg } = run("counter");
    expect(dbg.runSlice({ maxInstr: 10_000, deadlineMs: 1000, now: () => 0 })?.reason).toBe("halt");
    expect(screenText(m, 10)).toBe("0123456789");
    expect(m.memory.read8(0x10)).toBe(10);
  });
  it("calls prints Hi! through subroutines", () => {
    const { m, dbg } = run("calls");
    expect(dbg.runSlice({ maxInstr: 10_000, deadlineMs: 1000, now: () => 0 })?.reason).toBe("halt");
    expect(screenText(m, 3)).toBe("Hi!");
    expect(m.cpu.getReg("SP")).toBe(0xfdn); // balanced: back at the reset value
  });
  it("keyecho echoes keys until Esc", () => {
    const { m, dbg } = run("keyecho");
    const slice = () => dbg.runSlice({ maxInstr: 10_000, deadlineMs: 1000, now: () => 0 });
    // the program polls: it never blocks, so give it some time, then type
    slice();
    for (const ascii of [0x61, 0x62, 27]) {
      m.input({ key: "", code: "", ascii, scan: 0, shift: false, ctrl: false, alt: false });
      for (let i = 0; i < 40; i++) dbg.stepInto();
    }
    expect(screenText(m, 2)).toBe("ab");
    expect(dbg.getStatus()).toBe("halted");
  });
});
