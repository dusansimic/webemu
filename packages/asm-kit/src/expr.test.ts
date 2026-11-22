import { describe, expect, it } from "vitest";
import { type EvalEnv, ExprEvalError, evalExpr, masmExprConfig, parseExprAll } from "./expr";
import { defaultLexerConfig, tokenize } from "./lexer";

const syms: Record<string, bigint> = { a: 10n, b: 3n };
const env: EvalEnv = {
  lookup: (n) => syms[n.toLowerCase()],
  location: () => 0x100n,
  unary: (op, arg, ev) => (op === "HIGH" ? (ev(arg) >> 8n) & 0xffn : undefined),
};
const cfg = { ...masmExprConfig, prefixOps: [...masmExprConfig.prefixOps, "HIGH"] };

function ev(text: string): bigint {
  const t = tokenize(text, defaultLexerConfig).tokens;
  return evalExpr(parseExprAll(t, 0, t.length - 1, cfg), env);
}

describe("expressions", () => {
  it("respects precedence", () => {
    expect(ev("2+3*4")).toBe(14n);
    expect(ev("(2+3)*4")).toBe(20n);
    expect(ev("1 shl 4 + 1")).toBe(17n); // shl binds like *: (1 shl 4) + 1
    expect(ev("10 mod 4 * 2")).toBe(4n);
    expect(ev("6 or 1 and 3")).toBe(7n);
    expect(ev("5 xor 1 or 8")).toBe(12n);
  });

  it("handles unary operators", () => {
    expect(ev("-a")).toBe(-10n);
    expect(ev("- - 3")).toBe(3n);
    expect(ev("not 0")).toBe(-1n);
    expect(ev("not 0 and 0ffh")).toBe(255n);
    expect(ev("+5")).toBe(5n);
  });

  it("supports comparisons returning -1/0", () => {
    expect(ev("a gt b")).toBe(-1n);
    expect(ev("a lt b")).toBe(0n);
    expect(ev("a eq 10")).toBe(-1n);
    expect(ev("a ne 10")).toBe(0n);
    expect(ev("a ge 10")).toBe(-1n);
    expect(ev("a le 9")).toBe(0n);
  });

  it("evaluates symbols, $ and dialect prefix operators", () => {
    expect(ev("a+b")).toBe(13n);
    expect(ev("$+2")).toBe(0x102n);
    expect(ev("high 1234h")).toBe(0x12n);
    expect(ev("high 1234h + 1")).toBe(0x13n);
  });

  it("works on bigints beyond 64 bits", () => {
    expect(ev("1 shl 100")).toBe(1n << 100n);
  });

  it("reports undefined symbols with the symbol name", () => {
    try {
      ev("zz + 1");
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ExprEvalError);
      expect((e as ExprEvalError).undefinedSym).toBe("zz");
      expect((e as ExprEvalError).col).toBe(0);
    }
  });

  it("reports math and syntax errors", () => {
    expect(() => ev("1/0")).toThrow("division by zero");
    expect(() => ev("(1")).toThrow('missing ")"');
    expect(() => ev("1 +")).toThrow("expression expected");
    expect(() => ev("1 2")).toThrow('unexpected "2"');
  });
});
