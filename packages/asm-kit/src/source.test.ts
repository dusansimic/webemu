import { describe, expect, it } from "vitest";
import { normalizePath, splitLines, VirtualFs } from "./source";

describe("VirtualFs", () => {
  const fs = new VirtualFs({
    "main.asm": "",
    "lib/util.inc": "",
    "lib/deep/x.inc": "",
    "Common.INC": "",
  });

  it("normalizes paths", () => {
    expect(normalizePath("./a//b/../c\\d")).toBe("a/c/d");
  });

  it("resolves includes relative to the including file, then the root", () => {
    expect(fs.resolve("main.asm", "lib/util.inc")).toBe("lib/util.inc");
    expect(fs.resolve("lib/util.inc", "deep/x.inc")).toBe("lib/deep/x.inc");
    expect(fs.resolve("lib/util.inc", "lib/util.inc")).toBe("lib/util.inc");
    expect(fs.resolve("lib/deep/x.inc", "../util.inc")).toBe("lib/util.inc");
  });

  it("falls back to case-insensitive matches", () => {
    expect(fs.resolve("main.asm", "common.inc")).toBe("Common.INC");
    expect(fs.resolve("main.asm", "missing.inc")).toBeUndefined();
  });

  it("splits lines of any ending", () => {
    expect(splitLines("a\r\nb\nc\rd")).toEqual(["a", "b", "c", "d"]);
  });
});
