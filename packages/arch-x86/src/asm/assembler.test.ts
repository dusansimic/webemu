import type { AssembledProgram } from "@webemu/emu-core";
import { describe, expect, it } from "vitest";
import { x86Templates } from "../templates";
import { x86EmuDialect } from "./dialect";
import { asm, code, errors } from "./test-utils";

const noErrors = (p: AssembledProgram) => expect(errors(p)).toEqual([]);

/** Every byte of every chunk must be inside exactly one source map entry. */
function expectFullCoverage(p: AssembledProgram) {
  const covered = new Map<number, number>();
  for (const e of p.sourceMap)
    for (let i = 0; i < e.len; i++) covered.set(e.addr + i, (covered.get(e.addr + i) ?? 0) + 1);
  for (const c of p.chunks)
    for (let i = 0; i < c.bytes.length; i++)
      expect(covered.get(c.loadAddr + i), `byte at ${(c.loadAddr + i).toString(16)}`).toBe(1);
  expect(covered.size).toBe(p.chunks.reduce((n, c) => n + c.bytes.length, 0));
}

describe("dialect descriptor", () => {
  it("exposes id, name, extension, syntax and templates", () => {
    expect(x86EmuDialect.id).toBe("emu8086");
    expect(x86EmuDialect.name).toBe("emu8086 / MASM");
    expect(x86EmuDialect.fileExtension).toBe(".asm");
    expect(x86EmuDialect.syntax.caseInsensitive).toBe(true);
    expect(x86EmuDialect.syntax.lineComment).toEqual([";"]);
    expect(x86EmuDialect.syntax.mnemonics).toEqual(
      expect.arrayContaining(["MOV", "JNAE", "XLATB", "RETF"]),
    );
    expect(x86EmuDialect.syntax.registers).toEqual(expect.arrayContaining(["AX", "AL", "DS"]));
    expect(x86EmuDialect.syntax.directives).toEqual(
      expect.arrayContaining(["DB", "ORG", "PROC", "MACRO"]),
    );
    expect(x86EmuDialect.syntax.keywords).toEqual(expect.arrayContaining(["PTR", "OFFSET", "DUP"]));
    for (const re of x86EmuDialect.syntax.numberPatterns)
      expect(() => new RegExp(re)).not.toThrow();
    expect(x86EmuDialect.templates.map((t) => t.id)).toEqual(["com", "bin", "boot", "exe"]);
  });

  it("assembles every template without diagnostics and with full source-map coverage", () => {
    for (const t of x86Templates) {
      const p = asm(t.source);
      expect(p.diagnostics, t.id).toEqual([]);
      expect(p.chunks.length).toBeGreaterThan(0);
      expectFullCoverage(p);
    }
  });
});

