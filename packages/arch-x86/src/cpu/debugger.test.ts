import {
  type ArchPlugin,
  BasicBus,
  type CpuCore,
  Debugger,
  FlatMemory,
  type Machine,
} from "@webemu/emu-core";
import { describe, expect, it } from "vitest";
import { x86Disassembler } from "../disasm";
import { X86Cpu } from "./cpu";

const REGS = [
  "AX",
  "CX",
  "DX",
  "BX",
  "SP",
  "BP",
  "SI",
  "DI",
  "ES",
  "CS",
  "SS",
  "DS",
  "IP",
  "FLAGS",
];

/** Minimal PC-like machine (no HLE) around X86Cpu for debugger tests. */
function makeMachine(hideHooks: boolean): { machine: Machine; mem: FlatMemory; cpu: X86Cpu } {
  const mem = new FlatMemory(1 << 20);
  const bus = new BasicBus(mem, { endianness: "little", addressBits: 20 });
  const x86 = new X86Cpu(bus);
  const cpu: CpuCore = hideHooks
    ? {
        reset: () => x86.reset(),
        step: () => x86.step(),
        getReg: (id) => x86.getReg(id),
        setReg: (id, v) => x86.setReg(id, v),
        saveRegs: () => x86.saveRegs(),
        loadRegs: (b) => x86.loadRegs(b),
        pc: () => x86.pc(),
      }
    : x86;
  const arch = {
    stack: { sp: "SP", slotBytes: 2, growsDown: true },
    registers: REGS.map((id) => ({ id })),
    disassembler: x86Disassembler,
  } as unknown as ArchPlugin;
  const machine: Machine = {
    arch,
    bus,
    cpu,
    memory: mem,
    devices: [],
    load() {},
    reset() {},
    step: () => x86.step(),
    input() {},
    getViews: () => ({}),
  };
  return { machine, mem, cpu: x86 };
}

function setup(bytes: number[], hide = false, capacity = 100) {
  const r = makeMachine(hide);
  r.mem.writeRange(0x10100, Uint8Array.from(bytes));
  r.cpu.setReg16("CS", 0x1000);
  r.cpu.ip = 0x100;
  r.cpu.setReg16("SS", 0x2000);
  r.cpu.setReg16("SP", 0x1000);
  r.cpu.setReg16("DS", 0x3000);
  r.cpu.setReg16("ES", 0x4000);
  const dbg = new Debugger(r.machine, { journalCapacity: capacity });
  return { ...r, dbg };
}

const state = (r: { cpu: X86Cpu; mem: FlatMemory }) => ({
  regs: [...r.cpu.saveRegs()],
  data: [...r.mem.data.subarray(0x30000, 0x30000 + 0x400)],
  dst: [...r.mem.data.subarray(0x40000, 0x40000 + 0x400)],
  stack: [...r.mem.data.subarray(0x20000 + 0xff00, 0x20000 + 0x10000)],
});

