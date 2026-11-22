import type { FlagDesc, RegisterDesc, RegisterGroup } from "@webemu/emu-core";

export const regs6502: RegisterDesc[] = [
  { id: "A", name: "A", bits: 8, group: "gp", editable: true, description: "Accumulator" },
  { id: "X", name: "X", bits: 8, group: "index", editable: true, description: "X index" },
  { id: "Y", name: "Y", bits: 8, group: "index", editable: true, description: "Y index" },
  {
    id: "SP",
    name: "SP",
    bits: 8,
    group: "pointer",
    editable: true,
    description: "Stack pointer (offset into page 1: the stack lives at $0100-$01FF)",
  },
  { id: "PC", name: "PC", bits: 16, group: "ip", editable: true, description: "Program counter" },
  {
    id: "P",
    name: "P",
    bits: 8,
    group: "flags",
    editable: true,
    description:
      "Status register (NV-BDIZC). Bit 4 (B) and bit 5 do not exist in the register: B is only set in the copy pushed by BRK/PHP",
  },
];

export const flags6502: FlagDesc[] = [
  { id: "N", name: "Negative", bit: 7, register: "P", description: "Bit 7 of the last result" },
  { id: "V", name: "Overflow", bit: 6, register: "P", description: "Signed overflow" },
  { id: "D", name: "Decimal", bit: 3, register: "P", description: "BCD mode for ADC/SBC" },
  { id: "I", name: "Interrupt disable", bit: 2, register: "P", description: "IRQ masked" },
  { id: "Z", name: "Zero", bit: 1, register: "P", description: "Last result was zero" },
  { id: "C", name: "Carry", bit: 0, register: "P", description: "Carry / not borrow" },
];

export const registerLayout6502: RegisterGroup[] = [
  { title: "Registers", rows: [["A", "X", "Y"]] },
  { title: "Control", rows: [["PC", "SP"], ["P"]] },
];
