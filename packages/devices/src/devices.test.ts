import { BasicBus, FlatMemory } from "@webemu/emu-core";
import { describe, expect, it } from "vitest";
import {
  createDefaultDevices,
  DeviceSet,
  LedBar,
  SEVEN_SEG_HEX_FONT,
  SevenSeg,
  Switches,
} from "./index";

function rig() {
  const bus = new BasicBus(new FlatMemory(0x1000), { endianness: "little", addressBits: 16 });
  const set = new DeviceSet(createDefaultDevices());
  set.mapAll(bus);
  return { bus, set };
}

describe("led-bar", () => {
  it("word OUT sets 16 LEDs and IN reads them back", () => {
    const { bus, set } = rig();
    bus.ioOut(0x10, 16, 0xa5c3);
    expect(bus.ioIn(0x10, 16)).toBe(0xa5c3);
    expect(set.views().find((v) => v.id === "led-bar")?.view).toEqual({
      kind: "led-bar",
      leds: 16,
      value: 0xa5c3,
      port: 0x10,
    });
  });

  it("byte ports address the low and high halves", () => {
    const { bus } = rig();
    bus.ioOut(0x10, 8, 0x12);
    bus.ioOut(0x11, 8, 0x34);
    expect(bus.ioIn(0x10, 16)).toBe(0x3412);
    expect(bus.ioIn(0x11, 8)).toBe(0x34);
    bus.ioOut(0x10, 8, 0xff);
    expect(bus.ioIn(0x10, 16)).toBe(0x34ff);
  });

  it("supports a custom port and resets to dark", () => {
    const led = new LedBar("x", "X", 0x80);
    led.ioOut(0x80, 16, 1);
    expect(led.getView().value).toBe(1);
    led.reset();
    expect(led.getView().value).toBe(0);
  });
});

describe("seven-seg", () => {
  it("has one byte port per digit; a word write fills two digits", () => {
    const { bus } = rig();
    bus.ioOut(0x23, 8, SEVEN_SEG_HEX_FONT[7] as number);
    bus.ioOut(0x20, 16, 0x065b);
    const d = new SevenSeg();
    expect(d.getView().digits).toEqual([0, 0, 0, 0]);
    expect(bus.ioIn(0x20, 8)).toBe(0x5b);
    expect(bus.ioIn(0x21, 8)).toBe(0x06);
    expect(bus.ioIn(0x23, 8)).toBe(0x07);
  });

  it("ignores writes outside its digits", () => {
    const { bus, set } = rig();
    bus.ioOut(0x23, 16, 0xffff); // digit 3 + (nonexistent digit 4)
    const seg = set.views().find((v) => v.id === "seven-seg")?.view as unknown as {
      digits: number[];
    };
    expect(seg.digits).toEqual([0, 0, 0, 0xff]);
  });
});

describe("switches", () => {
  it("reads the host-set value on port 30h and ignores writes", () => {
    const { bus, set } = rig();
    expect(bus.ioIn(0x30, 8)).toBe(0);
    expect(set.setInput("switches", 0x1a5)).toBe(true); // masked to 8 bits
    expect(bus.ioIn(0x30, 8)).toBe(0xa5);
    bus.ioOut(0x30, 8, 0);
    expect(bus.ioIn(0x30, 8)).toBe(0xa5);
    expect(set.setInput("nope", 1)).toBe(false);
    expect(set.setInput("led-bar", 1)).toBe(false);
  });

  it("keeps its positions across reset (they are physical)", () => {
    const s = new Switches();
    s.setInput(3);
    s.reset();
    expect(s.getView().value).toBe(3);
  });
});

describe("DeviceSet state", () => {
  it("returns the identical snapshot object until a device changes", () => {
    const { bus, set } = rig();
    const a = set.saveState();
    expect(set.saveState()).toBe(a);
    bus.ioOut(0x10, 16, 5);
    const b = set.saveState();
    expect(b).not.toBe(a);
    expect(set.saveState()).toBe(b);
    bus.ioOut(0x10, 16, 5); // same value: no change
    expect(set.saveState()).toBe(b);
  });

  it("restores older snapshots", () => {
    const { bus, set } = rig();
    bus.ioOut(0x10, 16, 1);
    set.setInput("switches", 7);
    const before = set.saveState();
    bus.ioOut(0x10, 16, 2);
    bus.ioOut(0x22, 8, 9);
    set.setInput("switches", 8);
    set.restoreState(before);
    expect(bus.ioIn(0x10, 16)).toBe(1);
    expect(bus.ioIn(0x22, 8)).toBe(0);
    expect(bus.ioIn(0x30, 8)).toBe(7);
    expect(set.saveState()).toBe(before);
  });

  it("views are JSON-serializable", () => {
    const { set } = rig();
    expect(() => JSON.stringify(set.views())).not.toThrow();
    expect(set.views().map((v) => v.view.kind)).toEqual(["led-bar", "seven-seg", "switches"]);
  });
});
