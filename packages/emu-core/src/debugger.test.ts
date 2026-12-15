import { beforeEach, describe, expect, it } from "vitest";
import { Debugger } from "./debugger";
import { assembleToy8, createToy8Machine, TOY8_INT_COUNTER_ADDR } from "./testing/toy8";
import type { AssembledProgram, Machine } from "./types";

const SRC = `start:
  lda 0x41
  call sub
  sta 0x2000
  out 0x10
  int 0x10
  add 0
  hlt
sub:
  add 1
  call inner
  ret
inner:
  out 0x10
  ret
`;

let prog: AssembledProgram;
let m: Machine;
let dbg: Debugger;

const addr = (name: string) => prog.symbols.find((s) => s.name === name)?.addr ?? -1;
const lineAddr = (line: number) => prog.sourceMap.find((e) => e.line === line)?.addr ?? -1;
const clock = () => {
  let t = 0;
  return () => t++;
};

function snapshotState() {
  return {
    mem: [...m.memory.readRange(0, 0x10000)],
    regs: [...m.cpu.saveRegs()],
    out: JSON.stringify(m.getViews()),
  };
}

beforeEach(() => {
  prog = assembleToy8({ files: { "p.t8": SRC }, entry: "p.t8" });
  expect(prog.diagnostics).toEqual([]);
  m = createToy8Machine();
  dbg = new Debugger(m);
  dbg.load(prog);
});

describe("stepInto", () => {
  it("steps one instruction at a time", () => {
    expect(dbg.getStatus()).toBe("paused");
    expect(dbg.stepInto()).toEqual({ reason: "step", pc: lineAddr(3) });
    expect(m.cpu.getReg("A")).toBe(0x41n);
    expect(dbg.stepInto().pc).toBe(addr("sub"));
    expect(dbg.snapshot().steps).toBe(2);
  });
  it("reports halt and stays halted", () => {
    dbg.setBreakpoints([]);
    const r = dbg.runSlice({ maxInstr: 1000, deadlineMs: 1000, now: clock() });
    expect(r?.reason).toBe("halt");
    expect(dbg.getStatus()).toBe("halted");
    expect(dbg.stepInto().reason).toBe("halt");
    expect(dbg.stepOver().reason).toBe("halt");
  });
  it("reports faults", () => {
    m.memory.write8(0, 0xee);
    const r = dbg.stepInto();
    expect(r.reason).toBe("fault");
    expect(r.message).toContain("illegal");
    expect(dbg.getStatus()).toBe("faulted");
  });
});

describe("call stack", () => {
  it("pushes on call, pops on ret, ignores HLE-handled int", () => {
    dbg.stepInto(); // lda
    dbg.stepInto(); // call sub
    let s = dbg.snapshot();
    expect(s.callStack).toHaveLength(1);
    expect(s.callStack[0]).toMatchObject({
      callerPc: lineAddr(3),
      returnAddr: lineAddr(4),
      target: addr("sub"),
      sp: 0xfffc,
    });
    dbg.stepInto(); // add
    dbg.stepInto(); // call inner
    expect(dbg.snapshot().callStack).toHaveLength(2);
    dbg.stepInto(); // out
    dbg.stepInto(); // ret
    expect(dbg.snapshot().callStack).toHaveLength(1);
    dbg.stepInto(); // ret
    expect(dbg.snapshot().callStack).toHaveLength(0);
    dbg.stepInto(); // sta
    dbg.stepInto(); // out
    dbg.stepInto(); // int (HLE)
    s = dbg.snapshot();
    expect(s.callStack).toHaveLength(0);
    expect(m.bus.read8(TOY8_INT_COUNTER_ADDR)).toBe(1);
  });
});

