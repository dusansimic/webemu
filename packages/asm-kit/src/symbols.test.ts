import { describe, expect, it } from "vitest";
import { AsmError, DiagnosticSink } from "./diagnostics";
import { SymbolTable, type SymDef, toAsmSymbols } from "./symbols";

const sym = (name: string, over: Partial<SymDef> = {}): SymDef => ({
  name,
  kind: "label",
  value: 0n,
  elemBytes: 0,
  count: 1,
  file: "a.asm",
  line: 1,
  col: 1,
  ...over,
});

describe("SymbolTable", () => {
  it("is case-insensitive when asked", () => {
    const t = new SymbolTable(false);
    t.set(sym("Loop"));
    expect(t.has("LOOP")).toBe(true);
    expect(t.get("loop")?.name).toBe("Loop");
    expect(t.size).toBe(1);
  });

  it("is case-sensitive when asked", () => {
    const t = new SymbolTable(true);
    t.set(sym("Loop"));
    expect(t.has("loop")).toBe(false);
    t.set(sym("loop"));
    expect(t.size).toBe(2);
  });

  it("sameAs compares values, addresses and extra data", () => {
    const a = new SymbolTable(false);
    const b = new SymbolTable(false);
    a.set(sym("x", { addr: 4, value: 4n }));
    b.set(sym("x", { addr: 4, value: 4n }));
    expect(a.sameAs(b)).toBe(true);
    b.set(sym("x", { addr: 5, value: 4n }));
    expect(a.sameAs(b)).toBe(false);
    b.set(sym("x", { addr: 4, value: 4n, extra: { seg: 1 } }));
    expect(a.sameAs(b)).toBe(false);
    b.set(sym("x", { addr: 4, value: 4n }));
    b.set(sym("y"));
    expect(a.sameAs(b)).toBe(false);
  });

  it("toAsmSymbols keeps order and exposes value only for const and segment", () => {
    const t = new SymbolTable(false);
    t.set(sym("b", { kind: "const", value: 7n }));
    t.set(sym("a", { kind: "label", value: 9n, addr: 0x20 }));
    t.set(sym("s", { kind: "segment", value: 0x40n, addr: 0x400 }));
    const out = toAsmSymbols(t);
    expect(out.map((s) => s.name)).toEqual(["b", "a", "s"]);
    expect(out[0]?.value).toBe(7n);
    expect(out[1]?.value).toBeUndefined();
    expect(out[1]?.addr).toBe(0x20);
    expect(out[2]?.value).toBe(0x40n);
  });
});

describe("DiagnosticSink", () => {
  it("collects diagnostics and counts errors", () => {
    const s = new DiagnosticSink();
    s.error("a.asm", 1, 2, 5, "bad");
    s.warning("a.asm", 2, 1, undefined, "meh");
    expect(s.errorCount).toBe(1);
    expect(s.items[0]).toEqual({
      severity: "error",
      file: "a.asm",
      line: 1,
      col: 2,
      endCol: 5,
      message: "bad",
    });
    expect("endCol" in (s.items[1] ?? {})).toBe(false);
  });

  it("AsmError carries its column span", () => {
    const e = new AsmError("oops", 3, 6);
    expect(e).toBeInstanceOf(Error);
    expect([e.message, e.col, e.endCol]).toEqual(["oops", 3, 6]);
  });
});
