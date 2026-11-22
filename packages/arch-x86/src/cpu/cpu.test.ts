import { describe, expect, it } from "vitest";
import type { X86Cpu } from "./cpu";
import { makeRig } from "./test-util";

function run(bytes: number[], n = 1, setup?: (cpu: X86Cpu) => void) {
  const rig = makeRig();
  rig.load(bytes);
  setup?.(rig.cpu);
  for (let i = 0; i < n; i++) rig.cpu.step();
  return rig;
}

describe("X86Cpu basics", () => {
  it("resets to the 8086 power-on state", () => {
    const { cpu } = makeRig();
    expect(cpu.getReg16("CS")).toBe(0xffff);
    expect(cpu.ip).toBe(0);
    expect(cpu.pc()).toBe(0xffff0);
    expect(cpu.flags).toBe(0xf002);
  });

  it("pc() is the linear CS:IP and wraps at 20 bits", () => {
    const { cpu } = makeRig();
    cpu.setReg16("CS", 0xffff);
    cpu.ip = 0x0020;
    expect(cpu.pc()).toBe(0x00010);
  });

  it("MOV / ADD update registers and flags", () => {
    const { cpu } = run([0xb8, 0xff, 0xff, 0x05, 0x01, 0x00], 2);
    expect(cpu.getReg16("AX")).toBe(0);
    expect(cpu.flags & 0x41).toBe(0x41); // ZF and CF
    expect(cpu.ip).toBe(0x106);
  });

  it("8-bit register aliases", () => {
    const { cpu } = run([0xb4, 0x12, 0xb0, 0x34], 2); // MOV AH,12h ; MOV AL,34h
    expect(cpu.getReg("AX")).toBe(0x1234n);
    expect(cpu.getReg("AH")).toBe(0x12n);
    expect(cpu.getReg("AL")).toBe(0x34n);
    cpu.setReg("DH", 0xabn);
    cpu.setReg("DL", 0xcdn);
    expect(cpu.getReg("DX")).toBe(0xabcdn);
    cpu.setReg("BX", 0x1ffffn);
    expect(cpu.getReg("BX")).toBe(0xffffn);
  });

  it("FLAGS setter keeps fixed bits and masks reserved ones", () => {
    const { cpu } = makeRig();
    cpu.setReg("FLAGS", 0n);
    expect(cpu.getReg("FLAGS")).toBe(0xf002n);
    cpu.flags = 0xffff;
    expect(cpu.flags).toBe(0xffd7);
    expect(cpu.getReg("FLAGS") & 0x0fd5n).toBe(0x0fd5n);
  });

  it("memory operands use default segments and overrides", () => {
    const rig = makeRig();
    rig.load([0x8b, 0x07, 0x26, 0x8b, 0x0f, 0x8b, 0x56, 0x00]); // MOV AX,[BX]; MOV CX,ES:[BX]; MOV DX,[BP+0]
    rig.cpu.setReg16("BX", 0x10);
    rig.cpu.setReg16("BP", 0x20);
    rig.cpu.setReg16("ES", 0x4000);
    rig.mem.writeRange(0x30010, Uint8Array.of(0x11, 0x22)); // DS:0010
    rig.mem.writeRange(0x40010, Uint8Array.of(0x33, 0x44)); // ES:0010
    rig.mem.writeRange(0x20020, Uint8Array.of(0x55, 0x66)); // SS:0020
    rig.cpu.step();
    rig.cpu.step();
    rig.cpu.step();
    expect(rig.cpu.getReg16("AX")).toBe(0x2211);
    expect(rig.cpu.getReg16("CX")).toBe(0x4433);
    expect(rig.cpu.getReg16("DX")).toBe(0x6655);
  });

  it("word accesses at offset FFFF wrap inside the segment", () => {
    const rig = makeRig();
    rig.load([0xa1, 0xff, 0xff]); // MOV AX,[FFFFh]
    rig.mem.write8(0x3ffff, 0xaa);
    rig.mem.write8(0x30000, 0xbb);
    rig.cpu.step();
    expect(rig.cpu.getReg16("AX")).toBe(0xbbaa);
  });

  it("PUSH SP pushes the decremented value (8086)", () => {
    const rig = run([0x54]);
    expect(rig.cpu.getReg16("SP")).toBe(0xffe);
    expect(rig.mem.read8(0x20ffe) | (rig.mem.read8(0x20fff) << 8)).toBe(0xffe);
  });

  it("CALL / RET round trip", () => {
    const rig = makeRig();
    rig.load([0xe8, 0x05, 0x00, 0x90, 0x90, 0x90, 0x90, 0x90, 0xc3]); // CALL +5 ... RET at 108
    rig.cpu.step();
    expect(rig.cpu.ip).toBe(0x108);
    expect(rig.cpu.getReg16("SP")).toBe(0xffe);
    rig.cpu.step();
    expect(rig.cpu.ip).toBe(0x103);
    expect(rig.cpu.getReg16("SP")).toBe(0x1000);
  });

  it("conditional jumps and LOOP", () => {
    const rig = makeRig();
    // MOV CX,3 ; L: INC AX ; LOOP L ; HLT
    rig.load([0xb9, 0x03, 0x00, 0x40, 0xe2, 0xfd, 0xf4]);
    for (let i = 0; i < 7; i++) rig.cpu.step();
    expect(rig.cpu.getReg16("AX")).toBe(3);
    expect(rig.cpu.getReg16("CX")).toBe(0);
    expect(rig.cpu.step()).toEqual({ kind: "halt" });
  });

  it("HLT reports halt without advancing", () => {
    const rig = makeRig();
    rig.load([0xf4, 0x90]);
    expect(rig.cpu.step()).toEqual({ kind: "halt" });
    expect(rig.cpu.ip).toBe(0x100);
    expect(rig.cpu.step()).toEqual({ kind: "halt" });
    expect(rig.cpu.ip).toBe(0x100);
  });

  it("IN/OUT go through the bus", () => {
    const rig = makeRig();
    const seen: number[] = [];
    rig.bus.mapIo(
      {
        id: "d",
        name: "d",
        kind: "t",
        reset() {},
        ioIn: () => 0x5a,
        ioOut: (_p, _b, v) => {
          seen.push(v);
        },
      },
      [0x60, 0x61],
    );
    rig.load([0xe4, 0x60, 0xe6, 0x61, 0xba, 0x60, 0x00, 0xec]);
    for (let i = 0; i < 4; i++) rig.cpu.step();
    expect(seen).toEqual([0x5a]);
    expect(rig.cpu.getReg("AL")).toBe(0x5an);
  });
});

