import { describe, expect, it } from "vitest";
import { commentStart, defaultLexerConfig, stripComment, tokenize } from "./lexer";

const cfg = defaultLexerConfig;
const kinds = (s: string) => tokenize(s, cfg).tokens.map((t) => `${t.kind}:${t.text}`);

describe("tokenize", () => {
  it("positions tokens with 0-based columns", () => {
    const r = tokenize("  mov ax, 1Ah ; c", cfg);
    expect(r.tokens.map((t) => [t.text, t.col, t.endCol])).toEqual([
      ["mov", 2, 5],
      ["ax", 6, 8],
      [",", 8, 9],
      ["1Ah", 10, 13],
      ["", 14, 14],
    ]);
    expect(r.commentCol).toBe(14);
  });

  it("parses number formats", () => {
    const vals = ["1Ah", "0x1A", "101b", "17o", "17q", "42", "42d", "0FFh"].map(
      (w) => tokenize(w, cfg).tokens[0]?.value,
    );
    expect(vals).toEqual([26n, 26n, 5n, 15n, 15n, 42n, 42n, 255n]);
  });

  it("reports invalid numbers", () => {
    const r = tokenize("mov ax, 12xyz", cfg);
    expect(r.error).toEqual({ message: 'invalid number "12xyz"', col: 8, endCol: 13 });
  });

  it("handles strings, doubled delimiters and comment chars inside strings", () => {
    const r = tokenize(`db 'it''s ; x', "q"`, cfg);
    const strs = r.tokens.filter((t) => t.kind === "str");
    expect(strs.map((t) => t.str)).toEqual(["it's ; x", "q"]);
    expect(r.commentCol).toBe(-1);
    expect(tokenize("'A'", cfg).tokens[0]?.value).toBe(65n);
    expect(tokenize("'AB'", cfg).tokens[0]?.value).toBe(0x4142n);
  });

  it("flags unterminated strings", () => {
    expect(tokenize("db 'abc", cfg).error?.message).toBe("unterminated string literal");
  });

  it("lexes the location symbol and multi-char punctuation", () => {
    expect(kinds("$+3")).toEqual(["ident:$", "punct:+", "num:3", "end:"]);
    expect(kinds("a<<2")).toEqual(["ident:a", "punct:<<", "num:2", "end:"]);
    expect(kinds("a$b")).toEqual(["ident:a$b", "end:"]);
  });

  it("separates a lone ? from ?? identifiers", () => {
    expect(kinds("db ?")).toEqual(["ident:db", "punct:?", "end:"]);
    expect(kinds("??x_0001:")).toEqual(["ident:??x_0001", "punct::", "end:"]);
  });

  it("is configurable (comment chars, case)", () => {
    const c = { ...cfg, commentChars: ["#", "//"].map((s) => s[0] as string) };
    expect(stripComment("a # b", c)).toBe("a ");
    expect(commentStart("'#' #", c)).toBe(4);
  });
});

describe("numberPrefixes", () => {
  const c = {
    ...defaultLexerConfig,
    locationSymbol: undefined,
    identExtra: "?",
    numberPrefixes: [
      { prefix: "$", radix: 16 as const },
      { prefix: "%", radix: 2 as const },
    ],
  };
  it("lexes $hex and %bin as number tokens", () => {
    const r = tokenize("lda #$1F,x %1010 $a_b", c);
    expect(r.error).toBeUndefined();
    const nums = r.tokens.filter((t) => t.kind === "num");
    expect(nums.map((t) => [t.text, t.value, t.col])).toEqual([
      ["$1F", 31n, 5],
      ["%1010", 10n, 11],
      ["$a_b", 0xabn, 17],
    ]);
  });
  it("reports malformed prefixed numbers", () => {
    expect(tokenize("lda $", c).error?.message).toMatch(/hex number after "\$"/);
    expect(tokenize("lda $xyz", c).error?.message).toMatch(/hex/);
    expect(tokenize("lda %102", c).error?.message).toMatch(/binary/);
  });
  it("keeps `$` as the location symbol when it stands alone and is configured so", () => {
    const k = { ...c, locationSymbol: "$" };
    expect(tokenize("jmp $", k).tokens.map((t) => t.kind)).toEqual(["ident", "ident", "end"]);
    expect(tokenize("jmp $10", k).tokens[1]).toMatchObject({ kind: "num", value: 16n });
  });
});
