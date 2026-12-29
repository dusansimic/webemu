import { getIndentUnit } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { type DecorationSet, EditorView } from "@codemirror/view";
import { toy8Dialect } from "@webemu/emu-core/testing";
import { describe, expect, test } from "vitest";
import { SourceMapIndex } from "@/lib/sourcemap";
import { buildEditorInfo } from "./CodeEditor";
import {
  createCompletionSource,
  EMPTY_INFO,
  editorInfoField,
  setEditorInfo,
  tabSizeCompartment,
  tabSizeExtension,
} from "./extensions";
import { tokenizeLine } from "./syntax";

const desc = toy8Dialect.syntax;

describe("syntax tokenizer", () => {
  test("label, mnemonic, number, comment", () => {
    expect(tokenizeLine(desc, "start: lda 0x48 ; load")).toEqual([
      { text: "start", type: "labelName" },
      { text: ":", type: null },
      { text: "lda", type: "keyword" },
      { text: "0x48", type: "number" },
      { text: "; load", type: "comment" },
    ]);
  });
  test("case-insensitive, hex suffix, decimal, directive, string", () => {
    const toks = tokenizeLine(desc, "  DB 1Fh, 12, 'hi'");
    expect(toks.filter((t) => t.type).map((t) => [t.text, t.type])).toEqual([
      ["DB", "meta"],
      ["1Fh", "number"],
      ["12", "number"],
      ["'hi'", "string"],
    ]);
    expect(tokenizeLine(desc, "LDA 1")[0]?.type).toBe("keyword");
  });
  test("unknown identifiers are plain variables; registers use their own token", () => {
    expect(tokenizeLine(desc, "jmp loop")[1]).toEqual({ text: "loop", type: "variableName" });
    const withRegs = { ...desc, registers: ["ax"], keywords: ["ptr"], operators: ["+"] };
    const t = tokenizeLine(withRegs, "mov AX, ptr +");
    expect(t.map((x) => x.type)).toEqual([
      "variableName", // mov is not a toy8 mnemonic
      "variableName.special",
      null,
      "atom",
      "operator",
    ]);
  });
  test("a word that merely starts with digits is not a number", () => {
    expect(tokenizeLine(desc, "12abc")[0]?.type).not.toBe("number");
  });
});

describe("completion source", () => {
  test("offers mnemonics, directives and program symbols", async () => {
    const src = createCompletionSource(desc, () => [
      { name: "loop", kind: "label", elemBytes: 1, count: 1, file: "m", line: 1 },
    ]);
    const { EditorState } = await import("@codemirror/state");
    const { CompletionContext } = await import("@codemirror/autocomplete");
    const state = EditorState.create({ doc: "  lo" });
    const res = src(new CompletionContext(state, 4, false)) as {
      options: readonly { label: string }[];
    };
    const labels = res.options.map((o) => o.label);
    expect(labels).toEqual(expect.arrayContaining(["loop", "LDA", "ORG"]));
  });
});

describe("editor info (gutters + highlights)", () => {
  const index = new SourceMapIndex([
    { addr: 0x100, len: 2, file: "main.asm", line: 3, colFrom: 0, colTo: 1 },
    {
      addr: 0x102,
      len: 1,
      file: "main.asm",
      line: 4,
      colFrom: 0,
      colTo: 1,
      macroStack: [{ file: "main.asm", line: 8 }],
    },
    {
      addr: 0x103,
      len: 1,
      file: "inc.asm",
      line: 1,
      colFrom: 0,
      colTo: 1,
      macroStack: [{ file: "main.asm", line: 9 }],
    },
  ]);
  const base = { index, formatAddr: (a: number) => a.toString(16), breakpoints: [3] };
  test("addresses, breakpoints and the current line", () => {
    const info = buildEditorInfo({ ...base, file: "main.asm", pc: 0x100 });
    expect(info.addresses.get(3)).toBe("100");
    expect(info.addresses.get(4)).toBe("102");
    expect(info.current).toBe(3);
    expect(info.breakpoints.has(3)).toBe(true);
    expect([...info.macroLines].sort()).toEqual([8, 9]);
  });
  test("macro expansion highlights the call site as secondary", () => {
    const info = buildEditorInfo({ ...base, file: "main.asm", pc: 0x102 });
    expect(info.current).toBe(4);
    expect([...info.secondary]).toEqual([8]);
  });
  test("pc inside another file maps to the call site in this file", () => {
    expect(buildEditorInfo({ ...base, file: "main.asm", pc: 0x103 }).current).toBe(9);
    expect(buildEditorInfo({ ...base, file: "inc.asm", pc: 0x103 }).current).toBe(1);
  });
  test("no pc → no current line", () => {
    expect(buildEditorInfo({ ...base, file: "main.asm", pc: undefined }).current).toBeNull();
  });
});

describe("tab size", () => {
  test("configures tab width and indent unit, and reconfigures live", () => {
    const state = EditorState.create({ extensions: [tabSizeCompartment.of(tabSizeExtension(8))] });
    expect(state.tabSize).toBe(8);
    expect(getIndentUnit(state)).toBe(8);
    const next = state.update({
      effects: tabSizeCompartment.reconfigure(tabSizeExtension(4)),
    }).state;
    expect(next.tabSize).toBe(4);
  });
});

describe("line highlights", () => {
  test("stay inside the document when text is deleted", () => {
    const starts = (state: EditorState) =>
      state.facet(EditorView.decorations).flatMap((set) => {
        const out: number[] = [];
        (set as DecorationSet).between(0, 1e9, (from) => void out.push(from));
        return out;
      });
    let state = EditorState.create({ doc: "one\ntwo\nthree", extensions: editorInfoField });
    const info = { ...EMPTY_INFO, current: 3, macroLines: new Set([2]) };
    state = state.update({ effects: setEditorInfo.of(info) }).state;
    expect(starts(state)).toEqual([4, 8]);
    // one line is left
    state = state.update({ changes: { from: 1, to: 9 } }).state;
    expect(starts(state)).toEqual([]);
  });
});
