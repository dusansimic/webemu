import { describe, expect, it } from "vitest";
import { asm, bytesOf, errorsOf, hex } from "../test-utils";

const b = (src: string) => hex(bytesOf(src));

describe("addressing modes (hand-verified bytes)", () => {
  it.each([
    ["lda #$10", "A9 10"],
    ["lda $10", "A5 10"],
    ["lda $10,x", "B5 10"],
    ["lda $1234", "AD 34 12"],
    ["lda $1234,x", "BD 34 12"],
    ["lda $1234,y", "B9 34 12"],
    ["lda ($10,x)", "A1 10"],
    ["lda ($10),y", "B1 10"],
    ["ldx #$00", "A2 00"],
    ["ldx $10,y", "B6 10"],
    ["ldx $1234,y", "BE 34 12"],
    ["ldy $10,x", "B4 10"],
    ["ldy $1234,x", "BC 34 12"],
    ["sta $0200", "8D 00 02"],
    ["sta $0200,x", "9D 00 02"],
    ["sta $0200,y", "99 00 02"],
    ["sta ($20),y", "91 20"],
    ["stx $10,y", "96 10"],
    ["sty $10,x", "94 10"],
    ["adc #1", "69 01"],
    ["sbc ($44,x)", "E1 44"],
    ["cmp $1000", "CD 00 10"],
    ["cpx #$ff", "E0 FF"],
    ["cpy $12", "C4 12"],
    ["bit $12", "24 12"],
    ["bit $1234", "2C 34 12"],
    ["inc $10,x", "F6 10"],
    ["dec $1234,x", "DE 34 12"],
    ["asl", "0A"],
    ["asl a", "0A"],
    ["lsr A", "4A"],
    ["rol $10", "26 10"],
    ["ror $1234,x", "7E 34 12"],
    ["jmp $1234", "4C 34 12"],
    ["jmp ($1234)", "6C 34 12"],
    ["jsr $1234", "20 34 12"],
    ["rts", "60"],
    ["rti", "40"],
    ["nop", "EA"],
    ["pha", "48"],
    ["php", "08"],
    ["pla", "68"],
    ["plp", "28"],
    ["tax", "AA"],
    ["tay", "A8"],
    ["tsx", "BA"],
    ["txa", "8A"],
    ["txs", "9A"],
    ["tya", "98"],
    ["clc", "18"],
    ["cld", "D8"],
    ["cli", "58"],
    ["clv", "B8"],
    ["sec", "38"],
    ["sed", "F8"],
    ["sei", "78"],
    ["inx", "E8"],
    ["iny", "C8"],
    ["dex", "CA"],
    ["dey", "88"],
    ["brk", "00 00"],
    ["brk #$05", "00 05"],
  ])("%s -> %s", (src, expected) => {
    expect(b(`.org $0600\n${src}`)).toBe(expected);
  });

  it("is case-insensitive for mnemonics and registers", () => {
    expect(b("LDA ($10),Y")).toBe("B1 10");
    expect(b("Lda $10,X")).toBe("B5 10");
  });

  it("encodes branches relative to the following instruction", () => {
    expect(b(".org $0600\nloop: dex\nbne loop")).toBe("CA D0 FD");
    expect(b(".org $0600\nbeq done\nnop\ndone:")).toBe("F0 01 EA");
    expect(b(".org $0600\nbne *")).toBe("D0 FE");
    expect(b(".org $0600\nbcc $0610")).toBe("90 0E");
    expect(b(".org $0600\nbcs $0582")).toBe("B0 80"); // -128, the farthest backward target
    expect(b(".org $0600\nbvs $0681")).toBe("70 7F"); // +127, the farthest forward target
  });
});