describe("output formats", () => {
  it("COM: org 100h, all segments loadSegment, IP=100h, SP=FFFEh", () => {
    const p = asm("#MAKE_COM#\norg 100h\nmov ax, 1\nret\n");
    noErrors(p);
    expect(p.diagnostics).toEqual([]);
    expect(p.format).toBe("com");
    expect(p.chunks).toEqual([{ loadAddr: 0x7100, bytes: Uint8Array.of(0xb8, 1, 0, 0xc3) }]);
    expect(p.entry.pc).toBe(0x7100);
    expect(p.entry.regs).toEqual({
      CS: 0x700n,
      DS: 0x700n,
      ES: 0x700n,
      SS: 0x700n,
      IP: 0x100n,
      SP: 0xfffen,
    });
    expect(p.metadata).toMatchObject({ loadSegment: 0x700, outputFormat: "com" });
  });

  it("COM is the default and `#make_com#` is case-insensitive", () => {
    expect(asm("org 100h\nnop").format).toBe("com");
    expect(asm("#make_com#\norg 100h\nnop").format).toBe("com");
  });

  it("honours options.loadSegment", () => {
    const p = asm("org 100h\nnop", { loadSegment: 0x2000 });
    expect(p.chunks[0]?.loadAddr).toBe(0x20100);
    expect(p.entry.regs?.CS).toBe(0x2000n);
    expect(p.entry.pc).toBe(0x20100);
  });

  it("COM without ORG warns and starts at offset 0", () => {
    const p = asm("start: jmp start\n");
    expect(p.diagnostics.map((d) => d.severity)).toEqual(["warning"]);
    expect(p.chunks[0]?.loadAddr).toBe(0x7000);
    expect(p.entry.regs?.IP).toBe(0n);
    expect(code(p)).toBe("ebfe");
  });

  it("BOOT: segment 0, ORG 7C00h, CS=DS=ES=SS=0, IP=SP=7C00h", () => {
    const p = asm("#MAKE_BOOT#\nstart: jmp start\n");
    noErrors(p);
    expect(p.format).toBe("boot");
    expect(p.chunks).toEqual([{ loadAddr: 0x7c00, bytes: Uint8Array.of(0xeb, 0xfe) }]);
    expect(p.entry.pc).toBe(0x7c00);
    expect(p.entry.regs).toEqual({ CS: 0n, DS: 0n, ES: 0n, SS: 0n, IP: 0x7c00n, SP: 0x7c00n });
    expect(p.metadata).toMatchObject({ loadSegment: 0 });
  });

  it("BOOT warns above 512 bytes", () => {
    const p = asm("#MAKE_BOOT#\ndb 600 dup (0)\n");
    expect(p.diagnostics).toEqual([
      expect.objectContaining({
        severity: "warning",
        message: expect.stringContaining("600 bytes"),
      }),
    ]);
  });

  it("BIN: header directives set load address and registers", () => {
    const p = asm(
      "#MAKE_BIN#\n#LOAD_SEGMENT=0500h#\n#LOAD_OFFSET=0010h#\n#CS=0600h#\n#IP=0002h#\n#DS=0123h#\n#AX=1234h#\n#SP=0F00h#\nnop\nhlt\n",
    );
    noErrors(p);
    expect(p.diagnostics).toEqual([]);
    expect(p.format).toBe("bin");
    expect(p.chunks).toEqual([{ loadAddr: 0x5010, bytes: Uint8Array.of(0x90, 0xf4) }]);
    expect(p.entry.regs).toMatchObject({
      CS: 0x600n,
      IP: 2n,
      DS: 0x123n,
      ES: 0x500n,
      SS: 0x500n,
      AX: 0x1234n,
      SP: 0xf00n,
    });
    expect(p.entry.pc).toBe(0x6002);
    expect(p.metadata).toMatchObject({ loadSegment: 0x500 });
  });

  it("BIN defaults: CS=DS=ES=SS=loadSegment, IP=0", () => {
    const p = asm("#MAKE_BIN#\nnop\n");
    expect(p.entry.regs).toMatchObject({ CS: 0x700n, DS: 0x700n, ES: 0x700n, SS: 0x700n, IP: 0n });
    expect(p.entry.pc).toBe(0x7000);
  });

  it("warns about unknown and malformed header directives", () => {
    const p = asm("#MAKE_BIN#\n#FOO=1#\n#AX=#\n#CS=zzz#\nnop\n");
    expect(p.diagnostics.map((d) => `${d.severity}:${d.line}`)).toEqual([
      "warning:2",
      "error:3",
      "error:4",
    ]);
  });

  it("EXE: segments laid out sequentially, entry from END label, SS:SP from STACK", () => {
    const p = asm(
      [
        "data segment",
        " msg db 'hi$'",
        "data ends",
        "stack segment stack",
        " dw 64 dup (?)",
        "stack ends",
        "code segment",
        " assume cs:code, ds:data, ss:stack",
        "start: mov ax, data",
        " mov ds, ax",
        " mov ax, 4C00h",
        " int 21h",
        "code ends",
        "end start",
      ].join("\n"),
    );
    noErrors(p);
    expect(p.diagnostics).toEqual([]);
    expect(p.format).toBe("exe");
    // PSP at 0700, first segment at 0710; paragraphs: data(3 bytes)=1, stack(128)=8
    const sym = (n: string) => p.symbols.find((s) => s.name === n);
    expect(sym("data")).toMatchObject({ kind: "segment", value: 0x710n, addr: 0x7100 });
    expect(sym("stack")).toMatchObject({ value: 0x711n });
    expect(sym("code")).toMatchObject({ value: 0x719n });
    expect(sym("start")).toMatchObject({ kind: "label", addr: 0x7190 });
    expect(p.entry.regs).toMatchObject({
      CS: 0x719n,
      IP: 0n,
      SS: 0x711n,
      SP: 128n,
      DS: 0x700n,
      ES: 0x700n,
    });
    expect(p.entry.pc).toBe(0x7190);
    // `mov ax, data` encodes the segment value
    expect(code(p)).toContain("b81007");
    expectFullCoverage(p);
  });

  it("EXE without STACK or END label warns", () => {
    const p = asm("#MAKE_EXE#\nnop\n");
    expect(p.diagnostics.map((d) => d.message)).toEqual([
      'EXE program has no "END label": execution starts at the first byte emitted',
      "EXE program has no STACK segment: using SS=PSP segment, SP=FFFEh",
    ]);
  });

  it("SEGMENT/ENDS without #MAKE# selects EXE; simplified directives work", () => {
    const p = asm(
      ".model small\n.stack 100h\n.data\nmsg db 'x'\n.code\nmain proc\n .startup\n mov dx, offset msg\n .exit\nmain endp\nend main\n",
    );
    noErrors(p);
    expect(p.format).toBe("exe");
    expect(p.entry.regs).toMatchObject({ SP: 0x100n });
    expect(code(p).endsWith("b8004ccd21")).toBe(true);
    expectFullCoverage(p);
  });

  it("far procs: RET becomes RETF and CALL becomes a far call", () => {
    const p = asm(
      "seg1 segment\nstart: call far_p\n ret\nfar_p proc far\n ret\nfar_p endp\nseg1 ends\nend start\n",
    );
    noErrors(p);
    // call far_p -> 9A off seg ; ret (near, outside proc) ; retf
    expect(code(p)).toBe("9a06001007c3cb");
  });
});