describe("X86Cpu REP string instructions", () => {
  it("executes one iteration per step and keeps IP on the instruction", () => {
    const rig = makeRig();
    rig.load([0xf3, 0xa4, 0x90]); // REP MOVSB ; NOP
    rig.cpu.setReg16("CX", 3);
    rig.cpu.setReg16("SI", 0);
    rig.cpu.setReg16("DI", 0x100);
    rig.mem.writeRange(0x30000, Uint8Array.of(1, 2, 3));
    rig.cpu.step();
    expect(rig.cpu.ip).toBe(0x100);
    expect(rig.cpu.repPending).toBe(true);
    expect(rig.cpu.getReg16("CX")).toBe(2);
    rig.cpu.step();
    rig.cpu.step();
    expect(rig.cpu.ip).toBe(0x102);
    expect(rig.cpu.repPending).toBe(false);
    expect(rig.cpu.getReg16("CX")).toBe(0);
    expect([...rig.mem.readRange(0x30100, 3)]).toEqual([1, 2, 3]);
  });

  it("REP with CX=0 does nothing and moves on", () => {
    const rig = makeRig();
    rig.load([0xf3, 0xa4]);
    rig.cpu.setReg16("CX", 0);
    rig.cpu.step();
    expect(rig.cpu.ip).toBe(0x102);
  });

  it("REPE CMPSB stops on mismatch", () => {
    const rig = makeRig();
    rig.load([0xf3, 0xa6]);
    rig.cpu.setReg16("CX", 5);
    rig.cpu.setReg16("SI", 0);
    rig.cpu.setReg16("DI", 0x100);
    rig.mem.writeRange(0x30000, Uint8Array.of(1, 2, 3, 4, 5));
    rig.mem.writeRange(0x30100, Uint8Array.of(1, 2, 9, 4, 5));
    let n = 0;
    do {
      rig.cpu.step();
      n++;
    } while (rig.cpu.repPending);
    expect(n).toBe(3);
    expect(rig.cpu.getReg16("CX")).toBe(2);
    expect(rig.cpu.ip).toBe(0x102);
  });

  it("segment override applies to the source only", () => {
    const rig = makeRig();
    rig.load([0x2e, 0xa4]); // CS: MOVSB
    rig.cpu.setReg16("SI", 0x0100);
    rig.cpu.setReg16("DI", 0);
    rig.cpu.step();
    // source CS:0100 is the 0x2E opcode itself
    expect(rig.mem.read8(0x30000)).toBe(0x2e);
  });
});