describe("Debugger on X86Cpu", () => {
  it("exposes the optional fast-path hooks", () => {
    const { cpu } = setup([0x90]);
    const buf = new Uint8Array(40);
    cpu.setReg16("AX", 0x1234);
    cpu.setReg16("SI", 0xbeef);
    cpu.saveRegsInto(buf, 8);
    expect([...buf.subarray(8, 36)]).toEqual([...cpu.saveRegs()]);
    cpu.saveRegsInto(buf, 5); // unaligned destination falls back to the generic copy
    expect([...buf.subarray(5, 33)]).toEqual([...cpu.saveRegs()]);
  });

  it("steps back exactly through REP MOVSB (many writes per journal window)", () => {
    // MOV CX,300 ; CLD ; REP MOVSB ; HLT   (DS:SI=3000:0 -> ES:DI=4000:0)
    const r = setup([0xb9, 0x2c, 0x01, 0xfc, 0xf3, 0xa4, 0xf4], false, 1000);
    for (let i = 0; i < 300; i++) r.mem.data[0x30000 + i] = (i * 7 + 1) & 255;
    const states = [state(r)];
    let n = 0;
    while (r.dbg.getStatus() !== "halted" && n < 1000) {
      r.dbg.stepInto();
      states.push(state(r));
      n++;
    }
    expect(r.dbg.getStatus()).toBe("halted");
    // a halt that changes nothing is not journaled: drop the duplicate trailing state
    if (states.length > 1 && JSON.stringify(states.at(-1)) === JSON.stringify(states.at(-2))) {
      states.pop();
    }
    expect([...r.mem.data.subarray(0x40000, 0x4012c)]).toEqual([
      ...r.mem.data.subarray(0x30000, 0x3012c),
    ]);
    // the journal wrote at least 300 destination bytes across the REP iterations
    for (let i = states.length - 2; i >= 0; i--) {
      r.dbg.stepBack();
      expect(state(r)).toEqual(states[i]);
    }
    expect(r.dbg.stepBack().reason).toBe("end-of-history");
  });

  it("handles a single step with several writes (PUSHF/CALL) and a tiny ring", () => {
    // loop: CALL f ; INC BX ; JMP loop ; f: PUSH AX ; PUSH BX ; INC AX ; POP BX ; POP AX ; RET
    const prog = [0xe8, 0x05, 0x00, 0x43, 0xeb, 0xfa, 0x50, 0x53, 0x40, 0x5b, 0x58, 0xc3];
    const r = setup(prog, false, 7);
    const states = [state(r)];
    for (let i = 0; i < 200; i++) {
      r.dbg.stepInto();
      states.push(state(r));
    }
    for (let i = 1; i <= 7; i++) {
      r.dbg.stepBack();
      expect(state(r)).toEqual(states[200 - i]);
    }
    expect(r.dbg.stepBack().reason).toBe("step-back-limit");
  });

  it("call stack is identical with and without the cpu flow hooks", () => {
    // CALL a ; INT 21h-less: nested calls, a REP string op and RET/IRET variety
    // main: CALL a ; CALL a ; JMP main ; a: CALL b ; RET ; b: REP STOSB-less NOP ; RET
    const prog = [
      0xe8,
      0x05,
      0x00, // 100: CALL a (0x108)
      0xe8,
      0x02,
      0x00, // 103: CALL a
      0xeb,
      0xf8, // 106: JMP 0x100
      0x90, // 108: a: NOP (unused pad)
      0xe8,
      0x01,
      0x00, // 109: CALL b (0x10d)
      0xc3, // 10c: RET
      0xf3,
      0xaa, // 10d: b: REP STOSB (CX=0 -> no-op iteration)
      0xc3, // 10f: RET
    ];
    // fix up: first CALL a must target 0x109 (offset 6), second 0x109 (offset 3)
    prog[1] = 0x06;
    prog[4] = 0x03;
    prog[9] = 0xe8;
    prog[10] = 0x01; // CALL b at 0x109: next=0x10c, +1 = 0x10d
    const fast = setup(prog, false, 50);
    const slow = setup(prog, true, 50);
    expect(slow.machine.cpu.lastFlow).toBeUndefined();
    expect(typeof fast.machine.cpu.lastFlow).toBe("function");
    let deepest = 0;
    for (let i = 0; i < 300; i++) {
      expect(fast.dbg.stepInto()).toEqual(slow.dbg.stepInto());
      const a = fast.dbg.snapshot();
      const b = slow.dbg.snapshot();
      expect(a.callStack).toEqual(b.callStack);
      expect(a.regs).toEqual(b.regs);
      deepest = Math.max(deepest, a.callStack.length);
    }
    expect(deepest).toBeGreaterThanOrEqual(2);
    for (let i = 0; i < 50; i++) {
      fast.dbg.stepBack();
      slow.dbg.stepBack();
      expect(fast.dbg.snapshot().callStack).toEqual(slow.dbg.snapshot().callStack);
      expect(state(fast)).toEqual(state(slow));
    }
  });
});