describe("forward references and multi-pass layout", () => {
  it("uses short jumps in range and near jumps out of range, converging", () => {
    const p = asm(
      [
        "org 100h",
        "jmp far_lbl",
        "db 127 dup (0)",
        "far_lbl:",
        "jmp far2",
        "db 128 dup (0)",
        "far2:",
      ].join("\n"),
    );
    noErrors(p);
    expect(code(p).slice(0, 4)).toBe("eb7f");
    expect(code(p).slice(258, 264)).toBe("e98000");
    expect(p.metadata?.passes).toBeGreaterThanOrEqual(2);
  });

  it("converges when a later short jump sits between a jump and its target", () => {
    const build = (pad: number) =>
      asm(
        [
          "org 100h",
          "jmp tail",
          `db ${pad} dup (90h)`,
          "j2: jmp tail",
          "db 1 dup (90h)",
          "tail:",
        ].join("\n"),
      );
    // first jump skips pad + 2 (second jmp) + 1 bytes: 127 fits, 128 does not
    for (const [pad, first] of [
      [124, 0xeb],
      [125, 0xe9],
    ] as const) {
      const p = build(pad);
      noErrors(p);
      expect(Buffer.from(code(p), "hex")[0]).toBe(first);
    }
  });

  it("resolves forward references to variables, constants and EQU chains", () => {
    const p = asm(
      [
        "org 100h",
        "mov ax, word ptr later",
        "mov bx, k2",
        "k1 equ k2 + 1",
        "k2 equ 5",
        "later dw 7",
      ].join("\n"),
    );
    noErrors(p);
    expect(code(p)).toBe("a10601bb05000700");
  });

  it("reports unresolved symbols only once the layout has converged", () => {
    const p = asm("org 100h\nmov ax, ghost\n");
    expect(errors(p).map((d) => d.message)).toEqual(['undefined symbol "ghost"']);
  });

  it("jcc auto-expansion is opt-in", () => {
    const src = "org 100h\nje away\ndb 200 dup (0)\naway:\n";
    expect(errors(asm(src))).toHaveLength(1);
    const p = asm(src, { expandJcc: true });
    noErrors(p);
    // JNE +3 ; JMP near away
    expect(code(p).slice(0, 10)).toBe("7503e9c800");
  });

  it("current-location symbol and ORG", () => {
    const p = asm("org 100h\nnop\nmov bx, $\nlen equ $-start\nstart:");
    noErrors(p);
    expect(code(p)).toBe("90bb0101");
  });
});

