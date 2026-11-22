import { getArch, getMachine, registerArch, registerMachine } from "@webemu/emu-core";
import { describe, expect, it } from "vitest";
import { arch6502 } from "./arch";
import { bare64kMachineProfile } from "./machine";
import { asm } from "./test-utils";

describe("arch6502 metadata", () => {
  it("is internally consistent", () => {
    const ids = new Set(arch6502.registers.map((r) => r.id));
    expect(ids.has(arch6502.pcRegister)).toBe(true);
    expect(ids.has(arch6502.stack.sp)).toBe(true);
    for (const f of arch6502.flags) expect(ids.has(f.register)).toBe(true);
    for (const g of arch6502.registerLayout)
      for (const row of g.rows) for (const id of row) expect(ids.has(id)).toBe(true);
    const cpu = bare64kMachineProfile.create(arch6502).cpu;
    for (const r of arch6502.registers) expect(typeof cpu.getReg(r.id)).toBe("bigint");
    expect(arch6502).toMatchObject({ wordBits: 8, addressBits: 16, endianness: "little" });
    expect(arch6502.stack).toEqual({
      sp: "SP",
      slotBytes: 1,
      growsDown: true,
      base: 0x100,
      returnAddress: { bytes: 2, bias: 1 },
      pointsToFree: true,
    });
    expect(arch6502.addressing.kind).toBe("flat");
    expect(arch6502.addressing.format(0x600)).toBe("0600");
  });

  it("registers with the registry", () => {
    registerArch(arch6502);
    registerMachine(bare64kMachineProfile);
    expect(getArch(arch6502.id)).toBe(arch6502);
    expect(getMachine("bare-64k")).toBe(bare64kMachineProfile);
  });

  it("every dialect template assembles cleanly", () => {
    for (const d of arch6502.dialects) {
      expect(d.templates.length).toBeGreaterThanOrEqual(2);
      for (const t of d.templates) {
        expect(asm(t.source).diagnostics, `${d.id}/${t.id}`).toEqual([]);
      }
    }
  });

  it("describes its syntax", () => {
    const s = arch6502.dialects[0]?.syntax;
    expect(s?.mnemonics).toContain("LDA");
    expect(s?.mnemonics.length).toBe(56);
    expect(s?.registers).toEqual(["A", "X", "Y"]);
    for (const p of s?.numberPatterns ?? []) expect(() => new RegExp(p)).not.toThrow();
  });
});