describe("X86Cpu interrupts", () => {
  it("INT n dispatches through the IVT and IRET returns", () => {
    const rig = makeRig();
    rig.load([0xcd, 0x21, 0x90]);
    rig.cpu.flags = 0x0202; // IF set
    rig.bus.write16(0x21 * 4, 0x0200);
    rig.bus.write16(0x21 * 4 + 2, 0x5000);
    expect(rig.cpu.step()).toEqual({ kind: "ok" });
    expect(rig.cpu.getSeg(1)).toBe(0x5000);
    expect(rig.cpu.ip).toBe(0x200);
    expect(rig.cpu.flags & 0x200).toBe(0); // IF cleared
    expect(rig.cpu.getReg16("SP")).toBe(0x1000 - 6);
    rig.cpu.iret();
    expect(rig.cpu.getSeg(1)).toBe(0x1000);
    expect(rig.cpu.ip).toBe(0x102);
    expect(rig.cpu.flags & 0x200).toBe(0x200);
    expect(rig.cpu.getReg16("SP")).toBe(0x1000);
  });

  it("INTO only fires with OF set; INT3 uses vector 3", () => {
    const rig = makeRig();
    rig.load([0xce, 0xcc]);
    rig.bus.write16(3 * 4, 0x0300);
    rig.bus.write16(3 * 4 + 2, 0x6000);
    rig.cpu.step();
    expect(rig.cpu.ip).toBe(0x101);
    rig.cpu.step();
    expect(rig.cpu.getSeg(1)).toBe(0x6000);
    expect(rig.cpu.ip).toBe(0x300);
  });

  it("divide error pushes the address of the next instruction", () => {
    const rig = makeRig();
    rig.load([0xf6, 0xf3]); // DIV BL
    rig.cpu.setReg16("BX", 0);
    rig.bus.write16(0, 0x0400);
    rig.bus.write16(2, 0x0000);
    rig.cpu.step();
    expect(rig.cpu.ip).toBe(0x400);
    expect(rig.cpu.getSeg(1)).toBe(0);
    expect(rig.bus.read16(0x20000 + rig.cpu.getReg16("SP"))).toBe(0x102);
  });

  it("trap flag raises INT 1 after the next instruction", () => {
    const rig = makeRig();
    rig.load([0x90, 0x90]);
    rig.cpu.flags = 0x0102; // TF
    rig.bus.write16(4, 0x0500);
    rig.bus.write16(6, 0x7000);
    rig.cpu.step();
    expect(rig.cpu.getSeg(1)).toBe(0x7000);
    expect(rig.cpu.ip).toBe(0x500);
    expect(rig.bus.read16(0x20000 + rig.cpu.getReg16("SP"))).toBe(0x101);
    expect(rig.cpu.flags & 0x100).toBe(0);
  });

  it("public helpers push16 / pop16 / interrupt", () => {
    const rig = makeRig();
    rig.cpu.setReg16("SS", 0x2000);
    rig.cpu.setReg16("SP", 0x100);
    rig.cpu.push16(0x1234);
    expect(rig.cpu.getReg16("SP")).toBe(0xfe);
    expect(rig.cpu.pop16()).toBe(0x1234);
  });
});

describe("X86Cpu undocumented behaviour", () => {
  it("SALC", () => {
    const rig = run([0xd6], 1, (c) => {
      c.flags = 0x0003;
    });
    expect(rig.cpu.getReg("AL")).toBe(0xffn);
  });

  it("60-6F alias conditional jumps", () => {
    const rig = run([0x64, 0x05], 1, (c) => {
      c.flags = 0x0042; // ZF
    });
    expect(rig.cpu.ip).toBe(0x107);
  });

  it("POP CS", () => {
    const rig = makeRig();
    rig.load([0x0f]);
    rig.cpu.push16(0x4321);
    rig.cpu.step();
    expect(rig.cpu.getSeg(1)).toBe(0x4321);
  });

  it("AAM 0 raises divide error", () => {
    const rig = makeRig();
    rig.load([0xd4, 0x00]);
    rig.bus.write16(0, 0x0400);
    rig.cpu.step();
    expect(rig.cpu.ip).toBe(0x400);
  });
});

describe("X86Cpu save/restore", () => {
  it("round-trips all registers", () => {
    const rig = makeRig();
    rig.load([0x90]);
    for (const [i, id] of [
      "AX",
      "BX",
      "CX",
      "DX",
      "SP",
      "BP",
      "SI",
      "DI",
      "ES",
      "DS",
      "SS",
    ].entries())
      rig.cpu.setReg16(id, 0x1111 * (i + 1));
    rig.cpu.flags = 0x0ad7;
    const blob = rig.cpu.saveRegs();
    const other = makeRig();
    other.cpu.loadRegs(blob);
    expect([...other.cpu.saveRegs()]).toEqual([...blob]);
    expect(other.cpu.flags).toBe(rig.cpu.flags);
    expect(other.cpu.pc()).toBe(rig.cpu.pc());
  });

  it("throws on unknown registers", () => {
    const { cpu } = makeRig();
    expect(() => cpu.getReg("XX")).toThrow();
    expect(() => cpu.setReg16("AL", 1)).toThrow();
  });
});