describe("data directives", () => {
  it("emits DB/DW/DD lists, strings, ? and nested DUP", () => {
    const p = asm(
      [
        "org 100h",
        "a db 1, 'AB', 0Dh",
        "b dw 1234h, -1",
        "c dd 12345678h",
        "d db 2 dup (1, 2 dup (3))",
        "e dw 3 dup (?)",
        "f db 2 dup (2 dup (2 dup (9)))",
      ].join("\n"),
    );
    noErrors(p);
    expect(code(p)).toBe(
      ["0141420d", "3412ffff", "78563412", "010303010303", "000000000000", "0909090909090909"].join(
        "",
      ),
    );
    const s = (n: string) => p.symbols.find((x) => x.name === n);
    expect(s("a")).toMatchObject({ kind: "var", elemBytes: 1, count: 4 });
    expect(s("b")).toMatchObject({ elemBytes: 2, count: 2 });
    expect(s("c")).toMatchObject({ elemBytes: 4, count: 1 });
    expect(s("d")).toMatchObject({ elemBytes: 1, count: 6 });
    expect(s("e")).toMatchObject({ elemBytes: 2, count: 3 });
    expect(s("f")).toMatchObject({ elemBytes: 1, count: 8 });
  });

  it("supports seg:off in DD and `label: db` as a variable", () => {
    const p = asm("org 100h\nfp dd 0F000h:0100h\nmsg: db 'x'\n");
    noErrors(p);
    expect(code(p)).toBe("000100f078");
    expect(p.symbols.find((x) => x.name === "msg")).toMatchObject({ kind: "var", count: 1 });
  });

  it("size operators on variables", () => {
    const p = asm(
      "org 100h\narr dw 10 dup (0)\nmov ax, length arr\nmov bx, size arr\nmov cx, type arr\nmov dx, lengthof arr\n",
    );
    noErrors(p);
    expect(code(p).slice(40)).toBe("b80a00bb1400b90200ba0a00");
  });
});

describe("symbols", () => {
  const p = asm(
    [
      "org 100h",
      "LIMIT equ 10",
      "ctr = 3",
      "ctr = ctr + 1",
      "start: mov ax, LIMIT",
      "Bytes db 5 dup (1)",
      "words dw 1, 2",
      "work proc near",
      " ret",
      "work endp",
    ].join("\n"),
  );

  it("records kind, address, value, elemBytes, count, file and line", () => {
    noErrors(p);
    const s = (n: string) => p.symbols.find((x) => x.name === n);
    expect(s("LIMIT")).toMatchObject({ kind: "const", value: 10n, file: "main.asm", line: 2 });
    expect(s("ctr")).toMatchObject({ kind: "const", value: 4n });
    expect(s("start")).toMatchObject({ kind: "label", addr: 0x7100, line: 5 });
    expect(s("Bytes")).toMatchObject({ kind: "var", addr: 0x7103, elemBytes: 1, count: 5 });
    expect(s("words")).toMatchObject({ kind: "var", addr: 0x7108, elemBytes: 2, count: 2 });
    expect(s("work")).toMatchObject({ kind: "proc", addr: 0x710c });
  });

  it("puts per-symbol segment and offset into metadata.symbolSegments", () => {
    expect(p.metadata?.symbolSegments).toMatchObject({
      start: { seg: 0x700, off: 0x100 },
      Bytes: { seg: 0x700, off: 0x103 },
      work: { seg: 0x700, off: 0x10c },
    });
  });

  it("labels are case-insensitive by default, case-sensitive on request", () => {
    const src = "org 100h\nStart: nop\njmp START\n";
    noErrors(asm(src));
    expect(errors(asm(src, { caseSensitive: true }))[0]?.message).toBe('undefined symbol "START"');
  });

  it("rejects reserved words as names", () => {
    expect(errors(asm("org 100h\nax: nop")).map((d) => d.message)).toEqual([
      '"ax" is a reserved word and cannot be used as a label or variable name',
    ]);
  });

  it("lists macros as symbols", () => {
    const q = asm("org 100h\nm macro\nnop\nendm\nm\n");
    expect(q.symbols.find((x) => x.name === "m")).toMatchObject({ kind: "macro", line: 2 });
  });
});

