import { arch6502 } from "@webemu/arch-6502";
import { x86Arch } from "@webemu/arch-x86";
import type { FlagDesc, Snapshot } from "@webemu/emu-core";
import { expect, test } from "vitest";
import { explainStep, flagRole, operandRegisters } from "./explain";

const snap = (regs: Record<string, bigint>, changed: string[] = [], steps = 0): Snapshot => ({
  regs,
  changedRegs: changed,
  pc: 0,
  steps,
  status: "paused",
  callStack: [],
  canStepBack: true,
});

const base = (): Record<string, bigint> => {
  const regs: Record<string, bigint> = {};
  for (const r of x86Arch.registers) regs[r.id] = 0n;
  return regs;
};

test("flag roles come from name/description, not ids", () => {
  const role = (name: string, description = "") =>
    flagRole({ id: "X", name, bit: 0, register: "P", description } satisfies FlagDesc);
  expect(role("Carry")).toBe("carry");
  expect(role("Auxiliary carry")).toBe("aux");
  expect(role("Half carry")).toBe("aux");
  expect(role("Zero")).toBe("zero");
  expect(role("Negative")).toBe("sign");
  expect(role("Overflow")).toBe("overflow");
  expect(role("Parity")).toBe("parity");
  expect(role("Decimal", "BCD arithmetic")).toBeUndefined();
  expect(role("Foo", "result was zero")).toBe("zero");
});

test("operand registers include aliases", () => {
  expect(operandRegisters(x86Arch, "AL, BX").sort()).toEqual(["AL", "BX"]);
});

test("zero flag reason refers to the result value (8-bit half)", () => {
  const before = base();
  Object.assign(before, { AX: 0x0101n, AH: 1n, AL: 1n });
  const after = { ...before, AX: 0x0100n, AL: 0n, FLAGS: 0x0040n };
  const ex = explainStep(x86Arch, snap(before), snap(after, ["AX", "AL", "FLAGS"], 1), undefined);
  const zf = ex.flags.find((f) => f.flag.id === "ZF");
  expect(zf?.before).toBe(0);
  expect(zf?.after).toBe(1);
  expect(zf?.reason).toContain("is zero");
  expect(zf?.reason).toContain("00h");
  expect(ex.regs.find((r) => r.id === "AX")?.parts.map((p) => p.id)).toEqual(["AL"]);
});

test("a flag without a role just shows old to new", () => {
  const before = base();
  const after = { ...before, FLAGS: 0x0400n };
  const ex = explainStep(x86Arch, snap(before), snap(after, ["FLAGS"], 1), undefined);
  expect(ex.flags.map((f) => f.flag.id)).toEqual(["DF"]);
  expect(ex.flags[0]?.reason).toBe("DF set");
});

test("literals never count as registers (x86)", () => {
  expect(operandRegisters(x86Arch, "AL, 0Ah")).toEqual(["AL"]);
  expect(operandRegisters(x86Arch, "BX, 0xCh").sort()).toEqual(["BX"]);
  expect(operandRegisters(x86Arch, "DL, 'A'")).toEqual(["DL"]);
  expect(operandRegisters(x86Arch, "AH, 0Dh").sort()).toEqual(["AH"]);
  expect(operandRegisters(x86Arch, 'DX, "CX"')).toEqual(["DX"]);
  expect(operandRegisters(x86Arch, "[BX+SI+12]").sort()).toEqual(["BX", "SI"]);
});

test("6502 operands: $hex, %bin and immediates are not registers", () => {
  expect(operandRegisters(arch6502, "$0A,X")).toEqual(["X"]);
  expect(operandRegisters(arch6502, "#$0A")).toEqual([]);
  expect(operandRegisters(arch6502, "#%1010")).toEqual([]);
  expect(operandRegisters(arch6502, "($0C),Y")).toEqual(["Y"]);
  expect(operandRegisters(arch6502, "$FFFC")).toEqual([]);
  expect(operandRegisters(arch6502, "A")).toEqual(["A"]);
  expect(operandRegisters(arch6502, "#'A'")).toEqual([]);
  expect(operandRegisters(arch6502, "$C000,Y")).toEqual(["Y"]);
});