describe("call stack with a wrapping stack pointer", () => {
  it("pushes a frame when a call wraps SP below zero and pops it on ret", () => {
    m.cpu.setReg("SP", 0x0002n);
    dbg.stepInto(); // lda
    dbg.stepInto(); // call sub: SP 2 -> 0 (no wrap yet)
    expect(dbg.snapshot().callStack).toHaveLength(1);
    dbg.stepInto(); // add
    dbg.stepInto(); // call inner: SP 0 -> 0xFFFE (wraps, spAfter > spBefore)
    expect(m.cpu.getReg("SP")).toBe(0xfffen);
    expect(dbg.snapshot().callStack).toHaveLength(2);
    dbg.stepInto(); // out
    dbg.stepInto(); // ret: SP back to 0
    expect(dbg.snapshot().callStack).toHaveLength(1);
    dbg.stepInto(); // ret
    expect(dbg.snapshot().callStack).toHaveLength(0);
  });
  it("pops a wrapped frame (spAfter < frame.sp) and survives step back", () => {
    m.cpu.setReg("SP", 0x0000n);
    dbg.stepInto();
    dbg.stepInto(); // call sub wraps: SP 0 -> 0xFFFE
    const frame = dbg.snapshot().callStack[0];
    expect(frame?.sp).toBe(0xfffe);
    dbg.stepInto(); // add
    dbg.stepInto(); // call inner
    dbg.stepInto(); // out
    dbg.stepInto(); // ret
    dbg.stepInto(); // ret: SP wraps back to 0
    expect(m.cpu.getReg("SP")).toBe(0n);
    expect(dbg.snapshot().callStack).toHaveLength(0);
    dbg.stepBack();
    expect(dbg.snapshot().callStack).toHaveLength(1);
  });
});

describe("stepOver / stepOut", () => {
  it("steps over a call", () => {
    dbg.stepInto(); // lda
    const r = dbg.stepOver();
    expect(r).toEqual({ reason: "step", pc: lineAddr(4) });
    expect(dbg.snapshot().callStack).toHaveLength(0);
    expect(m.cpu.getReg("A")).toBe(0x42n);
  });
  it("steps over an int", () => {
    dbg.stepInto(); // lda
    dbg.stepOver(); // call
    dbg.stepInto(); // sta
    dbg.stepInto(); // out
    expect(dbg.stepOver()).toEqual({ reason: "step", pc: lineAddr(7) });
    expect(m.bus.read8(TOY8_INT_COUNTER_ADDR)).toBe(1);
  });
  it("behaves like step into on plain instructions", () => {
    expect(dbg.stepOver()).toEqual({ reason: "step", pc: lineAddr(3) });
  });
  it("stops at a breakpoint inside the stepped-over call", () => {
    dbg.stepInto();
    dbg.setBreakpoints([{ id: "b1", kind: "pc", addr: addr("inner"), enabled: true }]);
    expect(dbg.stepOver()).toEqual({ reason: "breakpoint", pc: addr("inner"), breakpointId: "b1" });
    expect(dbg.snapshot().callStack).toHaveLength(2);
  });
  it("step out returns to the caller", () => {
    dbg.stepInto();
    dbg.stepInto(); // in sub
    dbg.stepInto(); // add
    dbg.stepInto(); // call inner
    expect(dbg.stepOut().pc).toBe(lineAddr(12));
    expect(dbg.snapshot().callStack).toHaveLength(1);
    const r = dbg.stepOut();
    expect(r.pc).toBe(lineAddr(4));
    expect(dbg.snapshot().callStack).toHaveLength(0);
  });
  it("step out outside a call is a step", () => {
    expect(dbg.stepOut().reason).toBe("step");
    expect(dbg.snapshot().steps).toBe(1);
  });
  it("honours the instruction budget", () => {
    dbg.reset();
    m.memory.writeRange(0, Uint8Array.of(0x05, 5, 0, 0x07, 0, 0x03, 5, 0)); // call 5; hlt; jmp 5
    expect(dbg.stepOver(50).reason).toBe("pause");
  });
});

