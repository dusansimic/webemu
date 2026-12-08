import { x86Arch } from "@webemu/arch-x86";
import { toy8Arch } from "@webemu/emu-core/testing";
import { describe, expect, test } from "vitest";
import { formatAddress, segmentFor } from "./address";

const regs = { CS: 0x1000n, DS: 0x2000n, SS: 0x3000n, ES: 0x4000n };

describe("segmentFor", () => {
  test("picks the register of the role", () => {
    expect(segmentFor(x86Arch, regs, "code")).toBe(0x1000);
    expect(segmentFor(x86Arch, regs, "stack")).toBe(0x3000);
    expect(segmentFor(x86Arch, regs, "extra")).toBe(0x4000);
  });
  test("undefined for flat archs, missing regs or missing register", () => {
    expect(segmentFor(toy8Arch, regs, "data")).toBeUndefined();
    expect(segmentFor(x86Arch, undefined, "data")).toBeUndefined();
    expect(segmentFor(x86Arch, { CS: 1n }, "data")).toBeUndefined();
  });
});

describe("formatAddress", () => {
  test("shows SEG:OFF inside the role's window", () => {
    expect(formatAddress(x86Arch, 0x20010, regs, "data")).toBe("2000:0010");
    expect(formatAddress(x86Arch, 0x10005, regs, "code")).toBe("1000:0005");
  });
  test("falls back to the linear address outside the window", () => {
    expect(formatAddress(x86Arch, 0x00500, regs, "data")).toBe("00500");
    expect(formatAddress(x86Arch, 0x20000 + 0x10000, regs, "data")).toBe("30000");
  });
  test("linear without registers", () => {
    expect(formatAddress(x86Arch, 0x20010)).toBe("20010");
  });
});
