import type { AssembledProgram } from "@webemu/emu-core";
import { describe, expect, test } from "vitest";
import { computeDownloads } from "./downloads";

const prog = (errors = 0): AssembledProgram => ({
  arch: "x",
  dialect: "y",
  format: "com",
  chunks: [],
  entry: { pc: 0 },
  sourceMap: [],
  symbols: [],
  listing: [],
  diagnostics: Array.from({ length: errors }, () => ({
    severity: "error" as const,
    file: "main.asm",
    line: 1,
    col: 0,
    message: "bad",
  })),
});
const base = { stale: false, assembling: false, activeFile: "main.asm", files: { "main.asm": "" } };

describe("computeDownloads", () => {
  test("no program", () => {
    const d = computeDownloads({ ...base, program: null });
    expect(d).toMatchObject({ source: true, zip: true, binary: false, listing: false });
    expect(d.reason).toBe("Assemble first");
  });
  test("stale", () => {
    const d = computeDownloads({ ...base, program: prog(), stale: true });
    expect(d.binary).toBe(false);
    expect(d.reason).toBe("Source changed — re-assemble");
  });
  test("assembling", () => {
    const d = computeDownloads({ ...base, program: prog(), assembling: true });
    expect(d.binary).toBe(false);
    expect(d.reason).toMatch(/Assembling/);
  });
  test("errors", () => {
    const d = computeDownloads({ ...base, program: prog(1) });
    expect(d.listing).toBe(false);
    expect(d.reason).toBe("Fix errors first");
  });
  test("ok", () => {
    const d = computeDownloads({ ...base, program: prog() });
    expect(d).toEqual({ source: true, zip: true, binary: true, listing: true });
  });
  test("source/zip gating", () => {
    const d = computeDownloads({ ...base, program: null, activeFile: "", files: {} });
    expect(d.source).toBe(false);
    expect(d.zip).toBe(false);
  });
});