describe("run slices and breakpoints", () => {
  it("runs to a pc breakpoint, then continues from it", () => {
    dbg.setBreakpoints([
      { id: "b", kind: "pc", addr: addr("inner"), enabled: true },
      { id: "off", kind: "pc", addr: lineAddr(4), enabled: false },
    ]);
    const r = dbg.runSlice({ maxInstr: 1000, deadlineMs: 1e9, now: clock() });
    expect(r).toEqual({ reason: "breakpoint", pc: addr("inner"), breakpointId: "b" });
    expect(dbg.getStatus()).toBe("paused");
    // resume: must not stop on the same breakpoint immediately
    const r2 = dbg.runSlice({ maxInstr: 1000, deadlineMs: 1e9, now: clock() });
    expect(r2?.reason).toBe("halt");
    expect(m.getViews()).toEqual({ out: { text: "BBB" } }); // inner out, main out, int 0x10
  });
  it("returns null when the budget is exhausted and keeps running", () => {
    const r = dbg.runSlice({ maxInstr: 2, deadlineMs: 1e9, now: clock() });
    expect(r).toBeNull();
    expect(dbg.getStatus()).toBe("running");
    expect(dbg.snapshot().steps).toBe(2);
    expect(dbg.runSlice({ maxInstr: 1000, deadlineMs: 1e9, now: clock() })?.reason).toBe("halt");
  });
  it("respects the time budget", () => {
    dbg.reset();
    m.memory.writeRange(0, Uint8Array.of(0x03, 0, 0));
    let t = 0;
    const r = dbg.runSlice({ maxInstr: 1_000_000, deadlineMs: 5, now: () => t++ });
    expect(r).toBeNull();
    expect(dbg.snapshot().steps).toBeLessThan(1_000_000);
  });
  it("stops on a write breakpoint after the writing instruction", () => {
    dbg.setBreakpoints([{ id: "w", kind: "write", addr: 0x2000, len: 1, enabled: true }]);
    const r = dbg.runSlice({ maxInstr: 1000, deadlineMs: 1e9, now: clock() });
    expect(r).toEqual({ reason: "breakpoint", pc: lineAddr(5), breakpointId: "w" });
    expect(m.bus.read8(0x2000)).toBe(0x42);
  });
  it("write breakpoint catches HLE-side writes", () => {
    dbg.setBreakpoints([
      { id: "w", kind: "write", addr: TOY8_INT_COUNTER_ADDR, len: 1, enabled: true },
    ]);
    const r = dbg.runSlice({ maxInstr: 1000, deadlineMs: 1e9, now: clock() });
    expect(r?.breakpointId).toBe("w");
    expect(r?.pc).toBe(lineAddr(7));
  });
  it("pause() stops a running run", () => {
    dbg.runSlice({ maxInstr: 1, deadlineMs: 1e9, now: clock() });
    expect(dbg.pause().reason).toBe("pause");
    expect(dbg.getStatus()).toBe("paused");
  });
});

describe("wait-input", () => {
  it("blocks without advancing or creating a journal entry", () => {
    dbg.reset();
    m.memory.writeRange(0, Uint8Array.of(0x0b, 0x07));
    const before = dbg.journal.size;
    expect(dbg.stepInto()).toEqual({ reason: "wait-input", pc: 0 });
    expect(dbg.getStatus()).toBe("waiting-input");
    expect(dbg.journal.size).toBe(before);
    expect(dbg.snapshot().steps).toBe(0);
    m.input({
      key: "q",
      code: "KeyQ",
      ascii: 0x71,
      scan: 0,
      shift: false,
      ctrl: false,
      alt: false,
    });
    expect(dbg.stepInto().reason).toBe("step");
    expect(m.cpu.getReg("A")).toBe(0x71n);
    // step back restores the key queue (journaled via extra state) and the register
    dbg.stepBack();
    expect(m.cpu.getReg("A")).toBe(0n);
    expect(dbg.stepInto().reason).toBe("step");
    expect(m.cpu.getReg("A")).toBe(0x71n);
  });
});

const keyQ = {
  key: "q",
  code: "KeyQ",
  ascii: 0x71,
  scan: 0,
  shift: false,
  ctrl: false,
  alt: false,
};

