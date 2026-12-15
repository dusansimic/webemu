import { BasicBus, FlatMemory } from "@webemu/emu-core";
import { describe, expect, it } from "vitest";
import { hexNum, x86Disassembler } from "./disasm";

/** Disassemble `bytes` placed at cs:ip. */
function dis(
  bytes: number[],
  opts: { cs?: number; ip?: number; sym?: Record<number, string> } = {},
) {
  const cs = opts.cs ?? 0x1000;
  const ip = opts.ip ?? 0x0100;
  const mem = new FlatMemory(1 << 20);
  const bus = new BasicBus(mem, { endianness: "little", addressBits: 20 });
  mem.writeRange(cs * 16 + ip, Uint8Array.from(bytes));
  const sym = opts.sym;
  return x86Disassembler.decode(bus, cs * 16 + ip, {
    segment: cs,
    ...(sym ? { symbolFor: (a: number) => sym[a] } : {}),
  });
}

const TEXT: [number[], string][] = [
  [[0x90], "NOP"],
  [[0xb8, 0x05, 0x00], "MOV AX, 0005h"],
  [[0xb8, 0xff, 0xff], "MOV AX, 0FFFFh"],
  [[0xb4, 0xff], "MOV AH, 0FFh"],
  [[0xb0, 0x41], "MOV AL, 41h"],
  [[0x01, 0xd8], "ADD AX, BX"],
  [[0x00, 0xc8], "ADD AL, CL"],
  [[0x2b, 0xc3], "SUB AX, BX"],
  [[0x39, 0xd8], "CMP AX, BX"],
  [[0x8b, 0x00], "MOV AX, [BX+SI]"],
  [[0x8b, 0x40, 0x04], "MOV AX, [BX+SI+04h]"],
  [[0x8b, 0x80, 0x04, 0x00], "MOV AX, [BX+SI+0004h]"],
  [[0x8b, 0x46, 0xfe], "MOV AX, [BP-02h]"],
  [[0x89, 0x5e, 0xfe], "MOV [BP-02h], BX"],
  [[0x8b, 0x1e, 0x34, 0x12], "MOV BX, [1234h]"],
  [[0x8a, 0x07], "MOV AL, [BX]"],
  [[0x8b, 0x03], "MOV AX, [BP+DI]"],
  [[0x8b, 0x04], "MOV AX, [SI]"],
  [[0x8b, 0x85, 0x00, 0xff], "MOV AX, [DI-0100h]"],
  [[0xc6, 0x07, 0x05], "MOV BYTE PTR [BX], 05h"],
  [[0xc7, 0x07, 0x34, 0x12], "MOV WORD PTR [BX], 1234h"],
  [[0x26, 0x8b, 0x05], "MOV AX, ES:[DI]"],
  [[0x2e, 0x8a, 0x07], "MOV AL, CS:[BX]"],
  [[0x36, 0x8b, 0x07], "MOV AX, SS:[BX]"],
  [[0xa1, 0x34, 0x12], "MOV AX, [1234h]"],
  [[0xa2, 0x00, 0x01], "MOV [0100h], AL"],
  [[0x26, 0xa1, 0x00, 0x00], "MOV AX, ES:[0000h]"],
  [[0x83, 0xc4, 0xfe], "ADD SP, 0FFFEh"],
  [[0x83, 0xe8, 0x01], "SUB AX, 0001h"],
  [[0x80, 0x3f, 0x00], "CMP BYTE PTR [BX], 00h"],
  [[0x81, 0xc3, 0x00, 0x10], "ADD BX, 1000h"],
  [[0xfe, 0x07], "INC BYTE PTR [BX]"],
  [[0xff, 0x0f], "DEC WORD PTR [BX]"],
  [[0xff, 0x36, 0x00, 0x01], "PUSH WORD PTR [0100h]"],
  [[0xff, 0xd0], "CALL AX"],
  [[0xff, 0x1f], "CALL DWORD PTR [BX]"],
  [[0xff, 0xe3], "JMP BX"],
  [[0x2e, 0xff, 0x27], "JMP WORD PTR CS:[BX]"],
  [[0xd1, 0xe0], "SHL AX, 1"],
  [[0xd3, 0xe8], "SHR AX, CL"],
  [[0xd0, 0x07], "ROL BYTE PTR [BX], 1"],
  [[0xd2, 0xf8], "SAR AL, CL"],
  [[0xf6, 0xf3], "DIV BL"],
  [[0xf7, 0xe3], "MUL BX"],
  [[0xf7, 0xdb], "NEG BX"],
  [[0xf6, 0x06, 0x00, 0x01, 0xff], "TEST BYTE PTR [0100h], 0FFh"],
  [[0x50], "PUSH AX"],
  [[0x5b], "POP BX"],
  [[0x1e], "PUSH DS"],
  [[0x07], "POP ES"],
  [[0x9c], "PUSHF"],
  [[0x9d], "POPF"],
  [[0x40], "INC AX"],
  [[0x4f], "DEC DI"],
  [[0x91], "XCHG AX, CX"],
  [[0x87, 0xd9], "XCHG CX, BX"],
  [[0x8d, 0x47, 0x02], "LEA AX, [BX+02h]"],
  [[0xc4, 0x1f], "LES BX, [BX]"],
  [[0xc5, 0x37], "LDS SI, [BX]"],
  [[0x8c, 0xd8], "MOV AX, DS"],
  [[0x8e, 0xd8], "MOV DS, AX"],
  [[0xcd, 0x21], "INT 21h"],
  [[0xcc], "INT3"],
  [[0xce], "INTO"],
  [[0xcf], "IRET"],
  [[0xc3], "RET"],
  [[0xc2, 0x04, 0x00], "RET 0004h"],
  [[0xcb], "RETF"],
  [[0xca, 0x02, 0x00], "RETF 0002h"],
  [[0xe4, 0x60], "IN AL, 60h"],
  [[0xe6, 0x61], "OUT 61h, AL"],
  [[0xec], "IN AL, DX"],
  [[0xef], "OUT DX, AX"],
  [[0xa4], "MOVSB"],
  [[0xa5], "MOVSW"],
  [[0xf3, 0xa4], "REP MOVSB"],
  [[0xf3, 0xa6], "REPE CMPSB"],
  [[0xf2, 0xae], "REPNE SCASB"],
  [[0xf3, 0xaa], "REP STOSB"],
  [[0xad], "LODSW"],
  [[0x26, 0xa5], "ES: MOVSW"],
  [[0xd7], "XLAT"],
  [[0xd6], "SALC"],
  [[0x98], "CBW"],
  [[0x99], "CWD"],
  [[0x9e], "SAHF"],
  [[0xf8], "CLC"],
  [[0xfa], "CLI"],
  [[0xfd], "STD"],
  [[0xf4], "HLT"],
  [[0x27], "DAA"],
  [[0x37], "AAA"],
  [[0xd4, 0x0a], "AAM 0Ah"],
  [[0xd5, 0x0a], "AAD 0Ah"],
  [[0x0f], "POP CS"],
  [[0xd8, 0x07], "ESC 00h, [BX]"],
  [[0xdf, 0xc1], "ESC 38h, CX"],
  [[0xf0, 0x90], "LOCK NOP"],
  [[0x3c, 0x20], "CMP AL, 20h"],
  [[0x3d, 0x00, 0x80], "CMP AX, 8000h"],
  [[0xa8, 0x01], "TEST AL, 01h"],
  [[0xeb, 0xfe], "JMP 0100h"],
  [[0x74, 0x05], "JZ 0107h"],
  [[0x75, 0xfc], "JNZ 00FEh"],
  [[0xe8, 0x00, 0x00], "CALL 0103h"],
  [[0xe2, 0xfa], "LOOP 00FCh"],
  [[0xe3, 0x02], "JCXZ 0104h"],
  [[0x9a, 0x78, 0x56, 0x34, 0x12], "CALL 1234h:5678h"],
  [[0xea, 0x00, 0x00, 0x00, 0xf0], "JMP 0F000h:0000h"],
  [[0x60, 0x05], "JO 0107h"], // undocumented alias
  [[0xc1], "RET"], // undocumented alias
];

