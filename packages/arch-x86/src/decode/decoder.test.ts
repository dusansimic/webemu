import { BasicBus, FlatMemory } from "@webemu/emu-core";
import { describe, expect, it } from "vitest";
import { Decoded, decodeInto, SEG_DS, SEG_ES, SEG_NONE } from "./decoder";
import { INFO, K } from "./tables";

function dec(bytes: number[], ip = 0x100): Decoded {
  const mem = new FlatMemory(1 << 20);
  const bus = new BasicBus(mem, { endianness: "little", addressBits: 20 });
  mem.writeRange(0x10000 + ip, Uint8Array.from(bytes));
  return decodeInto(new Decoded(), bus, 0x10000, ip);
}

describe("decoder", () => {
  it("decodes a one-byte opcode", () => {
    const d = dec([0x90]);
    expect(d.len).toBe(1);
    expect(d.op).toBe(0x90);
    expect(d.info.mnemonic).toBe("NOP");
    expect(d.hasModrm).toBe(false);
  });

  it("decodes ModRM register form", () => {
    const d = dec([0x01, 0xd8]); // ADD AX,BX
    expect(d.len).toBe(2);
    expect([d.mod, d.reg, d.rm]).toEqual([3, 3, 0]);
    expect(d.info.ops).toEqual([K.Ev, K.Gv]);
  });

  it("decodes disp8 as signed and disp16 as stored", () => {
    expect(dec([0x8b, 0x40, 0xfe]).disp).toBe(-2);
    const d = dec([0x8b, 0x80, 0x34, 0x12]);
    expect(d.disp).toBe(0x1234);
    expect(d.len).toBe(4);
  });

  it("decodes direct addressing (mod 0, rm 6)", () => {
    const d = dec([0x8b, 0x06, 0x34, 0x12]);
    expect(d.disp).toBe(0x1234);
    expect(d.len).toBe(4);
  });

  it("decodes immediates of each kind", () => {
    expect(dec([0xb0, 0x7f]).imm).toBe(0x7f); // imm8
    expect(dec([0xb8, 0x34, 0x12]).imm).toBe(0x1234); // imm16
    expect(dec([0x83, 0xc0, 0xfe]).imm).toBe(0xfffe); // sign-extended imm8
    expect(dec([0xeb, 0xfe]).imm).toBe(-2); // rel8
    expect(dec([0xe9, 0x00, 0x80]).imm).toBe(-0x8000); // rel16
    const far = dec([0xea, 0x78, 0x56, 0x34, 0x12]);
    expect([far.imm, far.imm2, far.len]).toEqual([0x5678, 0x1234, 5]);
    expect(dec([0xa1, 0x34, 0x12]).imm).toBe(0x1234); // moffs
  });

  it("selects group entries by ModRM.reg", () => {
    expect(dec([0x80, 0xc0, 0x01]).info.mnemonic).toBe("ADD");
    expect(dec([0x80, 0xf8, 0x01]).info.mnemonic).toBe("CMP");
    expect(dec([0xd1, 0xe0]).info.mnemonic).toBe("SHL");
    expect(dec([0xd0, 0xf0]).info.mnemonic).toBe("SETMO");
    expect(dec([0xf6, 0xc0, 0x05]).info.mnemonic).toBe("TEST");
    expect(dec([0xf6, 0xc8, 0x05]).len).toBe(3); // /1 is an alias of TEST and takes imm8
    expect(dec([0xf6, 0xd0]).len).toBe(2); // NOT has no immediate
    expect(dec([0xf7, 0xc0, 0x34, 0x12]).len).toBe(4);
    expect(dec([0xfe, 0xc0]).info.mnemonic).toBe("INC");
    expect(dec([0xff, 0xf0]).info.mnemonic).toBe("PUSH");
    expect(dec([0xff, 0xf8]).info.mnemonic).toBe("PUSH"); // /7 alias
  });

  it("collects prefixes (last override wins)", () => {
    const d = dec([0x26, 0x3e, 0xf3, 0xf0, 0xa4]);
    expect(d.prefixLen).toBe(4);
    expect(d.len).toBe(5);
    expect(d.seg).toBe(SEG_DS);
    expect(d.rep).toBe(0xf3);
    expect(d.lock).toBe(true);
    expect(dec([0x26, 0x8b, 0x05]).seg).toBe(SEG_ES);
    expect(dec([0x8b, 0x05]).seg).toBe(SEG_NONE);
  });

  it("flags excessive prefix runs", () => {
    const d = dec(new Array(40).fill(0x26));
    expect(d.overflow).toBe(true);
  });

  it("wraps fetches inside the 64K segment", () => {
    const mem = new FlatMemory(1 << 20);
    const bus = new BasicBus(mem, { endianness: "little", addressBits: 20 });
    mem.write8(0x1ffff, 0xb8); // MOV AX, imm16 at ip FFFF
    mem.write8(0x10000, 0x34);
    mem.write8(0x10001, 0x12);
    const d = decodeInto(new Decoded(), bus, 0x10000, 0xffff);
    expect(d.imm).toBe(0x1234);
    expect(d.len).toBe(3);
  });

  it("has a table entry for every opcode and reg", () => {
    expect(INFO.length).toBe(2048);
    for (const i of INFO) expect(i).toBeDefined();
  });

  it("treats undocumented opcodes as their aliases", () => {
    expect(dec([0x60, 0x05]).info.mnemonic).toBe("JO");
    expect(dec([0xc0, 0x04, 0x00]).info.mnemonic).toBe("RET");
    expect(dec([0xc1]).info.mnemonic).toBe("RET");
    expect(dec([0xc8, 0x04, 0x00]).info.mnemonic).toBe("RETF");
    expect(dec([0xd6]).info.mnemonic).toBe("SALC");
    expect(dec([0x0f]).info.mnemonic).toBe("POP");
  });
});