/** A debugger on a fresh toy8 machine running `src`. */
function toyDebugger(src: string) {
  const p = assembleToy8({ files: { "w.t8": src }, entry: "w.t8" });
  expect(p.diagnostics).toEqual([]);
  const mm = createToy8Machine();
  const d = new Debugger(mm);
  d.load(p);
  return { p, mm, d };
}

describe("continueStep", () => {
  it("returns null when no step is waiting", () => {
    expect(dbg.continueStep()).toBeNull();
    dbg.stepInto();
    expect(dbg.continueStep()).toBeNull();
  });

  it("completes a step into that waited for input", () => {
    const { mm, d } = toyDebugger("start: getkey\n hlt\n");
    expect(d.stepInto().reason).toBe("wait-input");
    mm.input(keyQ);
    expect(d.continueStep()).toEqual({ reason: "step", pc: 1 });
    expect(mm.cpu.getReg("A")).toBe(0x71n);
    expect(d.getStatus()).toBe("paused");
    expect(d.continueStep()).toBeNull();
  });

  it("waits again when the key is not there yet", () => {
    const { d } = toyDebugger("start: getkey\n hlt\n");
    d.stepInto();
    expect(d.continueStep()?.reason).toBe("wait-input");
    expect(d.getStatus()).toBe("waiting-input");
  });

  it("step over a call whose callee waits stops after the call", () => {
    const { p, mm, d } = toyDebugger("start: call sub\n hlt\nsub: getkey\n ret\n");
    const hltAddr = p.sourceMap.find((e) => e.line === 2)?.addr ?? -1;
    expect(d.stepOver().reason).toBe("wait-input");
    mm.input(keyQ);
    expect(d.continueStep()).toEqual({ reason: "step", pc: hltAddr });
    expect(d.snapshot().callStack).toEqual([]);
  });

  it("step out keeps its goal across the wait", () => {
    const { p, mm, d } = toyDebugger("start: call sub\n hlt\nsub: getkey\n ret\n");
    const hltAddr = p.sourceMap.find((e) => e.line === 2)?.addr ?? -1;
    d.stepInto();
    expect(d.stepOut().reason).toBe("wait-input");
    mm.input(keyQ);
    expect(d.continueStep()).toEqual({ reason: "step", pc: hltAddr });
  });

  it("is cleared by stepBack, pause, reset and a new step", () => {
    const { p, mm, d } = toyDebugger("start: lda 1\n getkey\n hlt\n");
    const wait = () => {
      d.load(p);
      d.stepInto();
      expect(d.stepInto().reason).toBe("wait-input");
    };
    wait();
    d.stepBack();
    expect(d.continueStep()).toBeNull();
    wait();
    d.pause();
    expect(d.continueStep()).toBeNull();
    wait();
    d.load(p);
    expect(d.continueStep()).toBeNull();
    wait();
    mm.input(keyQ);
    d.stepInto(); // a new step replaces the waiting one
    expect(d.continueStep()).toBeNull();
  });

  it("pause() from waiting-input gives paused and stepping works afterwards", () => {
    const { mm, d } = toyDebugger("start: getkey\n hlt\n");
    d.stepInto();
    expect(d.getStatus()).toBe("waiting-input");
    expect(d.pause().reason).toBe("pause");
    expect(d.getStatus()).toBe("paused");
    mm.input(keyQ);
    expect(d.stepInto().reason).toBe("step");
    expect(mm.cpu.getReg("A")).toBe(0x71n);
  });
});

