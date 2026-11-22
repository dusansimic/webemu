import { describe, expect, it, vi } from "vitest";
import { BasicBus } from "./bus";
import { FlatMemory, PagedMemory } from "./memory";
import type { Device } from "./types";

describe("memories", () => {
  it("FlatMemory read/write/ranges", () => {
    const m = new FlatMemory(16);
    m.write8(3, 0xab);
    expect(m.read8(3)).toBe(0xab);
    m.writeRange(4, Uint8Array.of(1, 2, 3));
    expect([...m.readRange(3, 5)]).toEqual([0xab, 1, 2, 3, 0]);
    expect(m.read8(100)).toBe(0);
    m.write8(100, 1);
    expect([...m.readRange(14, 4)]).toEqual([0, 0, 0, 0]);
    expect([...m.readRange(-1, 3)]).toEqual([0, 0, 0]);
  });
  it("PagedMemory is sparse and zero-defaulted", () => {
    const m = new PagedMemory(48);
    expect(m.size).toBe(2 ** 48);
    expect(m.read8(2 ** 40)).toBe(0);
    expect(m.allocatedPages).toBe(0);
    m.write8(0, 0);
    expect(m.allocatedPages).toBe(0);
    m.write8(2 ** 40 + 5, 7);
    expect(m.allocatedPages).toBe(1);
    expect(m.read8(2 ** 40 + 5)).toBe(7);
    m.writeRange(4094, Uint8Array.of(1, 2, 3, 4));
    expect(m.allocatedPages).toBe(3);
    expect([...m.readRange(4094, 4)]).toEqual([1, 2, 3, 4]);
    expect(m.read8(2 ** 48)).toBe(0);
  });
});

const mkBus = (endianness: "little" | "big" = "little", addressBits = 16) =>
  new BasicBus(new FlatMemory(2 ** addressBits), { endianness, addressBits });