describe("macros and INCLUDE in the assembler", () => {
  it("expands parameters, assigns call-site lines and carries macroStack", () => {
    const p = asm(
      [
        "org 100h",
        "swap macro a, b",
        " xchg a, b",
        " nop",
        "endm",
        "start: swap ax, bx",
        "hlt",
      ].join("\n"),
    );
    noErrors(p);
    expect(code(p)).toBe("9390f4");
    const [x, n, h] = p.sourceMap;
    expect(x).toMatchObject({
      addr: 0x7100,
      len: 1,
      line: 6,
      macroStack: [{ file: "main.asm", line: 3 }],
    });
    expect(n).toMatchObject({ addr: 0x7101, line: 6, macroStack: [{ file: "main.asm", line: 4 }] });
    expect(h).toMatchObject({ addr: 0x7102, line: 7 });
    expect(h?.macroStack).toBeUndefined();
    expectFullCoverage(p);
  });

  it("LOCAL labels keep each expansion's labels apart (loops in macros)", () => {
    const p = asm(
      [
        "org 100h",
        "spin macro n",
        " local again",
        " mov cx, n",
        "again: loop again",
        "endm",
        "spin 3",
        "spin 5",
      ].join("\n"),
    );
    noErrors(p);
    expect(code(p)).toBe("b90300e2feb90500e2fe");
    expect(p.symbols.filter((s) => s.kind === "label")).toHaveLength(2);
  });

  it("nested macros: innermost definition line first", () => {
    const p = asm(
      [
        "org 100h",
        "inner macro v",
        " mov al, v",
        "endm",
        "outer macro w",
        " inner w",
        " nop",
        "endm",
        "outer 7",
      ].join("\n"),
    );
    noErrors(p);
    expect(p.sourceMap[0]).toMatchObject({
      line: 9,
      macroStack: [
        { file: "main.asm", line: 3 },
        { file: "main.asm", line: 6 },
      ],
    });
    expect(code(p)).toBe("b00790");
  });

  it("INCLUDE: positions, cycles and nested relative paths", () => {
    const p = asm({
      "main.asm": "org 100h\ninclude 'lib/util.inc'\nmain: call helper\nret\n",
      "lib/util.inc": "include 'consts.inc'\nhelper: mov al, VALUE\nret\n",
      "lib/consts.inc": "VALUE equ 42\n",
    });
    noErrors(p);
    expect(code(p)).toBe("b02ac3e8faffc3");
    expect(p.symbols.find((s) => s.name === "VALUE")).toMatchObject({
      file: "lib/consts.inc",
      line: 1,
    });
    expect(p.sourceMap.map((e) => `${e.file}:${e.line}`)).toEqual([
      "lib/util.inc:2",
      "lib/util.inc:3",
      "main.asm:3",
      "main.asm:4",
    ]);
    const cyc = asm({ "main.asm": "include 'a.inc'", "a.inc": "include 'main.asm'" });
    expect(errors(cyc)[0]?.message).toMatch(/circular INCLUDE/);
  });
});

describe("listing", () => {
  it("has one line per source line including data and byte-less lines", () => {
    const src = "; header\norg 100h\nstart:\n mov ax, 1\nmsg db 'hi'\n\nret\n";
    const p = asm(src);
    noErrors(p);
    const lines = src.split("\n");
    expect(p.listing).toHaveLength(lines.length);
    expect(p.listing.map((l) => l.line)).toEqual(lines.map((_, i) => i + 1));
    expect(p.listing.map((l) => l.text)).toEqual(lines);
    expect(p.listing[0]).toMatchObject({ bytes: new Uint8Array(0) });
    expect(p.listing[0]?.addr).toBeUndefined();
    expect(p.listing[2]).toMatchObject({ addr: 0x7100, bytes: new Uint8Array(0) }); // label line
    expect(p.listing[3]).toMatchObject({ addr: 0x7100, bytes: Uint8Array.of(0xb8, 1, 0) });
    expect(p.listing[4]).toMatchObject({ addr: 0x7103, bytes: Uint8Array.of(0x68, 0x69) });
  });
});

