import { describe, expect, it } from "vitest";
import { DiagnosticSink } from "./diagnostics";
import { defaultLexerConfig } from "./lexer";
import { type PreLine, preprocess, splitArgs } from "./macro";
import { VirtualFs } from "./source";

function run(files: Record<string, string>, entry = "main.asm") {
  const sink = new DiagnosticSink();
  const r = preprocess(
    new VirtualFs(files),
    entry,
    { lexer: defaultLexerConfig, caseSensitive: false },
    sink,
  );
  return { ...r, diags: sink.items };
}
const code = (lines: PreLine[]) => lines.filter((l) => !l.kind).map((l) => l.text.trim());

describe("splitArgs", () => {
  it("splits at top-level commas only", () => {
    expect(splitArgs(" 1, [bx+2], 'a,b', (3,4)")).toEqual(["1", "[bx+2]", "'a,b'", "(3,4)"]);
  });
  it("treats <...> as one literal argument", () => {
    expect(splitArgs("<mov ax, 1>, 2")).toEqual(["mov ax, 1", "2"]);
  });
});

describe("INCLUDE", () => {
  it("inlines files with their own file/line positions", () => {
    const r = run({ "main.asm": "nop\ninclude 'lib/a.inc'\nhlt", "lib/a.inc": "inc ax\ninc bx" });
    expect(r.diags).toEqual([]);
    expect(r.lines.map((l) => [l.file, l.line, l.kind ?? ""])).toEqual([
      ["main.asm", 1, ""],
      ["main.asm", 2, "include"],
      ["lib/a.inc", 1, ""],
      ["lib/a.inc", 2, ""],
      ["main.asm", 3, ""],
    ]);
  });

  it("resolves nested includes relative to the including file", () => {
    const r = run({
      "main.asm": "include lib/a.inc",
      "lib/a.inc": 'include "b.inc"',
      "lib/b.inc": "nop",
    });
    expect(r.diags).toEqual([]);
    expect(code(r.lines)).toEqual(["nop"]);
  });

  it("detects include cycles", () => {
    const r = run({ "main.asm": "include 'a.inc'", "a.inc": "include 'main.asm'" });
    expect(r.diags.map((d) => d.message)).toEqual([
      "circular INCLUDE: main.asm -> a.inc -> main.asm",
    ]);
    expect(r.diags[0]).toMatchObject({ file: "a.inc", line: 1 });
  });

  it("reports missing files at the name column", () => {
    const r = run({ "main.asm": "  include 'nope.inc'" });
    expect(r.diags).toEqual([
      expect.objectContaining({
        severity: "error",
        line: 1,
        col: 10,
        message: 'cannot find include file "nope.inc"',
      }),
    ]);
  });
});

