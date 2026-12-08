import { afterEach, describe, expect, test, vi } from "vitest";
import { readJson, readStorage, removeStorage, writeJson, writeStorage } from "./storage";

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("storage helpers", () => {
  test("string round trip and removal", () => {
    expect(readStorage("k")).toBeNull();
    writeStorage("k", "v");
    expect(readStorage("k")).toBe("v");
    removeStorage("k");
    expect(readStorage("k")).toBeNull();
  });

  test("json round trip", () => {
    writeJson("j", { a: [1, 2], b: "x" });
    expect(readJson("j")).toEqual({ a: [1, 2], b: "x" });
  });

  test("invalid json reads as undefined", () => {
    writeStorage("bad", "{nope");
    expect(readJson("bad")).toBeUndefined();
    expect(readJson("missing")).toBeUndefined();
  });

  test("never throws when storage is blocked", () => {
    const boom = () => {
      throw new Error("blocked");
    };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(boom);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(boom);
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(boom);
    expect(readStorage("k")).toBeNull();
    expect(() => writeStorage("k", "v")).not.toThrow();
    expect(() => removeStorage("k")).not.toThrow();
    expect(() => writeJson("k", 1)).not.toThrow();
  });

  test("unserialisable json is ignored", () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(() => writeJson("c", cyclic)).not.toThrow();
    expect(readStorage("c")).toBeNull();
  });
});
