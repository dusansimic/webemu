import { Debugger, type KeyInput, type Machine } from "@webemu/emu-core";
import { describe, expect, it } from "vitest";
import { arch6502 } from "../arch";
import { assemble6502, templates6502 } from "../asm";
import { DIALECT_6502_ID } from "../ids";
import { asm, hex } from "../test-utils";
import {
  type Bare64kMachine,
  bare64kMachineProfile,
  KBD_DATA,
  KBD_STATUS,
  SCREEN_BASE,
  type TextScreenView,
} from "./machine";

const key = (ascii: number): KeyInput => ({
  key: String.fromCharCode(ascii),
  code: "",
  ascii,
  scan: 0,
  shift: false,
  ctrl: false,
  alt: false,
});

function machineWith(src: string): { m: Bare64kMachine; dbg: Debugger } {
  const m = bare64kMachineProfile.create(arch6502) as Bare64kMachine;
  const dbg = new Debugger(m);
  const p = asm(src);
  expect(p.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  dbg.load(p);
  return { m, dbg };
}

function runToEnd(dbg: Debugger, max = 100000): string {
  for (let i = 0; i < max; i++) {
    const s = dbg.stepInto();
    if (s.reason !== "step") return s.reason;
  }
  return "budget";
}

const screenText = (m: Machine, row: number, len = 40): string => {
  const v = m.getViews().screen as TextScreenView;
  let s = "";
  for (let c = 0; c < len; c++) s += String.fromCharCode(v.cells[(row * v.cols + c) * 2] as number);
  return s;
};

describe("bare-64k machine", () => {
  it("is registered for the 6502 arch", () => {
    expect(bare64kMachineProfile.archIds).toEqual([arch6502.id]);
    expect(arch6502.machines).toEqual([bare64kMachineProfile.id]);
  });

  it("loads chunks, sets the reset vector from the entry and starts there", () => {
    const { m } = machineWith(".org $0700\nstart: nop\nbrk");
    expect(m.cpu.pc()).toBe(0x700);
    expect(m.memory.data[0xfffc]).toBe(0x00);
    expect(m.memory.data[0xfffd]).toBe(0x07);
    expect(hex(m.memory.readRange(0x700, 3))).toBe("EA 00 00");
    m.cpu.reset();
    expect(m.cpu.pc()).toBe(0x700);
  });

  it("keeps a program-supplied reset vector", () => {
    const { m } = machineWith(".org $0700\nstart: nop\n.org $FFFC\n.word $0800");
    expect(m.memory.data[0xfffc]).toBe(0x00);
    expect(m.memory.data[0xfffd]).toBe(0x08);
  });

  it("halts at BRK without a vector", () => {
    const { m, dbg } = machineWith("start: lda #1\nbrk");
    expect(runToEnd(dbg)).toBe("halt");
    expect(m.cpu.pc()).toBe(0x602);
    expect(dbg.getStatus()).toBe("halted");
    expect((m.getViews().console as { lines: string[] }).lines[0]).toMatch(/BRK at \$0602/);
  });

  it("enters the handler when a BRK vector is installed", () => {
    const src = `
        .org $0600
start:  lda #1
        brk
        lda #3
        brk
handler: ldx #9
        rti
        .org $FFFE
        .word handler
`;
    const { m, dbg } = machineWith(src);
    // lda; brk -> handler; ldx; rti -> returns to the instruction after BRK's padding byte
    for (let i = 0; i < 4; i++) expect(dbg.stepInto().reason).toBe("step");
    expect(m.cpu.getReg("X")).toBe(9n);
    expect(m.cpu.pc()).toBe(0x604);
  });

  it("runs the hello world template and shows it on the screen", () => {
    const hello = templates6502.find((t) => t.id === "hello")?.source ?? "";
    const p = assemble6502({ files: { "hello.s": hello }, entry: "hello.s" }, DIALECT_6502_ID);
    expect(p.diagnostics).toEqual([]);
    const m = bare64kMachineProfile.create(arch6502);
    const dbg = new Debugger(m);
    dbg.load(p);
    expect(runToEnd(dbg)).toBe("halt");
    expect(screenText(m, 0, 12)).toBe("Hello, 6502!");
    const v = m.getViews().screen as TextScreenView;
    expect(v).toMatchObject({ kind: "text-screen", cols: 40, rows: 25, page: 0 });
    expect(v.cells.length).toBe(40 * 25 * 2);
    expect(v.cells[1]).toBe(0x07);
    expect(v.cursor.visible).toBe(false);
  });

  it("runs the counter template", () => {
    const src = templates6502.find((t) => t.id === "counter")?.source ?? "";
    const p = assemble6502({ files: { "c.s": src }, entry: "c.s" }, DIALECT_6502_ID);
    expect(p.diagnostics).toEqual([]);
    const m = bare64kMachineProfile.create(arch6502);
    const dbg = new Debugger(m);
    dbg.load(p);
    expect(runToEnd(dbg)).toBe("halt");
    expect(screenText(m, 0, 10)).toBe("0123456789");
    expect(m.memory.read8(0x10)).toBe(10);
  });

  it("maps screen cell (row, col) to $0400 + row*40 + col", () => {
    const { m, dbg } = machineWith("lda #'X'\nsta $0400+40*2+5\nbrk");
    runToEnd(dbg);
    expect(screenText(m, 2).charAt(5)).toBe("X");
    expect(m.memory.read8(SCREEN_BASE + 85)).toBe(0x58);
  });
});

describe("keyboard", () => {
  it("exposes the last key at $D011 with ready bit at $D010; reads have no side effects", () => {
    const { m } = machineWith("nop");
    expect(m.bus.read8(KBD_STATUS)).toBe(0);
    m.input(key(65));
    expect(m.bus.read8(KBD_STATUS)).toBe(0x80);
    expect(m.bus.read8(KBD_DATA)).toBe(65);
    expect(m.bus.read8(KBD_DATA)).toBe(65);
    expect(m.bus.readBytes(KBD_STATUS, 2)).toEqual(Uint8Array.of(0x80, 65));
    m.bus.write8(KBD_STATUS, 0); // acknowledge
    expect(m.bus.read8(KBD_STATUS)).toBe(0);
    expect(m.bus.read8(KBD_DATA)).toBe(65);
    m.input(key(0)); // non-printable keys are ignored
    expect(m.bus.read8(KBD_STATUS)).toBe(0);
  });

  it("lets a program poll, echo and acknowledge keys", () => {
    const src = `
start:  lda $D010
        bpl start
        lda $D011
        sta $0400
        sta $D010
        brk
`;
    const { m, dbg } = machineWith(src);
    for (let i = 0; i < 6; i++) dbg.stepInto();
    expect(m.cpu.pc()).toBe(0x600); // still polling
    m.input(key(0x5a));
    expect(runToEnd(dbg)).toBe("halt");
    expect(m.memory.read8(0x400)).toBe(0x5a);
    expect(m.bus.read8(KBD_STATUS)).toBe(0);
  });

  it("restores the keyboard latch when stepping back", () => {
    const { m, dbg } = machineWith("lda #0\nsta $D010\nnop\nbrk");
    dbg.stepInto();
    m.input(key(66));
    expect(m.bus.read8(KBD_STATUS)).toBe(0x80);
    dbg.stepInto(); // acknowledge
    expect(m.bus.read8(KBD_STATUS)).toBe(0);
    dbg.stepBack();
    expect(m.bus.read8(KBD_STATUS)).toBe(0x80);
    expect(m.bus.read8(KBD_DATA)).toBe(66);
  });
});