describe("BasicBus", () => {
  it("little endian multi-byte", () => {
    const b = mkBus("little");
    b.write32(0, 0x11223344);
    expect([...b.readBytes(0, 4)]).toEqual([0x44, 0x33, 0x22, 0x11]);
    expect(b.read16(0)).toBe(0x3344);
    expect(b.read32(0)).toBe(0x11223344);
    b.write16(10, 0xbeef);
    expect(b.read8(10)).toBe(0xef);
    expect(b.read16(10)).toBe(0xbeef);
  });
  it("big endian multi-byte", () => {
    const b = mkBus("big");
    b.write32(0, 0x11223344);
    expect([...b.readBytes(0, 4)]).toEqual([0x11, 0x22, 0x33, 0x44]);
    expect(b.read16(2)).toBe(0x3344);
    expect(b.read32(0)).toBe(0x11223344);
    b.write16(8, 0xbeef);
    expect(b.read8(8)).toBe(0xbe);
  });
  it("read32 is unsigned", () => {
    const b = mkBus();
    b.write32(0, 0xffffffff);
    expect(b.read32(0)).toBe(0xffffffff);
    b.write32(0, 0x80000000);
    expect(b.read32(0)).toBe(0x80000000);
  });
  it("wraps within the address space", () => {
    const b = mkBus("little", 16);
    b.write16(0xffff, 0x1234);
    expect(b.read8(0xffff)).toBe(0x34);
    expect(b.read8(0)).toBe(0x12);
    expect(b.read16(0xffff)).toBe(0x1234);
    expect(b.read8(0x10000)).toBe(0x12);
    expect(b.read8(-1)).toBe(0x34);
  });
  it("write8 masks the value", () => {
    const b = mkBus();
    b.write8(0, 0x1ff);
    expect(b.read8(0)).toBe(0xff);
  });
  it("observer fires per byte with old value, including multi-byte writes", () => {
    const b = mkBus();
    b.write8(1, 0x55);
    const fn = vi.fn();
    b.setWriteObserver(fn);
    b.write8(1, 0x66);
    b.write16(0, 0xaabb);
    b.write32(4, 1);
    expect(fn.mock.calls).toEqual([
      [1, 0x55],
      [0, 0],
      [1, 0x66],
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
    ]);
    b.setWriteObserver(null);
    b.write8(0, 1);
    expect(fn).toHaveBeenCalledTimes(7);
  });
  it("observer sees wrapped address", () => {
    const b = mkBus();
    const fn = vi.fn();
    b.setWriteObserver(fn);
    b.write16(0xffff, 1);
    expect(fn.mock.calls.map((c) => c[0])).toEqual([0xffff, 0]);
  });
  it("io devices: single, list, range, open bus", () => {
    const b = mkBus();
    const seen: unknown[] = [];
    const dev: Device = {
      id: "d",
      name: "d",
      kind: "t",
      reset() {},
      ioIn: (port, bits) => port + bits,
      ioOut: (port, bits, v) => void seen.push([port, bits, v]),
    };
    b.mapIo(dev, 0x10);
    b.mapIo(dev, [0x20, 0x22]);
    b.mapIo(dev, { from: 0x30, to: 0x32 });
    expect(b.ioIn(0x10, 8)).toBe(0x18);
    expect(b.ioIn(0x22, 16)).toBe(0x32);
    expect(b.ioIn(0x31, 8)).toBe(0x39);
    expect(b.ioIn(0x21, 8)).toBe(0xff);
    expect(b.ioIn(0x99, 16)).toBe(0xffff);
    expect(b.ioIn(0x99, 32)).toBe(0xffffffff);
    b.ioOut(0x10, 8, 0x1ff);
    b.ioOut(0x77, 8, 1);
    expect(seen).toEqual([[0x10, 8, 0xff]]);
  });
  it("mmio takes priority over memory and skips the observer", () => {
    const b = mkBus();
    b.write8(0x100, 9);
    const store = new Map<number, number>();
    const dev: Device = {
      id: "m",
      name: "m",
      kind: "t",
      reset() {},
      mmioRead: (o) => store.get(o) ?? 0xee,
      mmioWrite: (o, v) => void store.set(o, v),
    };
    b.mapMmio(dev, 0x100, 4);
    const obs = vi.fn();
    b.setWriteObserver(obs);
    expect(b.read8(0x100)).toBe(0xee);
    b.write16(0x101, 0x1234);
    expect(store.get(1)).toBe(0x34);
    expect(store.get(2)).toBe(0x12);
    expect(b.read16(0x101)).toBe(0x1234);
    expect(obs).not.toHaveBeenCalled();
    expect(b.read8(0x104)).toBe(0);
    b.write8(0x104, 5);
    expect(obs).toHaveBeenCalledWith(0x104, 0);
    expect(b.memory.read8(0x100)).toBe(9);
  });
  it("PagedMemory works behind the bus with 32-bit space", () => {
    const b = new BasicBus(new PagedMemory(32), { endianness: "little", addressBits: 32 });
    b.write32(0xfffffffe, 0xdeadbeef);
    expect(b.read32(0xfffffffe)).toBe(0xdeadbeef);
    expect(b.read8(0)).toBe(0xad);
  });
});

describe("BasicBus peek", () => {
  it("peeks memory and MMIO without side effects", () => {
    const b = mkBus();
    let reads = 0;
    const withPeek = {
      id: "p",
      name: "p",
      kind: "t",
      reset() {},
      mmioRead() {
        reads++;
        return 0x11;
      },
      mmioPeek: () => 0x22,
    };
    const noPeek = { id: "n", name: "n", kind: "t", reset() {}, mmioRead: () => 0x33 };
    b.mapMmio(withPeek, 0x100, 1);
    b.mapMmio(noPeek, 0x101, 1);
    b.write8(0x102, 0x44);
    expect([...b.peekBytes(0x100, 3)]).toEqual([0x22, 0xff, 0x44]);
    expect(reads).toBe(0);
    expect(b.read8(0x100)).toBe(0x11);
    expect(reads).toBe(1);
  });
});