describe("zero-page auto-selection", () => {
  it("uses zero page when the value is known and < $100", () => {
    expect(b("lda $ff")).toBe("A5 FF");
    expect(b("lda $0010")).toBe("A5 10");
    expect(b("ZP = $20\nlda ZP\nlda ZP,x\nldx ZP,y")).toBe("A5 20 B5 20 B6 20");
  });

  it("uses absolute when the value is >= $100", () => {
    expect(b("lda $0100")).toBe("AD 00 01");
    expect(b("ADDR = $0200\nlda ADDR,y")).toBe("B9 00 02");
  });

  it("honours the a: and z: overrides", () => {
    expect(b("lda a:$10")).toBe("AD 10 00");
    expect(b("lda z:$10")).toBe("A5 10");
    expect(b("sta a:$10,x")).toBe("9D 10 00");
  });

  it("falls back to absolute indexed when no zero-page form exists", () => {
    expect(b("lda $10,y")).toBe("B9 10 00");
    expect(b("ldx $10,y")).toBe("B6 10");
  });

  it("picks zero page for a constant defined later (forward reference)", () => {
    expect(b("lda later\nlater = $20")).toBe("A5 20");
  });

  it("grows to absolute for forward labels outside zero page", () => {
    // lda later is 3 bytes, so `later` sits at $0603
    expect(b(".org $0600\nlda later\nlater: nop")).toBe("AD 03 06 EA");
  });

  it("jmp/jsr always use absolute addressing", () => {
    expect(b("jmp $0010")).toBe("4C 10 00");
    expect(b("jsr $0010")).toBe("20 10 00");
  });

  it("rejects explicit z: for non-zero-page values", () => {
    expect(errorsOf("lda z:$1234").some((m) => /zero-page/.test(m))).toBe(true);
  });
});

describe("expressions and literals", () => {
  it("handles hex, binary, decimal and character literals", () => {
    expect(b(".byte $1F, %1010, 42, 'A', $ff")).toBe("1F 0A 2A 41 FF");
  });

  it("supports < and > low/high byte operators", () => {
    expect(b("lda #<$1234\nldx #>$1234")).toBe("A9 34 A2 12");
    expect(b(".org $0600\nlda #<target\nldx #>target\ntarget: nop")).toBe("A9 04 A2 06 EA");
  });

  it("supports * as the current address", () => {
    expect(b(".org $0600\n.word *\n.word *+2")).toBe("00 06 04 06");
    expect(b(".org $0600\nnop\nSIZE = * - $0600\n.byte SIZE")).toBe("EA 01");
  });

  it("evaluates operators with precedence", () => {
    expect(b(".byte 2+3*4, (2+3)*4, $F0 & $3C, 1<<4, $80 | 1, 7 ^ 2, -1")).toBe(
      "0E 14 30 10 81 05 FF",
    );
  });

  it("supports constants with =", () => {
    expect(b("FOO = 5\nBAR = FOO*2\nlda #BAR")).toBe("A9 0A");
  });

  it("parses (expr)+n as an expression, not indirect", () => {
    expect(b("lda ($10+1)*2")).toBe("A5 22");
  });
});

describe("data directives", () => {
  it("emits .byte/.word/.addr", () => {
    expect(b(".word $1234, 2\n.addr $ABCD\n.byte 1")).toBe("34 12 02 00 CD AB 01");
  });

  it("emits strings", () => {
    expect(b('.byte "Hi", 0\n.ascii "ab"\n.asciiz "c"')).toBe("48 69 00 61 62 63 00");
  });

  it("reserves space with .res (and fills when a value is given)", () => {
    const p = asm(".org $0600\n.byte 1\n.res 4\n.byte 2\n.res 2, $AA");
    expect(p.diagnostics).toEqual([]);
    expect(p.chunks.map((c) => [c.loadAddr, hex(c.bytes)])).toEqual([
      [0x600, "01"],
      [0x605, "02 AA AA"],
    ]);
  });

  it(".org starts a new chunk", () => {
    const p = asm(".org $0200\n.byte 1\n.org $0300\n.byte 2");
    expect(p.chunks.map((c) => [c.loadAddr, hex(c.bytes)])).toEqual([
      [0x200, "01"],
      [0x300, "02"],
    ]);
  });

  it("supports * = as an origin", () => {
    expect(asm("* = $0800\n.byte 7").chunks[0]?.loadAddr).toBe(0x800);
  });

  it("defaults to origin $0600 and honours the origin option", () => {
    expect(asm("nop").chunks[0]?.loadAddr).toBe(0x600);
    expect(asm("nop", { origin: 0x8000 }).chunks[0]?.loadAddr).toBe(0x8000);
  });
});