describe("incomplete steps", () => {
  /** Make the instruction at `pc` need `parts` machine steps before the PC moves on. */
  function partial(parts: number) {
    const { p, mm, d } = toyDebugger("start: lda 1\n add 1\n hlt\n");
    const second = p.sourceMap.find((e) => e.line === 2)?.addr ?? -1;
    const real = mm.step.bind(mm);
    let left = parts;
    mm.step = () => {
      if (mm.cpu.pc() === second && left > 0) {
        left--;
        return { kind: "ok", incomplete: true };
      }
      return real();
    };
    return { second, d, mm };
  }

  it("stepInto repeats an incomplete instruction until it completes", () => {
    const { second, d, mm } = partial(3);
    d.stepInto();
    expect(d.stepInto()).toEqual({ reason: "step", pc: second + 2 });
    expect(mm.cpu.getReg("A")).toBe(2n);
  });

  it("runSlice ignores a pc breakpoint while the instruction is incomplete", () => {
    const { second, d } = partial(3);
    d.setBreakpoints([{ id: "b", kind: "pc", addr: second, enabled: true }]);
    d.stepInto();
    // one instruction per slice, like a run with a delay: the status stays "running"
    const now = clock();
    const reasons: string[] = [];
    for (let i = 0; i < 10; i++) {
      const r = d.runSlice({ maxInstr: 1, deadlineMs: 1e9, now });
      if (r) {
        reasons.push(r.reason);
        break;
      }
    }
    expect(reasons).toEqual(["halt"]);
  });

  it("runUntil ignores a pc breakpoint while the instruction is incomplete", () => {
    const { p, mm, d } = toyDebugger("start: call sub\n hlt\nsub: add 1\n ret\n");
    const sub = p.symbols.find((s) => s.name === "sub")?.addr ?? -1;
    const real = mm.step.bind(mm);
    let left = 2;
    mm.step = () => {
      if (mm.cpu.pc() === sub && left > 0) {
        left--;
        return { kind: "ok", incomplete: true };
      }
      return real();
    };
    d.stepInto(); // into the call
    d.setBreakpoints([{ id: "b", kind: "pc", addr: sub, enabled: true }]);
    expect(d.stepOut().reason).toBe("step");
    expect(left).toBe(0);
  });

  it("stepBack clears the incomplete state", () => {
    const { second, d } = partial(1);
    d.runSlice({ maxInstr: 2, deadlineMs: 1e9, now: clock() }); // leaves incomplete set
    d.stepBack(2);
    d.setBreakpoints([{ id: "b", kind: "pc", addr: second, enabled: true }]);
    // run from the start: the breakpoint at `second` must hit
    expect(d.runSlice({ maxInstr: 10, deadlineMs: 1e9, now: clock() })?.reason).toBe("breakpoint");
  });
});

describe("stepBack", () => {
  it("restores registers and memory exactly through the whole program", () => {
    const states = [snapshotState()];
    for (;;) {
      const r = dbg.stepInto();
      if (r.reason !== "step") break;
      states.push(snapshotState());
    }
    expect(dbg.getStatus()).toBe("halted");
    // the halting step changed nothing: stepping back goes to previous instruction
    for (let i = states.length - 1; i >= 0; i--) {
      expect(snapshotState()).toEqual(states[i]);
      if (i > 0) expect(dbg.stepBack().reason).toBe("step");
    }
    expect(dbg.snapshot().steps).toBe(0);
    expect(dbg.snapshot().canStepBack).toBe(false);
    expect(dbg.stepBack().reason).toBe("end-of-history");
  });
  it("restores the call stack", () => {
    dbg.stepInto();
    dbg.stepInto(); // call
    expect(dbg.snapshot().callStack).toHaveLength(1);
    dbg.stepBack();
    expect(dbg.snapshot().callStack).toHaveLength(0);
    dbg.stepInto(); // call
    dbg.stepInto(); // add
    dbg.stepInto(); // call inner
    dbg.stepInto(); // out
    dbg.stepInto(); // ret inner
    dbg.stepInto(); // ret sub
    expect(dbg.snapshot().callStack).toHaveLength(0);
    dbg.stepBack();
    expect(dbg.snapshot().callStack).toHaveLength(1);
    dbg.stepBack(2);
    expect(dbg.snapshot().callStack).toHaveLength(2);
  });
  it("undoes HLE-side writes and output", () => {
    dbg.setBreakpoints([{ id: "i", kind: "pc", addr: lineAddr(6), enabled: true }]);
    dbg.runSlice({ maxInstr: 1000, deadlineMs: 1e9, now: clock() });
    const before = snapshotState();
    dbg.stepInto(); // int
    expect(m.bus.read8(TOY8_INT_COUNTER_ADDR)).toBe(1);
    dbg.stepBack();
    expect(snapshotState()).toEqual(before);
  });
  it("reports step-back-limit when the ring dropped history", () => {
    const small = new Debugger(m, { journalCapacity: 2 });
    small.load(prog);
    for (let i = 0; i < 5; i++) small.stepInto();
    expect(small.stepBack(2).reason).toBe("step");
    expect(small.stepBack().reason).toBe("step-back-limit");
    expect(small.snapshot().steps).toBe(3);
  });
  it("clears halted status", () => {
    dbg.runSlice({ maxInstr: 1000, deadlineMs: 1e9, now: clock() });
    expect(dbg.getStatus()).toBe("halted");
    dbg.stepBack();
    expect(dbg.getStatus()).toBe("paused");
    // the halt step itself was a no-op and is not journaled: back at the previous instruction
    expect(m.cpu.pc()).toBe(lineAddr(7));
    expect(dbg.stepInto().reason).toBe("step");
    expect(dbg.stepInto().reason).toBe("halt");
  });
});