describe("macros", () => {
  const defs = (body: string) => `swap MACRO a, b\n${body}\nENDM\n`;

  it("substitutes parameters and records call site + definition lines", () => {
    const r = run({
      "main.asm": `${defs("  xchg a, b\n  nop")}start:\n  swap ax, bx\n  hlt`,
    });
    expect(r.diags).toEqual([]);
    expect(code(r.lines)).toEqual(["start:", "xchg ax, bx", "nop", "hlt"]);
    const expanded = r.lines.filter((l) => l.macroStack);
    expect(expanded).toHaveLength(2);
    expect(expanded[0]).toMatchObject({
      file: "main.asm",
      line: 2,
      origin: { file: "main.asm", line: 6, macro: "swap" },
      macroStack: [{ file: "main.asm", line: 2 }],
    });
    expect(expanded[1]?.macroStack).toEqual([{ file: "main.asm", line: 3 }]);
    // call line and definition are listing-only markers
    expect(r.lines.filter((l) => l.kind === "macro-call")).toHaveLength(1);
    expect(r.lines.filter((l) => l.kind === "macro-def")).toHaveLength(4);
    expect(r.macros).toEqual([{ name: "swap", params: ["a", "b"], file: "main.asm", line: 1 }]);
  });

  it("supports `MACRO name params` and definitions after use", () => {
    const r = run({ "main.asm": "twice 5\nMACRO twice x\n db x\n db x\nENDM" });
    expect(r.diags).toEqual([]);
    expect(code(r.lines)).toEqual(["db 5", "db 5"]);
  });

  it("makes LOCAL labels unique per expansion", () => {
    const r = run({
      "main.asm": "wait MACRO\nLOCAL again\nagain: dec cx\njnz again\nENDM\nwait\nwait",
    });
    const c = code(r.lines);
    expect(c).toHaveLength(4);
    const l1 = /^(\?\?again_\d+):/.exec(c[0] as string)?.[1];
    const l2 = /^(\?\?again_\d+):/.exec(c[2] as string)?.[1];
    expect(l1).toBeTruthy();
    expect(l2).toBeTruthy();
    expect(l1).not.toBe(l2);
    expect(c[1]).toBe(`jnz ${l1}`);
    expect(c[3]).toBe(`jnz ${l2}`);
  });

  it("expands nested macros with an innermost-first macroStack", () => {
    const r = run({
      "main.asm": [
        "inner MACRO v", // 1
        "  mov al, v", // 2
        "ENDM", // 3
        "outer MACRO w", // 4
        "  inner w+1", // 5
        "  nop", // 6
        "ENDM", // 7
        "outer 7", // 8
      ].join("\n"),
    });
    expect(r.diags).toEqual([]);
    const body = r.lines.filter((l) => l.macroStack && !l.kind);
    expect(body.map((l) => l.text.trim())).toEqual(["mov al, 7+1", "nop"]);
    expect(body[0]?.macroStack).toEqual([
      { file: "main.asm", line: 2 },
      { file: "main.asm", line: 5 },
    ]);
    expect(body[0]?.origin).toMatchObject({ line: 8, macro: "outer" });
    expect(body[1]?.macroStack).toEqual([{ file: "main.asm", line: 6 }]);
  });

  it("does not substitute inside identifiers or comments, but supports &", () => {
    const r = run({
      "main.asm": "m MACRO p\n  mov ax, p ; p stays\n  mov pp, 'p'\n  lab&p: nop\nENDM\nm 3",
    });
    expect(code(r.lines)).toEqual(["mov ax, 3 ; p stays", "mov pp, 'p'", "lab3: nop"]);
  });

  it("is case-insensitive for names and parameters", () => {
    const r = run({ "main.asm": "Put MACRO V\n db v\nENDM\nPUT 9" });
    expect(code(r.lines)).toEqual(["db 9"]);
  });

  it("reports unterminated macros, duplicate names, too many args, runaway recursion", () => {
    expect(run({ "main.asm": "m MACRO\nnop" }).diags[0]?.message).toBe(
      'MACRO "m" has no matching ENDM',
    );
    expect(run({ "main.asm": "m MACRO\nENDM\nm MACRO\nENDM" }).diags.map((d) => d.message)).toEqual(
      ['macro "m" is already defined'],
    );
    expect(run({ "main.asm": "m MACRO a\nENDM\nm 1, 2" }).diags[0]?.message).toBe(
      'macro "m" takes 1 argument(s), 2 given',
    );
    const rec = run({ "main.asm": "r MACRO\n r\nENDM\nr" });
    expect(rec.diags.some((d) => d.message.includes("nested too deeply"))).toBe(true);
    expect(run({ "main.asm": "ENDM" }).diags[0]?.message).toBe("ENDM without matching MACRO/REPT");
  });

  it("expands REPT and IRP", () => {
    const r = run({ "main.asm": "REPT 3\n nop\nENDM\nIRP x, <1,2>\n db x\nENDM" });
    expect(r.diags).toEqual([]);
    expect(code(r.lines)).toEqual(["nop", "nop", "nop", "db 1", "db 2"]);
  });
});

describe("keyword configuration", () => {
  const ca65 = {
    lexer: { ...defaultLexerConfig, identStartExtra: "@." },
    caseSensitive: true,
    keywords: {
      macro: [".macro"],
      endm: [".endmacro"],
      local: [".local"],
      include: [".include"],
      nameBeforeMacro: false,
    },
  };
  it("expands .macro/.local/.endmacro and .include without rewriting the source", () => {
    const sink = new DiagnosticSink();
    const r = preprocess(
      new VirtualFs({
        "main.s":
          '.include "lib.s"\n.macro twice v\n.local again\nagain: nop\n lda v\n.endmacro\n twice 5',
        "lib.s": "inc a",
      }),
      "main.s",
      ca65,
      sink,
    );
    expect(sink.items).toEqual([]);
    expect(code(r.lines)).toEqual(["inc a", "??again_0001: nop", "lda 5"]);
    expect(r.lines.find((l) => l.kind === "macro-def")?.text).toBe(".macro twice v");
    expect(r.macros.map((m) => [m.name, m.params])).toEqual([["twice", ["v"]]]);
  });
  it("ignores the default MASM words when overridden", () => {
    const sink = new DiagnosticSink();
    const r = preprocess(
      new VirtualFs({ "main.s": "foo MACRO\nENDM\n" }),
      "main.s",
      { ...ca65, caseSensitive: false },
      sink,
    );
    expect(r.macros).toEqual([]);
  });
  it("keeps the MASM defaults when no keywords are given", () => {
    const r = run({ "main.asm": "m MACRO a\n mov ax, a\nENDM\n m 1" });
    expect(code(r.lines)).toEqual(["mov ax, 1"]);
  });
});