describe("labels", () => {
  it("scopes @local labels to the preceding global label", () => {
    expect(b(".org $0600\na: ldx #3\n@l: dex\nbne @l\nb: ldx #2\n@l: dex\nbne @l")).toBe(
      "A2 03 CA D0 FD A2 02 CA D0 FD",
    );
  });

  it("allows several labels on a line and label + instruction", () => {
    expect(b(".org $0600\none: two: nop\njmp one\njmp two")).toBe("EA 4C 00 06 4C 00 06");
  });

  it("reports duplicate symbols and undefined symbols", () => {
    expect(errorsOf("x: nop\nx: nop").join()).toMatch(/already defined/);
    expect(errorsOf("jmp nowhere").join()).toMatch(/undefined symbol "nowhere"/);
  });

  it("is case-sensitive for symbols by default, insensitive on request", () => {
    expect(errorsOf("Foo: nop\njmp foo").length).toBeGreaterThan(0);
    const p = asm("Foo: nop\njmp foo", { caseSensitive: false });
    expect(p.diagnostics).toEqual([]);
  });

  it("exports labels as symbols and picks the entry", () => {
    const p = asm('.org $0600\nnop\nstart: nop\nmsg: .asciiz "hi"');
    expect(p.entry.pc).toBe(0x601);
    const msg = p.symbols.find((s) => s.name === "msg");
    expect(msg).toMatchObject({ kind: "var", addr: 0x602, elemBytes: 1, count: 3 });
    expect(asm(".org $0700\nnop").entry.pc).toBe(0x700);
  });
});

describe("macros", () => {
  it("expands .macro with .local labels", () => {
    const src = `
.macro inc16 addr
  .local skip
  inc addr
  bne skip
  inc addr+1
skip:
.endmacro
.org $0600
inc16 $10
inc16 $20
`;
    expect(b(src)).toBe("E6 10 D0 02 E6 11 E6 20 D0 02 E6 21");
  });

  it("passes several arguments", () => {
    const src = `
.macro store val, dst
  lda #val
  sta dst
.endmacro
store 5, $0200
`;
    expect(b(src)).toBe("A9 05 8D 00 02");
  });
});

describe("diagnostics", () => {
  it("rejects out-of-range branches", () => {
    expect(errorsOf(".org $0600\nbne $0700").join()).toMatch(/branch target out of range/);
    expect(errorsOf(".org $0600\nbne $0581").join()).toMatch(/branch target out of range/);
  });

  it("reports the exact branch distance", () => {
    expect(errorsOf(".org $0600\nbne $0682").join()).toMatch(/\+128/);
    expect(b(".org $0600\nbne $0681")).toBe("D0 7F");
  });

  it("rejects bad operands", () => {
    expect(errorsOf("foo").join()).toMatch(/unknown mnemonic/);
    expect(errorsOf("lda #256").join()).toMatch(/out of range/);
    expect(errorsOf("sta #1").join()).toMatch(/does not support/);
    expect(errorsOf("ldx $10,x").join()).toMatch(/does not support/);
    expect(errorsOf("lda ($10,y)").length).toBeGreaterThan(0);
    expect(errorsOf("jmp ($10),y").length).toBeGreaterThan(0);
    expect(errorsOf("lda").join()).toMatch(/needs an operand/);
    expect(errorsOf(".byte 300").join()).toMatch(/does not fit/);
    expect(errorsOf("lda 1F").join()).toMatch(/invalid number/);
    expect(errorsOf(".bogus 1").join()).toMatch(/unknown directive/);
  });

  it("reports line and column of errors", () => {
    const p = asm("nop\n  lda #300");
    const e = p.diagnostics.find((d) => d.severity === "error");
    expect(e?.line).toBe(2);
    expect(e?.col).toBe(7);
  });
});

describe("listing and source map", () => {
  it("records bytes per source line", () => {
    const p = asm(".org $0600\nstart: lda #1 ; hi\n  rts");
    expect(p.listing.map((l) => [l.line, l.addr, hex(l.bytes)])).toEqual([
      [1, undefined, ""],
      [2, 0x600, "A9 01"],
      [3, 0x602, "60"],
    ]);
    expect(p.sourceMap.map((s) => [s.addr, s.len, s.line])).toEqual([
      [0x600, 2, 2],
      [0x602, 1, 3],
    ]);
  });
});
