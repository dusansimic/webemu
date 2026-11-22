import { describe, expect, it } from "vitest";
import { flatAddressModel, segmentedAddressModel } from "./address";

const regs: Record<string, bigint> = { SEGR: 0x700n, IDXR: 0x10n, OFFR: 0x100n };
const resolve = (id: string) => regs[id];
const seg = segmentedAddressModel({ shift: 4, segBits: 16, offBits: 16, addressBits: 20 });
const flat16 = flatAddressModel(16);
const flat32 = flatAddressModel(32);

describe("flat model", () => {
  it("formats padded hex", () => {
    expect(flat16.kind).toBe("flat");
    expect(flat16.format(0xc000)).toBe("C000");
    expect(flat16.format(0x1f)).toBe("001F");
    expect(flat32.format(0x401000)).toBe("00401000");
    expect(flatAddressModel(20).format(0x7100)).toBe("07100");
    expect(flat16.formatLogical).toBeUndefined();
  });
  it("parses numbers", () => {
    expect(flat16.parse("1234h", resolve)).toBe(0x1234);
    expect(flat16.parse("0x1234", resolve)).toBe(0x1234);
    expect(flat16.parse("c000", resolve)).toBe(0xc000);
    expect(flat16.parse("  FF ", resolve)).toBe(0xff);
    expect(flat32.parse("0x401000", resolve)).toBe(0x401000);
  });
  it("parses registers and sums", () => {
    expect(flat16.parse("SEGR", resolve)).toBe(0x700);
    expect(flat16.parse("SEGR+IDXR", resolve)).toBe(0x710);
    expect(flat16.parse("SEGR - 10h", resolve)).toBe(0x6f0);
    expect(flat16.parse("0x10+4", resolve)).toBe(0x14);
  });
  it("rejects bad input and range errors", () => {
    expect(flat16.parse("", resolve)).toMatchObject({ ok: false });
    expect(flat16.parse("zz", resolve)).toMatchObject({ ok: false });
    expect(flat16.parse("10000", resolve)).toMatchObject({ ok: false });
    expect(flat16.parse("0-1", resolve)).toMatchObject({ ok: false });
  });
});

describe("segmented model", () => {
  it("formats", () => {
    expect(seg.kind).toBe("segmented");
    expect(seg.format(0x7100)).toBe("07100");
    expect(seg.format(0x7100, { segment: 0x700 })).toBe("0700:0100");
    expect(seg.formatLogical?.(0x700, 0x100)).toBe("0700:0100");
    expect(seg.formatLogical?.(0xb800, 0)).toBe("B800:0000");
    expect(seg.toLinear?.(0xb800, 0)).toBe(0xb8000);
  });
  it("toLinear wraps at the address space", () => {
    expect(seg.toLinear?.(0xffff, 0x10)).toBe(0x0);
    expect(seg.toLinear?.(0xffff, 0xffff)).toBe(0xffef);
  });
  it("parses seg:off", () => {
    expect(seg.parse("0700:0100", resolve)).toBe(0x7100);
    expect(seg.parse("B800:0", resolve)).toBe(0xb8000);
    expect(seg.parse("0xB800:0x10", resolve)).toBe(0xb8010);
    expect(seg.parse("700h:100h", resolve)).toBe(0x7100);
  });
  it("parses register pairs and sums", () => {
    expect(seg.parse("SEGR:IDXR", resolve)).toBe(0x7010);
    expect(seg.parse("SEGR:OFFR+4", resolve)).toBe(0x7104);
    expect(seg.parse("SEGR:IDXR-1", resolve)).toBe(0x700f);
  });
  it("offset wraps to offBits", () => {
    expect(seg.parse("0:FFFF+2", resolve)).toBe(1);
  });
  it("parses linear", () => {
    expect(seg.parse("7100h", resolve)).toBe(0x7100);
    expect(seg.parse("0xFFFFF", resolve)).toBe(0xfffff);
  });
  it("rejects bad input", () => {
    expect(seg.parse("100000", resolve)).toMatchObject({ ok: false });
    expect(seg.parse("10000:0", resolve)).toMatchObject({ ok: false });
    expect(seg.parse("0700:", resolve)).toMatchObject({ ok: false });
    expect(seg.parse("QQ:1", resolve)).toMatchObject({ ok: false });
  });
  it("parse(format) round trip", () => {
    const text = seg.format(0x7100, { segment: 0x700 });
    expect(seg.parse(text, resolve)).toBe(0x7100);
  });
});

describe("$ hex addresses", () => {
  it("flat model accepts $hex and sums", () => {
    expect(flat16.parse("$1F", resolve)).toBe(0x1f);
    expect(flat16.parse("$0100+$ff", resolve)).toBe(0x1ff);
    expect(flat16.parse("0x1F", resolve)).toBe(0x1f);
    expect(flat16.parse("1Fh", resolve)).toBe(0x1f);
    expect(flat16.parse("1F", resolve)).toBe(0x1f);
    expect(flat16.parse("$", resolve)).toMatchObject({ ok: false });
    expect(flat16.parse("$zz", resolve)).toMatchObject({ ok: false });
  });
  it("segmented model accepts $hex", () => {
    expect(seg.parse("$700:$10", resolve)).toBe(0x7010);
    expect(seg.parse("$1F", resolve)).toBe(0x1f);
  });
});
