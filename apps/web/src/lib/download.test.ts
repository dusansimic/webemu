import { x86EmuDialect } from "@webemu/arch-x86";
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, test } from "vitest";
import { baseName, binaryArtifacts, sanitizeFileName, zipProject } from "./download";

describe("sanitizeFileName", () => {
  test("strips invalid chars and trims", () => {
    expect(sanitizeFileName('  a/b\\c:d*e?f"g<h>i|j\u0001 ')).toBe("abcdefghij");
  });
  test("caps at 64", () => {
    expect(sanitizeFileName("x".repeat(100))).toHaveLength(64);
  });
  test("empty", () => {
    expect(sanitizeFileName("///")).toBe("");
  });
});

describe("baseName", () => {
  test("entry stem", () => {
    expect(baseName("main.asm", "Proj")).toBe("main");
    expect(baseName("src/prog.v2.asm", "Proj")).toBe("prog.v2");
  });
  test("falls back to project name then program", () => {
    expect(baseName("", "My Proj")).toBe("My Proj");
    expect(baseName("", "***")).toBe("program");
  });
});

describe("zipProject", () => {
  test("round-trips nested paths", () => {
    const files = { "main.asm": "mov ax, 1\n", "lib/util.inc": "; ünï\n", "a/b/c.txt": "" };
    const out = unzipSync(zipProject(files));
    expect(Object.keys(out).sort()).toEqual(Object.keys(files).sort());
    for (const [k, v] of Object.entries(files)) expect(strFromU8(out[k] as Uint8Array)).toBe(v);
  });
});

describe("binaryArtifacts", () => {
  test("x86 COM program yields a .com image", () => {
    const program = x86EmuDialect.assemble({
      files: { "main.asm": "org 100h\nmov ax, 4C00h\nint 21h\n" },
      entry: "main.asm",
    });
    expect(program.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const arts = binaryArtifacts(program);
    const com = arts.find((a) => a.ext === "com");
    expect(com).toBeDefined();
    expect(Array.from(com?.bytes ?? [])).toEqual([0xb8, 0x00, 0x4c, 0xcd, 0x21]);
  });
  test("unknown arch yields none", () => {
    expect(binaryArtifacts({ arch: "nope", dialect: "x", format: "bin" } as never)).toEqual([]);
  });
});
