import { describe, expect, it } from "vitest";
import { formatValue, maskBits, parseValue, toSigned } from "./format";

const ok = (text: string, bits: number) => {
  const r = parseValue(text, bits);
  if (!r.ok) throw new Error(`parse failed: ${r.error}`);
  return r.value;
};

describe("maskBits / toSigned", () => {
  it("masks and wraps", () => {
    expect(maskBits(0x1ffn, 8)).toBe(0xffn);
    expect(maskBits(-1n, 16)).toBe(0xffffn);
    expect(maskBits(-1n, 64)).toBe(0xffffffffffffffffn);
  });
  it("converts to signed for all widths", () => {
    expect(toSigned(0xffn, 8)).toBe(-1n);
    expect(toSigned(0x80n, 8)).toBe(-128n);
    expect(toSigned(0x7fn, 8)).toBe(127n);
    expect(toSigned(0x8000n, 16)).toBe(-32768n);
    expect(toSigned(0x80000000n, 32)).toBe(-2147483648n);
    expect(toSigned(0x8000000000000000n, 64)).toBe(-9223372036854775808n);
  });
});

describe("formatValue", () => {
  it("hex is padded and uppercase", () => {
    expect(formatValue(0xan, 8, "hex")).toBe("0A");
    expect(formatValue(0xabcn, 16, "hex")).toBe("0ABC");
    expect(formatValue(1n, 32, "hex")).toBe("00000001");
    expect(formatValue(1n, 64, "hex")).toBe("0000000000000001");
    expect(formatValue(0xan, 8, "hex", { pad: false })).toBe("A");
    expect(formatValue(0xan, 8, "hex", { prefix: true })).toBe("0x0A");
    expect(formatValue(5n, 20, "hex")).toBe("00005");
  });
  it("masks input to width", () => {
    expect(formatValue(0x1234n, 8, "hex")).toBe("34");
    expect(formatValue(-1n, 16, "hex")).toBe("FFFF");
  });
  it("unsigned and signed decimal", () => {
    for (const bits of [8, 16, 32, 64]) {
      const max = (1n << BigInt(bits)) - 1n;
      expect(formatValue(max, bits, "udec")).toBe(max.toString());
      expect(formatValue(max, bits, "sdec")).toBe("-1");
      expect(formatValue(1n << BigInt(bits - 1), bits, "sdec")).toBe(
        (-(1n << BigInt(bits - 1))).toString(),
      );
      expect(formatValue((1n << BigInt(bits - 1)) - 1n, bits, "sdec")).toBe(
        ((1n << BigInt(bits - 1)) - 1n).toString(),
      );
    }
  });
  it("octal", () => {
    expect(formatValue(8n, 8, "oct")).toBe("010");
    expect(formatValue(0xffffn, 16, "oct")).toBe("177777");
    expect(formatValue(8n, 8, "oct", { pad: false, prefix: true })).toBe("0o10");
  });
  it("binary with grouping", () => {
    expect(formatValue(5n, 8, "bin")).toBe("00000101");
    expect(formatValue(5n, 8, "bin", { groupBin: true })).toBe("0000 0101");
    expect(formatValue(0xa5a5n, 16, "bin", { groupBin: true })).toBe("1010 0101 1010 0101");
    expect(formatValue(5n, 8, "bin", { pad: false })).toBe("101");
    expect(formatValue(5n, 8, "bin", { pad: false, groupBin: true })).toBe("101");
    expect(formatValue(5n, 8, "bin", { prefix: true })).toBe("0b00000101");
    expect(formatValue(1n, 6, "bin", { groupBin: true })).toBe("00 0001");
  });
  it("ascii reads most significant byte first", () => {
    expect(formatValue(0x4142n, 16, "ascii")).toBe("AB");
    expect(formatValue(0x41n, 8, "ascii")).toBe("A");
    expect(formatValue(0x0041n, 16, "ascii")).toBe("·A");
    expect(formatValue(0x7fn, 8, "ascii")).toBe("·");
    expect(formatValue(0x20n, 8, "ascii")).toBe(" ");
    expect(formatValue(0x1fn, 8, "ascii")).toBe("·");
    expect(formatValue(0x7en, 8, "ascii")).toBe("~");
    expect(formatValue(0x48454c4c4f212121n, 64, "ascii")).toBe("HELLO!!!");
    expect(formatValue(0xffn, 8, "ascii")).toBe("·");
  });
});

