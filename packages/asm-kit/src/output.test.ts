import { describe, expect, it } from "vitest";
import { OutputBuilder } from "./output";

const info = (line: number) => ({ file: "a.asm", line, colFrom: 1, colTo: 4 });

describe("OutputBuilder", () => {
  it("merges contiguous emits into one chunk", () => {
    const o = new OutputBuilder();
    o.emit(0x100, [1, 2], info(1));
    o.emit(0x102, [3], info(2));
    expect(o.chunkList).toEqual([{ loadAddr: 0x100, bytes: Uint8Array.from([1, 2, 3]) }]);
  });

  it("starts a new chunk on a gap", () => {
    const o = new OutputBuilder();
    o.emit(0x100, [1], info(1));
    o.emit(0x200, [2], info(2));
    expect(o.chunkList.map((c) => c.loadAddr)).toEqual([0x100, 0x200]);
  });

  it("masks values to bytes and ignores empty emits", () => {
    const o = new OutputBuilder();
    o.emit(0, [], info(1));
    o.emit(0, [0x1ff, -1], info(2));
    expect(o.sourceMap).toHaveLength(1);
    expect([...(o.chunkList[0]?.bytes ?? [])]).toEqual([0xff, 0xff]);
  });

  it("grows the buffer beyond its initial size", () => {
    const o = new OutputBuilder();
    const big = Array.from({ length: 1000 }, (_, i) => i & 0xff);
    o.emit(0, big, info(1));
    o.emit(1000, big, info(2));
    const bytes = o.chunkList[0]?.bytes;
    expect(bytes?.length).toBe(2000);
    expect(bytes?.[1999]).toBe(999 & 0xff);
  });

  it("records source map entries and macro stacks", () => {
    const o = new OutputBuilder();
    o.emit(5, [9, 9], { ...info(3), macroStack: [{ file: "m.asm", line: 7 }] });
    o.emit(7, [1], { ...info(4), macroStack: [] });
    expect(o.sourceMap[0]).toMatchObject({ addr: 5, len: 2, line: 3 });
    expect(o.sourceMap[0]?.macroStack).toEqual([{ file: "m.asm", line: 7 }]);
    expect(o.sourceMap[1]?.macroStack).toBeUndefined();
  });

  it("builds listing lines with bytes, address and hint", () => {
    const o = new OutputBuilder();
    o.beginLine("a.asm", 1, "mov ax, 1");
    o.emit(0x10, [0xb8, 1, 0], info(1));
    o.endLine();
    o.beginLine("a.asm", 2, "label:");
    o.endLine(0x13);
    o.beginLine("a.asm", 3, "; comment");
    o.endLine();
    expect(o.listing[0]).toMatchObject({ addr: 0x10, line: 1, text: "mov ax, 1" });
    expect([...(o.listing[0]?.bytes ?? [])]).toEqual([0xb8, 1, 0]);
    expect(o.listing[1]?.addr).toBe(0x13);
    expect(o.listing[1]?.bytes.length).toBe(0);
    expect(o.listing[2]?.addr).toBeUndefined();
  });

  it("endLine without beginLine is a no-op", () => {
    const o = new OutputBuilder();
    o.endLine(1);
    expect(o.listing).toEqual([]);
  });

  it("marks only the lines that emitted code", () => {
    const o = new OutputBuilder();
    o.beginLine("a.asm", 1, "mov ax, 1");
    o.emit(0x100, [1, 2], { ...info(1), code: { segment: 0x70 } });
    o.endLine();
    o.beginLine("a.asm", 2, "db 1");
    o.emit(0x102, [1], info(2));
    o.endLine();
    o.beginLine("a.asm", 3, "lbl:");
    o.endLine(0x103);
    expect(o.listing.map((l) => l.code)).toEqual([{ segment: 0x70 }, undefined, undefined]);
    expect(o.listing[1]).not.toHaveProperty("code");
  });
});