describe("listing code marker", () => {
  it("is present for instructions and absent for data and empty rows", () => {
    const src = [
      "; header", // 1
      "org 100h", // 2
      "start:", // 3
      " mov ax, 1", // 4
      "msg db 'hi'", // 5
      "w dw 1, 2", // 6
      " rep", // 7: prefix only
      " movsb", // 8
      "x: nop ; c", // 9
      " align 16", // 10
      "",
    ].join("\n");
    const p = asm(src);
    noErrors(p);
    const has = p.listing.map((l) => l.code !== undefined);
    expect(has).toEqual([false, false, false, true, false, false, true, true, true, true, false]);
    expect(p.listing[3]?.code).toEqual({ segment: 0x700 });
    expect(p.listing[5]?.code).toBeUndefined();
  });

  it("marks .STARTUP and .EXIT and uses the segment of the row in an EXE program", () => {
    const p = asm(
      ".model small\n.stack 100h\n.data\nmsg db 'x'\n.code\nmain proc\n .startup\n mov dx, offset msg\n .exit\nmain endp\nend main\n",
    );
    noErrors(p);
    const row = (t: string) => p.listing.find((l) => l.text.trim() === t);
    expect(row(".startup")?.code?.segment).toBeDefined();
    expect(row(".exit")?.code?.segment).toBe(row("mov dx, offset msg")?.code?.segment);
    expect(row("msg db 'x'")?.code).toBeUndefined();
    expect(row(".data")?.code).toBeUndefined();
    const sym = p.symbols.find((x) => x.name === "main");
    expect(row(".exit")?.code?.segment).toBe(Math.floor((sym?.addr ?? 0) / 16));
  });

  it("marks macro expansions that contain instructions", () => {
    const p = asm("org 100h\nm macro\n nop\nendm\n m\n db 1\n");
    noErrors(p);
    const expanded = p.listing.filter((l) => l.code !== undefined);
    expect(expanded.map((l) => [l.line, l.text.trim()])).toEqual([[3, "nop"]]);
    expect(expanded[0]?.code).toEqual({ segment: 0x700 });
    expect(p.listing.find((l) => l.text.trim() === "db 1")?.code).toBeUndefined();
  });

  it("does not change the emitted bytes", () => {
    const p = asm("org 100h\nmov ax, 1\nmsg db 'hi'\nrep movsb\n");
    expect(code(p)).toBe("b8010068 69f3a4".replace(" ", ""));
  });
});

describe("source map", () => {
  it("covers every emitted byte exactly once with correct columns", () => {
    const p = asm("org 100h\n  mov ax, 1 ; c\n  rep movsb\nmsg db 1, 2, 3\n");
    noErrors(p);
    expectFullCoverage(p);
    expect(p.sourceMap[0]).toMatchObject({ addr: 0x7100, len: 3, line: 2, colFrom: 2, colTo: 11 });
    expect(p.sourceMap[1]).toMatchObject({ len: 2, line: 3, colFrom: 2, colTo: 11 });
    expect(p.sourceMap[2]).toMatchObject({ len: 3, line: 4, colFrom: 0, colTo: 14 });
  });

  it("covers a large mixed program", () => {
    const body = x86Templates.map((t) => t.source).join("");
    expect(body.length).toBeGreaterThan(0);
    const p = asm(
      "org 100h\nm macro x\n mov ax, x\n mov bx, x\nendm\n" +
        "m 1\nlbl: jmp lbl\ndb 5 dup (1)\nes: rep movsw\nlock inc word ptr [bx]\n",
    );
    noErrors(p);
    expectFullCoverage(p);
  });
});