describe("parseValue literals", () => {
  it("decimal", () => {
    expect(ok("42", 16)).toBe(42n);
    expect(ok("  42  ", 16)).toBe(42n);
    expect(ok("0", 8)).toBe(0n);
    expect(ok("10d", 16)).toBe(10n);
  });
  it("negative decimal wraps", () => {
    expect(ok("-1", 8)).toBe(0xffn);
    expect(ok("-1", 16)).toBe(0xffffn);
    expect(ok("-128", 8)).toBe(0x80n);
    expect(ok("-1", 64)).toBe(0xffffffffffffffffn);
  });
  it("hex suffix and 0x", () => {
    expect(ok("1Ah", 8)).toBe(0x1an);
    expect(ok("0FFh", 8)).toBe(0xffn);
    expect(ok("0ffH", 16)).toBe(0xffn);
    expect(ok("0x1A", 8)).toBe(0x1an);
    expect(ok("0X1a", 8)).toBe(0x1an);
    expect(ok("0xFFFFFFFFFFFFFFFF", 64)).toBe(0xffffffffffffffffn);
  });
  it("binary", () => {
    expect(ok("101b", 8)).toBe(5n);
    expect(ok("0b101", 8)).toBe(5n);
    expect(ok("1B", 8)).toBe(1n);
  });
  it("octal", () => {
    expect(ok("17o", 8)).toBe(15n);
    expect(ok("17q", 8)).toBe(15n);
    expect(ok("17O", 8)).toBe(15n);
  });
  it("ambiguity: 0Bh is hex 11, 1bh is hex 27, 101b binary", () => {
    expect(ok("0Bh", 8)).toBe(11n);
    expect(ok("1bh", 8)).toBe(27n);
    expect(ok("101b", 8)).toBe(5n);
    expect(ok("0b1h", 8)).toBe(0xb1n);
  });
  it("identifier-like hex without leading digit is rejected", () => {
    expect(parseValue("ABh", 8).ok).toBe(false);
    expect(parseValue("FFh", 8).ok).toBe(false);
    expect(parseValue("A", 8).ok).toBe(false);
  });
  it("char literals", () => {
    expect(ok("'A'", 8)).toBe(0x41n);
    expect(ok("'AB'", 16)).toBe(0x4142n);
    expect(ok('"AB"', 16)).toBe(0x4142n);
    expect(ok("'AB'", 8)).toBe(0x42n);
    expect(ok("'A'+1", 8)).toBe(0x42n);
    expect(parseValue("''", 8).ok).toBe(false);
    expect(parseValue("'A", 8).ok).toBe(false);
  });
  it("rejects garbage", () => {
    for (const t of [
      "",
      "  ",
      "12g",
      "0x",
      "0xZZ",
      "19b",
      "89o",
      "1 2",
      "$",
      "5 +",
      "(1",
      "1)",
      "*2",
    ]) {
      expect(parseValue(t, 16).ok, t).toBe(false);
    }
  });
});

describe("parseValue expressions", () => {
  it("arithmetic and precedence", () => {
    expect(ok("1+2*3", 16)).toBe(7n);
    expect(ok("(1+2)*3", 16)).toBe(9n);
    expect(ok("10-3-2", 16)).toBe(5n);
    expect(ok("17/5", 16)).toBe(3n);
    expect(ok("17%5", 16)).toBe(2n);
    expect(ok("-(2+3)", 8)).toBe(0xfbn);
    expect(ok("--5", 8)).toBe(5n);
    expect(ok("-5/2", 8)).toBe(maskBits(-2n, 8));
  });
  it("bitwise", () => {
    expect(ok("0F0h & 3Ch", 8)).toBe(0x30n);
    expect(ok("0F0h | 0Fh", 8)).toBe(0xffn);
    expect(ok("0FFh ^ 0Fh", 8)).toBe(0xf0n);
    expect(ok("~0", 8)).toBe(0xffn);
    expect(ok("~0", 32)).toBe(0xffffffffn);
    expect(ok("1<<4", 8)).toBe(16n);
    expect(ok("0x80>>3", 8)).toBe(16n);
    expect(ok("1<<8", 8)).toBe(0n);
    expect(ok("1<<63", 64)).toBe(1n << 63n);
  });
  it("bitwise precedence: shift > & > ^ > |", () => {
    expect(ok("1|2&3", 8)).toBe(1n | (2n & 3n));
    expect(ok("1^3&2", 8)).toBe(1n ^ (3n & 2n));
    expect(ok("1+1<<2", 8)).toBe(8n);
  });
  it("wraps result to width", () => {
    expect(ok("255+1", 8)).toBe(0n);
    expect(ok("65535*65535", 16)).toBe(maskBits(65535n * 65535n, 16));
    expect(ok("0xFFFFFFFFFFFFFFFF+1", 64)).toBe(0n);
  });
  it("division by zero is an error", () => {
    expect(parseValue("1/0", 8).ok).toBe(false);
    expect(parseValue("1%0", 8).ok).toBe(false);
  });
  it("returns an error message", () => {
    const r = parseValue("xyz", 8);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("xyz");
  });
  it("round-trips formatted values", () => {
    for (const bits of [8, 16, 32, 64]) {
      const v = (1n << BigInt(bits)) - 3n;
      expect(ok(`${formatValue(v, bits, "hex")}h`.replace(/^/, "0"), bits)).toBe(v);
      expect(ok(`${formatValue(v, bits, "bin")}b`, bits)).toBe(v);
      expect(ok(`${formatValue(v, bits, "oct")}o`, bits)).toBe(v);
      expect(ok(formatValue(v, bits, "sdec"), bits)).toBe(v);
      expect(ok(formatValue(v, bits, "udec"), bits)).toBe(v);
    }
  });
});

describe("6502 literals", () => {
  it("parses $hex and %binary", () => {
    expect(ok("$1F", 16)).toBe(0x1fn);
    expect(ok("$ff + 1", 16)).toBe(0x100n);
    expect(ok("%1010", 8)).toBe(10n);
    expect(ok("-%1", 8)).toBe(0xffn);
    expect(ok("%11 | $10", 8)).toBe(0x13n);
  });
  it("keeps % as modulo after an operand", () => {
    expect(ok("10 % 3", 8)).toBe(1n);
    expect(ok("10 %11", 8)).toBe(10n);
    expect(ok("(7) %2", 8)).toBe(1n);
  });
  it("rejects a lone $ or %", () => {
    expect(parseValue("$", 8).ok).toBe(false);
    expect(parseValue("%", 8).ok).toBe(false);
    expect(parseValue("$G1", 8).ok).toBe(false);
    expect(parseValue("%12", 8).ok).toBe(false);
  });
});
