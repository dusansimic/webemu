import { describe, expect, it } from "vitest";
import { x86EmuDialect } from "../asm";
import { x86Samples } from "./index";

describe("x86 samples", () => {
  it("has unique ids and metadata", () => {
    expect(x86Samples.length).toBeGreaterThanOrEqual(8);
    expect(new Set(x86Samples.map((s) => s.id)).size).toBe(x86Samples.length);
    for (const s of x86Samples) {
      expect(s.title).not.toBe("");
      expect(s.description).not.toBe("");
    }
  });

  for (const s of x86Samples) {
    it(`${s.id} assembles without errors or warnings as ${s.format}`, () => {
      const r = x86EmuDialect.assemble({ files: { "main.asm": s.source }, entry: "main.asm" });
      expect(r.diagnostics.filter((d) => d.severity !== "info")).toEqual([]);
      expect(r.format).toBe(s.format);
      expect(r.chunks.length).toBeGreaterThan(0);
    });
  }
});