describe("misc syntax", () => {
  it("segment overrides, prefixes and standalone prefix lines", () => {
    const p = asm("org 100h\nes: mov al, [bx]\nmov al, es:[bx]\nmov al, [es:bx]\nrep\nmovsb\n");
    noErrors(p);
    expect(code(p)).toBe("268a07268a07268a07f3a4");
  });

  it("comments, case-insensitivity, label-only lines, END stops assembly", () => {
    const p = asm("ORG 100H\nStArT: MoV AX, 0Ah ; hi\nEND start\nthis is ignored\n");
    noErrors(p);
    expect(code(p)).toBe("b80a00");
  });

  it("procedure names, NAME/TITLE are accepted", () => {
    const p = asm("name demo\ntitle My Program\norg 100h\nmain proc\nret\nmain endp\n");
    noErrors(p);
    expect(code(p)).toBe("c3");
  });

  it("EQU/= constants, expressions with OFFSET/SEG/HIGH/LOW", () => {
    const p = asm(
      "org 100h\nk = 3\nv dw 0\nmov ax, offset v + k\nmov bl, low 1234h\nmov bh, high 1234h\nmov ax, seg v\n",
    );
    noErrors(p);
    expect(code(p)).toBe("0000b80301b334b712b80007");
  });

  it("memory operand forms with variables", () => {
    const p = asm(
      "org 100h\nv db 1\nw dw 2\nmov al, v[bx]\nmov ax, [w+2]\nmov ax, w[si+2]\nlea dx, w\n",
    );
    noErrors(p);
    expect(code(p)).toBe("0102008a870001a103018b8403018d160101");
  });

  it("MOVS/CMPS/SCAS/LODS/STOS with operands pick the size from the operands", () => {
    const p = asm("org 100h\nv db 1\nw dw 2\nmovs v, v\nstos w\nlods byte ptr [si]\n");
    noErrors(p);
    expect(code(p)).toBe("010200a4abac");
  });
});

describe("performance", () => {
  // ~160 ms on a dev laptop; shared CI runners are several times slower and noisier.
  const boundMs = process.env.CI ? 3000 : 1000;
  it(`assembles a 5000-line file in well under 200 ms (generous bound: ${boundMs} ms)`, () => {
    const lines = ["org 100h", "start:"];
    for (let i = 0; i < 1000; i++) {
      lines.push(`l${i}: mov ax, ${i}`);
      lines.push(`  add ax, bx`);
      lines.push(`  cmp ax, word ptr [bx+si+${i % 100}]`);
      lines.push(`  jne l${Math.min(i + 1, 999)}`);
      lines.push(`v${i} db ${i % 200}, 'x' ; data`);
    }
    expect(lines.length).toBeGreaterThanOrEqual(5000);
    const src = lines.join("\n");
    asm(src); // warm up
    const t0 = performance.now();
    const p = asm(src);
    const ms = performance.now() - t0;
    noErrors(p);
    expect(ms).toBeLessThan(boundMs);
    console.log(`assembled ${lines.length} lines in ${ms.toFixed(1)} ms`);
  });
});

describe("far control flow and misc directives", () => {
  it("FAR PTR label and seg:off forms", () => {
    const p = asm(
      [
        "a segment",
        "l1: nop",
        "a ends",
        "b segment",
        "start: jmp far ptr l1",
        " call far ptr l1",
        " jmp 1234h:5678h",
        "b ends",
        "end start",
      ].join("\n"),
    );
    expect(errors(p)).toEqual([]);
    // a=0710, b=0711
    expect(code(p)).toBe("90ea00001007" + "9a00001007" + "ea78563412");
  });

  it("near jumps to a label in another segment are rejected", () => {
    const p = asm("a segment\nl1: nop\na ends\nb segment\nstart: jmp l1\nb ends\nend start\n");
    expect(errors(p).map((d) => d.message)).toEqual([
      'target "l1" is in a different segment; use a FAR jump/call (JMP FAR PTR l1)',
    ]);
  });

  it("LABEL, ALIGN, EVEN, REPT and IRP", () => {
    const p = asm(
      [
        "org 100h",
        "db 1",
        "even",
        "w label word",
        " dw 5",
        "rept 2",
        " nop",
        "endm",
        "irp r, <ax, bx>",
        " push r",
        "endm",
        "db 1",
        "align 4",
      ].join("\n"),
    );
    expect(errors(p)).toEqual([]);
    // db 1 | even pad | dw 5 | 2 x nop | push ax, push bx | db 1 | align 4 pad (3 nops)
    expect(code(p)).toBe("0190050090905053" + "01909090");
    expect(p.symbols.find((s) => s.name === "w")).toMatchObject({ kind: "var", elemBytes: 2 });
  });

  it("SEGMENT AT is accepted and does not consume space", () => {
    const p = asm(
      "vid segment at 0B800h\nvid ends\ncode segment\nstart: mov ax, vid\ncode ends\nend start\n",
    );
    expect(errors(p)).toEqual([]);
    expect(code(p)).toBe("b800b8");
  });
});
