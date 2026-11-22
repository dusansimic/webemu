import { BasicBus, FlatMemory } from "@webemu/emu-core";
import { describe, expect, it } from "vitest";
import { disassembler6502 } from "./disasm";
import { MNEMONICS, MODES, OP_LEN, OP_MNEMONIC, OP_MODE } from "./opcodes";
import { bytesOf, hex } from "./test-utils";

function mem(bytes: number[], at = 0x0600): BasicBus {
  const m = new FlatMemory(0x10000);
  m.writeRange(at, Uint8Array.from(bytes));
  return new BasicBus(m, { endianness: "little", addressBits: 16 });
}

const dis = (bytes: number[], at = 0x0600, ctx?: Parameters<typeof disassembler6502.decode>[2]) =>
  disassembler6502.decode(mem(bytes, at), at, ctx);

describe("disassembler text", () => {
  it.each([
    [[0xa9, 0x10], "LDA #$10"],
    [[0xa5, 0x10], "LDA $10"],
    [[0xb5, 0x10], "LDA $10,X"],
    [[0xb6, 0x10], "LDX $10,Y"],
    [[0xad, 0x34, 0x12], "LDA $1234"],
    [[0x9d, 0x00, 0x02], "STA $0200,X"],
    [[0x99, 0x00, 0x02], "STA $0200,Y"],
    [[0xa1, 0x10], "LDA ($10,X)"],
    [[0xb1, 0x10], "LDA ($10),Y"],
    [[0x6c, 0xff, 0x10], "JMP ($10FF)"],
    [[0x4c, 0x00, 0x80], "JMP $8000"],
    [[0x20, 0x00, 0x80], "JSR $8000"],
    [[0x0a], "ASL A"],
    [[0xea], "NOP"],
    [[0x00, 0x00], "BRK"],
    [[0x00, 0x42], "BRK #$42"],
    [[0xad, 0x10, 0x00], "LDA a:$0010"],
    [[0xd0, 0xfd], "BNE $05FF"],
    [[0xf0, 0x05], "BEQ $0607"],
  ])("%j -> %s", (bytes, text) => {
    expect(dis(bytes).text).toBe(text);
  });

  it("splits mnemonic and operands and reports length and bytes", () => {
    const d = dis([0xbd, 0x00, 0x02]);
    expect(d).toMatchObject({ addr: 0x600, len: 3, mnemonic: "LDA", operands: "$0200,X" });
    expect([...d.bytes]).toEqual([0xbd, 0x00, 0x02]);
  });

  it("reports flows and targets", () => {
    expect(dis([0x20, 0x00, 0x80])).toMatchObject({ flow: "call", target: 0x8000 });
    expect(dis([0x60])).toMatchObject({ flow: "ret" });
    expect(dis([0x00, 0x00])).toMatchObject({ flow: "int", len: 2 });
    expect(dis([0x40])).toMatchObject({ flow: "iret" });
    expect(dis([0x4c, 0x00, 0x80])).toMatchObject({ flow: "jump", target: 0x8000 });
    expect(dis([0x6c, 0x00, 0x80])).toMatchObject({ flow: "jump" });
    expect(dis([0x6c, 0x00, 0x80]).target).toBeUndefined();
    expect(dis([0xd0, 0xfd])).toMatchObject({ flow: "cjump", target: 0x5ff });
    expect(dis([0xa9, 0x00])).toMatchObject({ flow: "next" });
  });

  it("wraps branch targets around the address space", () => {
    expect(dis([0xd0, 0x10], 0xfff0).target).toBe(0x0002);
  });

  it("uses symbols for absolute operands and targets", () => {
    const ctx = { symbolFor: (a: number) => (a === 0x8000 ? "main" : undefined) };
    expect(dis([0x20, 0x00, 0x80], 0x600, ctx).text).toBe("JSR main");
    expect(dis([0xad, 0x00, 0x80], 0x600, ctx).text).toBe("LDA main");
  });

  it("shows undocumented opcodes as .BYTE", () => {
    expect(dis([0x02])).toMatchObject({ len: 1, text: ".BYTE $02", flow: "next" });
  });

  it("covers every documented opcode with a consistent length", () => {
    let n = 0;
    for (let op = 0; op < 256; op++) {
      const mi = OP_MNEMONIC[op] as number;
      if (mi < 0) continue;
      n++;
      const d = dis([op, 0x12, 0x34]);
      expect(d.len).toBe(OP_LEN[op]);
      expect(d.mnemonic).toBe(MNEMONICS[mi]);
    }
    expect(n).toBe(151);
  });
});

describe("round trip asm -> disasm -> asm", () => {
  const operandSets: [number, number][] = [
    [0x34, 0x12],
    [0x34, 0x00], // abs operand below $100 exercises the `a:` override
    [0x00, 0x00],
    [0xfe, 0x01],
  ];
  it("every documented opcode reassembles to the same bytes", () => {
    for (let op = 0; op < 256; op++) {
      if ((OP_MNEMONIC[op] as number) < 0) continue;
      for (const [lo, hi] of operandSets) {
        const bytes = [op, lo, hi].slice(0, OP_LEN[op] as number);
        const text = dis(bytes).text;
        const again = bytesOf(`.org $0600\n${text}`);
        expect(hex(again), `${hex(bytes)} -> ${text}`).toBe(hex(bytes));
      }
    }
  });

  it("covers all addressing modes", () => {
    const seen = new Set<string>();
    for (let op = 0; op < 256; op++)
      if ((OP_MNEMONIC[op] as number) >= 0) seen.add(MODES[OP_MODE[op] as number] as string);
    expect(seen.size).toBe(MODES.length);
  });
});