describe("x86 disassembler text", () => {
  it("has at least 60 cases", () => expect(TEXT.length).toBeGreaterThanOrEqual(60));
  for (const [bytes, text] of TEXT) {
    it(`${bytes.map((b) => b.toString(16).padStart(2, "0")).join(" ")} -> ${text}`, () => {
      const r = dis(bytes);
      expect(r.text).toBe(text);
      expect(r.len).toBe(bytes.length);
      expect([...r.bytes]).toEqual(bytes);
      expect(r.addr).toBe(0x10100);
    });
  }

  it("formats numbers", () => {
    expect(hexNum(0x105, 4)).toBe("0105h");
    expect(hexNum(0xab, 2)).toBe("0ABh");
    expect(hexNum(0x1f, 2)).toBe("1Fh");
    expect(hexNum(0, 4)).toBe("0000h");
  });

  it("splits mnemonic and operands", () => {
    const r = dis([0xb8, 0x05, 0x00]);
    expect(r.mnemonic).toBe("MOV");
    expect(r.operands).toBe("AX, 0005h");
    expect(dis([0xf3, 0xa4]).mnemonic).toBe("REP MOVSB");
    expect(dis([0xf3, 0xa4]).operands).toBe("");
  });
});

describe("x86 disassembler flow and target", () => {
  const cases: [string, number[], string, number | undefined][] = [
    ["jmp short", [0xeb, 0xfe], "jump", 0x10100],
    ["jmp near", [0xe9, 0x10, 0x00], "jump", 0x10113],
    ["jz", [0x74, 0x05], "cjump", 0x10107],
    ["loop", [0xe2, 0xfa], "cjump", 0x100fc],
    ["jcxz", [0xe3, 0x00], "cjump", 0x10102],
    ["call near", [0xe8, 0x0d, 0x00], "call", 0x10110],
    ["call far", [0x9a, 0x78, 0x56, 0x34, 0x12], "call", 0x12340 + 0x5678],
    ["jmp far", [0xea, 0x00, 0x00, 0x00, 0xf0], "jump", 0xf0000],
    ["call indirect", [0xff, 0xd0], "call", undefined],
    ["jmp indirect", [0xff, 0xe3], "jump", undefined],
    ["ret", [0xc3], "ret", undefined],
    ["retf", [0xcb], "ret", undefined],
    ["int", [0xcd, 0x21], "int", undefined],
    ["int3", [0xcc], "int", undefined],
    ["into", [0xce], "int", undefined],
    ["iret", [0xcf], "iret", undefined],
    ["hlt", [0xf4], "halt", undefined],
    ["rep movsb", [0xf3, 0xa4], "rep", undefined],
    ["repne scasb", [0xf2, 0xae], "rep", undefined],
    ["rep before non-string", [0xf3, 0x90], "next", undefined],
    ["mov", [0xb8, 0x00, 0x00], "next", undefined],
  ];
  for (const [name, bytes, flow, target] of cases) {
    it(name, () => {
      const r = dis(bytes);
      expect(r.flow).toBe(flow);
      expect(r.target).toBe(target);
    });
  }

  it("wraps near targets within the segment", () => {
    const r = dis([0xeb, 0x10], { cs: 0x1000, ip: 0xfff8 });
    expect(r.target).toBe(0x10000 + 0x000a);
    expect(r.text).toBe("JMP 000Ah");
  });

  it("derives cs from the address when ctx.mode.cs is absent", () => {
    const mem = new FlatMemory(1 << 20);
    const bus = new BasicBus(mem, { endianness: "little", addressBits: 20 });
    mem.writeRange(0x12345, Uint8Array.of(0xeb, 0x05));
    const r = x86Disassembler.decode(bus, 0x12345);
    // addr 0x12345 -> ip 0x2345, cs base 0x10000
    expect(r.target).toBe(0x10000 + 0x234c);
    expect(r.text).toBe("JMP 234Ch");
  });

  it("uses ctx.symbolFor for targets", () => {
    const r = dis([0xe8, 0x0d, 0x00], { sym: { 65808: "print" } });
    expect(r.text).toBe("CALL print");
    expect(r.target).toBe(0x10110);
    const j = dis([0x74, 0x05], { sym: { 65799: "done" } });
    expect(j.text).toBe("JZ done");
  });

  it("handles long prefix runs gracefully", () => {
    const r = dis(new Array(20).fill(0x26));
    expect(r.len).toBe(1);
    expect(r.text).toBe("DB 26h");
    const ok = dis([0x26, 0x26, 0x26, 0x8b, 0x05]);
    expect(ok.text).toBe("MOV AX, ES:[DI]");
    expect(ok.len).toBe(5);
  });

  it("stays within maxInstrBytes for common instructions", () => {
    expect(x86Disassembler.maxInstrBytes).toBe(6);
    expect(dis([0x81, 0x80, 0x34, 0x12, 0x78, 0x56]).len).toBe(6);
  });

  it("prints NEAR for E9 jumps a short jump could reach, plain otherwise", () => {
    const at = (bytes: number[]) => {
      const mem = Uint8Array.from(bytes);
      const bus = {
        read8: (a: number) => mem[a - 0x100] ?? 0,
        read16: (a: number) => (mem[a - 0x100] ?? 0) | ((mem[a - 0x100 + 1] ?? 0) << 8),
        read32: () => 0,
        readBytes: (a: number, n: number) => mem.slice(a - 0x100, a - 0x100 + n),
      };
      return x86Disassembler.decode(bus, 0x100).text;
    };
    expect(at([0xe9, 0x0a, 0x00])).toBe("JMP NEAR 010Dh");
    expect(at([0xe9, 0xfd, 0xff])).toBe("JMP NEAR 0100h");
    expect(at([0xe9, 0x00, 0x10])).toBe("JMP 1103h");
    expect(at([0xe8, 0x0a, 0x00])).toBe("CALL 010Dh");
  });
});

describe("code segment context", () => {
  function at(addr: number, bytes: number[], segment?: number) {
    const mem = new FlatMemory(1 << 20);
    const bus = new BasicBus(mem, { endianness: "little", addressBits: 20 });
    mem.writeRange(addr, Uint8Array.from(bytes));
    return x86Disassembler.decode(bus, addr, segment === undefined ? {} : { segment });
  }

  it("shows the offset inside the given segment", () => {
    const d = at(0x7100, [0xeb, 0x01], 0x700);
    expect(d.text).toBe("JMP 0103h");
    expect(d.target).toBe(0x7103);
  });

  it("falls back to the low 16 bits when the address is outside the segment", () => {
    expect(at(0x7100, [0xeb, 0x01], 0x900).text).toBe("JMP 7103h"); // below the segment
    expect(at(0x20000, [0xeb, 0x01], 0x700).text).toBe("JMP 0003h"); // 64 KiB beyond
    expect(at(0x7100, [0xeb, 0x01]).text).toBe("JMP 7103h");
  });
});
