import { x86Samples } from "@webemu/arch-x86";
import { Debugger } from "@webemu/emu-core";
import { describe, expect, it } from "vitest";
import { BDA } from "./layout";
import { assemble, errorsOf, key, newMachine, screenText } from "./test-helpers";

const KEYS: Record<string, string> = {
  keyecho: "hi\rok\x1b",
  lineinput: "Hello\r",
  "stdio-demo": "Ana\r",
};

/** Memory bytes the keyboard ring buffer occupies: `input()` writes there outside the journal. */
const KB_FROM = BDA.kbHead;
const KB_TO = BDA.kbBuffer + 32;

function sameMemory(a: Uint8Array, b: Uint8Array): number {
  for (let i = 0; i < a.length; i++) {
    if (i >= KB_FROM && i < KB_TO) continue;
    if (a[i] !== b[i]) return i;
  }
  return -1;
}

/** Step until halt, typing `keys` whenever the machine waits. */
function runDebugger(dbg: Debugger, keys: string, limit = 500_000): number {
  let i = 0;
  let n = 0;
  for (; n < limit; n++) {
    const s = dbg.stepInto();
    if (s.reason === "halt") return n;
    if (s.reason === "wait-input") {
      const k = keys[i++];
      if (k === undefined) throw new Error("ran out of keys");
      dbg.machine.input(key(k));
    }
  }
  throw new Error("did not halt");
}

describe("step-back through HLE services", () => {
  for (const sample of x86Samples) {
    it(`${sample.id}: stepping back to the start restores memory and registers exactly`, () => {
      const prog = assemble(sample.source);
      expect(errorsOf(prog)).toEqual([]);
      const m = newMachine();
      const dbg = new Debugger(m, { journalCapacity: 1_000_000 });
      dbg.load(prog);
      const mem0 = m.memory.data.slice();
      const regs0 = m.cpu.saveRegs();
      const steps = runDebugger(dbg, KEYS[sample.id] ?? "");
      expect(steps).toBeGreaterThan(3);
      const finalText = screenText(m);

      // half-way checkpoint on the way back
      const half = Math.floor(steps / 2);
      const back = dbg.stepBack(steps - half);
      expect(back.reason).toBe("step");
      const memHalf = m.memory.data.slice();
      const regsHalf = m.cpu.saveRegs();

      // go forward again: deterministic result
      runDebugger(dbg, "");
      expect(screenText(m)).toBe(finalText);
      dbg.stepBack(steps - half);
      expect(sameMemory(m.memory.data, memHalf)).toBe(-1);
      expect(m.cpu.saveRegs()).toEqual(regsHalf);

      // all the way back
      dbg.stepBack(half);
      expect(dbg.stepBack(1).reason).toBe("end-of-history");
      expect(sameMemory(m.memory.data, mem0)).toBe(-1);
      expect(m.cpu.saveRegs()).toEqual(regs0);
    });
  }

  it("an INT 21h/09h step is undone atomically (screen, cursor)", () => {
    const hello = x86Samples.find((s) => s.id === "hello");
    const m = newMachine();
    const dbg = new Debugger(m);
    dbg.load(assemble(hello?.source ?? ""));
    dbg.stepInto(); // mov dx
    dbg.stepInto(); // mov ah
    dbg.stepInto(); // int 21h (whole print in one step)
    expect(screenText(m)).toBe("Hello, World!");
    dbg.stepBack(1);
    expect(screenText(m)).toBe("");
    expect(m.bus.read16(BDA.cursorPos)).toBe(0);
  });

  it("consumed keys are re-delivered after stepping back over the read", () => {
    const m = newMachine();
    const dbg = new Debugger(m);
    dbg.load(assemble("#MAKE_COM#\nORG 100h\nmov ah, 0\nint 16h\nhlt\n"));
    dbg.stepInto();
    expect(dbg.stepInto().reason).toBe("wait-input");
    m.input(key("z"));
    expect(dbg.stepInto().reason).toBe("step");
    expect(Number(m.cpu.getReg("AX")) & 0xff).toBe("z".charCodeAt(0));
    dbg.stepBack(1);
    dbg.machine.cpu.setReg("AX", 0x0000n);
    expect(dbg.stepInto().reason).toBe("step"); // the key is still there
    expect(Number(m.cpu.getReg("AX")) & 0xff).toBe("z".charCodeAt(0));
  });
});
