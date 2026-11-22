import type { FlagDesc, RegisterDesc, RegisterGroup } from "@webemu/emu-core";

/** Register ids shared with the assembler and the UI. Do not rename. */
export const REG16 = ["AX", "BX", "CX", "DX", "SP", "BP", "SI", "DI"] as const;
export const SEGREGS = ["CS", "DS", "ES", "SS"] as const;
export const REG8 = ["AL", "AH", "BL", "BH", "CL", "CH", "DL", "DH"] as const;

const gp = (id: string, description: string): RegisterDesc => ({
  id,
  name: id,
  bits: 16,
  group: "gp",
  editable: true,
  description,
});

const half = (id: string, parent: string, shift: 0 | 8): RegisterDesc => ({
  id,
  name: id,
  bits: 8,
  group: "gp",
  aliasOf: { parent, shift },
  editable: true,
  description: `${shift === 0 ? "Low" : "High"} byte of ${parent}`,
});

export const x86Registers: RegisterDesc[] = [
  gp("AX", "Accumulator"),
  gp("BX", "Base"),
  gp("CX", "Count (loops, shifts, REP)"),
  gp("DX", "Data (MUL/DIV high word, I/O port)"),
  half("AL", "AX", 0),
  half("AH", "AX", 8),
  half("BL", "BX", 0),
  half("BH", "BX", 8),
  half("CL", "CX", 0),
  half("CH", "CX", 8),
  half("DL", "DX", 0),
  half("DH", "DX", 8),
  {
    id: "SP",
    name: "SP",
    bits: 16,
    group: "pointer",
    editable: true,
    description: "Stack pointer (offset in SS)",
  },
  {
    id: "BP",
    name: "BP",
    bits: 16,
    group: "pointer",
    editable: true,
    description: "Base pointer (stack frames, offset in SS)",
  },
  {
    id: "SI",
    name: "SI",
    bits: 16,
    group: "index",
    editable: true,
    description: "Source index (offset in DS)",
  },
  {
    id: "DI",
    name: "DI",
    bits: 16,
    group: "index",
    editable: true,
    description: "Destination index (offset in ES)",
  },
  { id: "CS", name: "CS", bits: 16, group: "segment", editable: true, description: "Code segment" },
  { id: "DS", name: "DS", bits: 16, group: "segment", editable: true, description: "Data segment" },
  {
    id: "ES",
    name: "ES",
    bits: 16,
    group: "segment",
    editable: true,
    description: "Extra segment",
  },
  {
    id: "SS",
    name: "SS",
    bits: 16,
    group: "segment",
    editable: true,
    description: "Stack segment",
  },
  {
    id: "IP",
    name: "IP",
    bits: 16,
    group: "ip",
    editable: true,
    description: "Instruction pointer (offset in CS)",
  },
  { id: "FLAGS", name: "FLAGS", bits: 16, group: "flags", editable: true, description: "Flags" },
];

const flag = (id: string, name: string, bit: number, description: string): FlagDesc => ({
  id,
  name,
  bit,
  register: "FLAGS",
  description,
});

export const x86Flags: FlagDesc[] = [
  flag("CF", "Carry", 0, "Carry out of (or borrow into) the top bit of the last arithmetic result"),
  flag("PF", "Parity", 2, "Low byte of the result has an even number of 1 bits"),
  flag("AF", "Auxiliary carry", 4, "Carry out of bit 3 (used by BCD adjust instructions)"),
  flag("ZF", "Zero", 6, "Result was zero"),
  flag("SF", "Sign", 7, "Result was negative (top bit set)"),
  flag("TF", "Trap", 8, "Single-step: raise INT 1 after every instruction"),
  flag("IF", "Interrupt enable", 9, "Maskable hardware interrupts are accepted"),
  flag("DF", "Direction", 10, "String instructions walk downwards (SI/DI decrease)"),
  flag("OF", "Overflow", 11, "Signed result does not fit the destination"),
];

export const x86RegisterLayout: RegisterGroup[] = [
  {
    title: "General",
    rows: [
      ["AX", "BX", "CX", "DX"],
      ["SP", "BP", "SI", "DI"],
    ],
  },
  { title: "Segments", rows: [["CS", "DS", "ES", "SS", "IP"]] },
  { title: "Flags", rows: [["FLAGS"]] },
];