describe("snapshot", () => {
  it("reports changed registers since the previous snapshot", () => {
    const s0 = dbg.snapshot();
    expect(s0.changedRegs).toEqual([]);
    expect(s0.status).toBe("paused");
    expect(s0.canStepBack).toBe(false);
    dbg.stepInto(); // lda 0x41
    const s1 = dbg.snapshot();
    expect(s1.changedRegs.sort()).toEqual(["A", "PC"]);
    expect(s1.regs.A).toBe(0x41n);
    expect(s1.pc).toBe(lineAddr(3));
    expect(s1.canStepBack).toBe(true);
    expect(dbg.snapshot().changedRegs).toEqual([]);
    dbg.stepInto(); // call
    expect(dbg.snapshot().changedRegs.sort()).toEqual(["PC", "SP"]);
  });
  it("resets state on reset()", () => {
    dbg.stepInto();
    dbg.reset();
    const s = dbg.snapshot();
    expect(s.steps).toBe(0);
    expect(s.canStepBack).toBe(false);
    expect(s.regs.SP).toBe(0xfffen);
  });
});

// ───────────────────── ring overflow, fast path vs disassembler ─────────────────────

const LOOP_SRC = `start:
  lda 0
loop:
  add 1
  sta 0x2000
  call f
  int 0x10
  jmp loop
f:
  add 1
  sta 0x2001
  call g
  ret
g:
  out 0x10
  ret
`;

/** A cpu that exposes only the mandatory CpuCore members (hides every optional hook). */
function hideHooks(m: Machine): Machine {
  const inner = m.cpu;
  (m as { cpu: unknown }).cpu = {
    reset: () => inner.reset(),
    step: () => inner.step(),
    getReg: (id: string) => inner.getReg(id),
    setReg: (id: string, v: bigint) => inner.setReg(id, v),
    saveRegs: () => inner.saveRegs(),
    loadRegs: (b: Uint8Array) => inner.loadRegs(b),
    pc: () => inner.pc(),
  };
  return m;
}

function loopMachine(hide: boolean) {
  const p = assembleToy8({ files: { "l.t8": LOOP_SRC }, entry: "l.t8" });
  expect(p.diagnostics).toEqual([]);
  const machine = createToy8Machine();
  if (hide) hideHooks(machine);
  const d = new Debugger(machine, { journalCapacity: 40 });
  d.load(p);
  return { machine, d };
}

const view = (machine: Machine) => ({
  regs: [...machine.cpu.saveRegs()],
  mem: [...machine.memory.readRange(0x2000, 2), ...machine.memory.readRange(0xff00, 1)],
  low: [...machine.memory.readRange(0xfff0, 16)],
  out: JSON.stringify(machine.getViews()),
});

