import { Debugger } from "@webemu/emu-core";
import { describe, expect, it } from "vitest";
import { arch6502 } from "./arch";
import { bare64kMachineProfile } from "./machine";
import { asm } from "./test-utils";

const PROGRAM = `
        .org $0600
start:  ldx #0
        jsr sub
        inx
        sta $0400
        jsr sub
        brk
sub:    lda #$41
        pha
        pla
        sta $0200,x
        inx
        php
        plp
        rts
`;

function setup() {
  const m = bare64kMachineProfile.create(arch6502);
  const dbg = new Debugger(m);
  const p = asm(PROGRAM);
  expect(p.diagnostics).toEqual([]);
  dbg.load(p);
  return { m, dbg, p };
}

type State = { regs: number[]; mem: Uint8Array };

const state = (m: ReturnType<typeof setup>["m"]): State => ({
  regs: [...m.cpu.saveRegs()],
  mem: (m.memory as unknown as { data: Uint8Array }).data.slice(),
});

/** Registers via toEqual (readable diff); 64 KB memory via a byte compare (toEqual on it is slow). */
function expectState(actual: State, expected: State | undefined): void {
  if (!expected) throw new Error("missing expected state");
  expect(actual.regs).toEqual(expected.regs);
  expect(Buffer.compare(actual.mem, expected.mem), "memory differs").toBe(0);
}

describe("Debugger over the 6502 machine", () => {
  it("steps and steps back with exact state restoration", () => {
    const { m, dbg } = setup();
    const history = [state(m)];
    let n = 0;
    for (;;) {
      const s = dbg.stepInto();
      if (s.reason !== "step") break;
      history.push(state(m));
      n++;
    }
    expect(n).toBeGreaterThan(20);
    for (let i = n - 1; i >= 0; i--) {
      expect(dbg.stepBack().reason).toBe("step");
      expectState(state(m), history[i]);
    }
    expect(dbg.stepBack().reason).toBe("end-of-history");
    // and forward again reproduces the same trace
    for (let i = 1; i <= n; i++) {
      dbg.stepInto();
      expectState(state(m), history[i]);
    }
  });

  it("tracks the call stack with the shadow stack (fast-path hooks)", () => {
    const { dbg, p } = setup();
    const sub = p.symbols.find((s) => s.name === "sub")?.addr as number;
    dbg.stepInto(); // ldx
    dbg.stepInto(); // jsr
    const snap = dbg.snapshot();
    expect(snap.pc).toBe(sub);
    expect(snap.callStack).toEqual([{ callerPc: 0x602, returnAddr: 0x605, target: sub, sp: 0xfb }]);
    for (let i = 0; i < 8; i++) dbg.stepInto(); // through rts
    expect(dbg.snapshot().callStack).toEqual([]);
    expect(dbg.snapshot().pc).toBe(0x605);
  });

  it("steps over JSR and lands on the next instruction", () => {
    const { m, dbg } = setup();
    dbg.stepInto(); // ldx
    const r = dbg.stepOver();
    expect(r.reason).toBe("step");
    expect(m.cpu.pc()).toBe(0x605);
    expect(m.cpu.getReg("X")).toBe(1n);
    expect(m.memory.read8(0x200)).toBe(0x41);
    expect(dbg.snapshot().callStack).toEqual([]);
    // the journal is per instruction: 8 instructions in sub + the JSR itself
    expect(dbg.stepBack(9).reason).toBe("step");
    expect(m.cpu.pc()).toBe(0x602);
    expect(m.memory.read8(0x200)).toBe(0);
    expect(dbg.snapshot().callStack).toEqual([]);
  });

  it("steps out of a subroutine", () => {
    const { m, dbg } = setup();
    dbg.stepInto();
    dbg.stepInto();
    dbg.stepInto(); // lda #$41 inside sub
    dbg.stepOut();
    expect(m.cpu.pc()).toBe(0x605);
  });

  it("stops on a pc breakpoint and on halt", () => {
    const { dbg, p } = setup();
    const sub = p.symbols.find((s) => s.name === "sub")?.addr as number;
    dbg.setBreakpoints([{ id: "b1", kind: "pc", addr: sub, enabled: true }]);
    const r = dbg.runSlice({ maxInstr: 1000, deadlineMs: 1000, now: () => 0 });
    expect(r).toMatchObject({ reason: "breakpoint", breakpointId: "b1", pc: sub });
    dbg.setBreakpoints([]);
    const end = dbg.runSlice({ maxInstr: 10000, deadlineMs: 1000, now: () => 0 });
    expect(end?.reason).toBe("halt");
    expect(dbg.snapshot().status).toBe("halted");
  });

  it("stops on a write breakpoint to the screen", () => {
    const { dbg } = setup();
    dbg.setBreakpoints([{ id: "w", kind: "write", addr: 0x400, len: 1, enabled: true }]);
    const r = dbg.runSlice({ maxInstr: 1000, deadlineMs: 1000, now: () => 0 });
    expect(r).toMatchObject({ reason: "breakpoint", breakpointId: "w" });
  });

  it("reports the same flow and length as the disassembler for every instruction", () => {
    const { m } = setup();
    const cpu = m.cpu as unknown as { lastFlow(): string; lastLen(): number };
    for (let i = 0; i < 60; i++) {
      const d = arch6502.disassembler.decode(m.bus, m.cpu.pc());
      if (m.step().kind !== "ok") break;
      const flow = cpu.lastFlow();
      expect(flow, d.text).toBe(d.flow);
      if (flow !== "next") expect(cpu.lastLen(), d.text).toBe(d.len);
    }
  });

  it("keeps the call stack across an 8-bit SP wrap", () => {
    const { m, dbg } = setup();
    dbg.stepInto(); // ldx
    m.cpu.setReg("SP", 0x01n);
    dbg.stepInto(); // jsr: SP $01 -> $FF (wraps)
    expect(m.cpu.getReg("SP")).toBe(0xffn);
    expect(dbg.snapshot().callStack).toHaveLength(1);
    for (let i = 0; i < 8; i++) dbg.stepInto(); // through rts
    expect(m.cpu.getReg("SP")).toBe(0x01n);
    expect(dbg.snapshot().callStack).toEqual([]);
  });
});