describe("journal ring overflow", () => {
  it("steps back exactly through the retained window after a long run", () => {
    const { machine, d } = loopMachine(false);
    const states = [{ ...view(machine), cs: d.snapshot().callStack }];
    const total = 500;
    for (let i = 0; i < total; i++) {
      d.stepInto();
      states.push({ ...view(machine), cs: d.snapshot().callStack });
    }
    expect(d.journal.size).toBe(40);
    expect(d.journal.dropped).toBe(total - 40);
    for (let i = 1; i <= 40; i++) {
      const r = d.stepBack();
      expect(r.reason).toBe("step");
      const want = states[total - i];
      expect(view(machine)).toEqual({
        regs: want?.regs,
        mem: want?.mem,
        low: want?.low,
        out: want?.out,
      });
      expect(d.snapshot().callStack).toEqual(want?.cs);
      expect(d.snapshot().steps).toBe(total - i);
    }
    expect(d.stepBack().reason).toBe("step-back-limit");
  });
  it("runSlice overflow then step back matches stepwise states", () => {
    const { machine, d } = loopMachine(false);
    const ref = loopMachine(false);
    const clk = clock();
    d.runSlice({ maxInstr: 777, deadlineMs: 1e9, now: clk });
    for (let i = 0; i < 777; i++) ref.d.stepInto();
    expect(view(machine)).toEqual(view(ref.machine));
    for (let i = 0; i < 40; i++) {
      d.stepBack();
      ref.d.stepBack();
      expect(view(machine)).toEqual(view(ref.machine));
      expect(d.snapshot().callStack).toEqual(ref.d.snapshot().callStack);
    }
  });
});

describe("cpu flow fast path", () => {
  it("exposes the optional hooks on toy8 and gives the same call stack as the disassembler", () => {
    const fast = loopMachine(false);
    const slow = loopMachine(true);
    expect(typeof fast.machine.cpu.lastFlow).toBe("function");
    expect(slow.machine.cpu.lastFlow).toBeUndefined();
    let maxDepth = 0;
    for (let i = 0; i < 400; i++) {
      const a = fast.d.stepInto();
      const b = slow.d.stepInto();
      expect(a).toEqual(b);
      const sa = fast.d.snapshot();
      const sb = slow.d.snapshot();
      expect(sa.callStack).toEqual(sb.callStack);
      expect(sa.regs).toEqual(sb.regs);
      expect(sa.steps).toBe(sb.steps);
      maxDepth = Math.max(maxDepth, sa.callStack.length);
    }
    expect(maxDepth).toBe(2);
    // step back identically as well
    for (let i = 0; i < 40; i++) {
      fast.d.stepBack();
      slow.d.stepBack();
      expect(fast.d.snapshot().callStack).toEqual(slow.d.snapshot().callStack);
      expect(view(fast.machine)).toEqual(view(slow.machine));
    }
  });
  it("saveRegsInto matches saveRegs", () => {
    const m = createToy8Machine();
    m.cpu.setReg("A", 5n);
    m.cpu.setReg("SP", 0x1234n);
    const buf = new Uint8Array(20);
    m.cpu.saveRegsInto?.(buf, 9);
    expect([...buf.subarray(9, 9 + m.cpu.saveRegs().length)]).toEqual([...m.cpu.saveRegs()]);
  });
  it("lastFlow is consume-once so HLE steps that skip cpu.step see no stale flow", () => {
    const m = createToy8Machine();
    m.load(
      assembleToy8({ files: { "c.t8": "start:\n  call f\n  hlt\nf:\n  ret\n" }, entry: "c.t8" }),
    );
    m.cpu.step();
    expect(m.cpu.lastFlow?.()).toBe("call");
    expect(m.cpu.lastLen?.()).toBe(3);
    expect(m.cpu.lastFlow?.()).toBe("next");
  });
});
