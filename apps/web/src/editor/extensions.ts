import {
  autocompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
  closeBrackets,
  completionKeymap,
} from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { bracketMatching, indentOnInput, indentUnit } from "@codemirror/language";
import { type Diagnostic as CmDiagnostic, lintGutter } from "@codemirror/lint";
import { highlightSelectionMatches, searchKeymap } from "@codemirror/search";
import {
  Compartment,
  EditorState,
  type Extension,
  RangeSetBuilder,
  StateEffect,
  StateField,
} from "@codemirror/state";
import {
  Decoration,
  drawSelection,
  EditorView,
  GutterMarker,
  gutter,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import type { AsmSymbol, Diagnostic, SyntaxDescriptor } from "@webemu/emu-core";
import { asmHighlightStyle, createAsmLanguage } from "./syntax";

// ───────────────────────────── editor decoration state ─────────────────────────

/** Everything the editor shows that comes from outside the document. */
export interface EditorInfo {
  /** Lines with a breakpoint (1-based). */
  breakpoints: ReadonlySet<number>;
  /** Formatted address per line that emitted bytes. */
  addresses: ReadonlyMap<number, string>;
  /** Line of the current instruction. */
  current: number | null;
  /** Macro call-site lines of the current instruction. */
  secondary: ReadonlySet<number>;
  /** Lines that call a macro (highlighted faintly). */
  macroLines: ReadonlySet<number>;
}

export const EMPTY_INFO: EditorInfo = {
  breakpoints: new Set(),
  addresses: new Map(),
  current: null,
  secondary: new Set(),
  macroLines: new Set(),
};

export const setEditorInfo = StateEffect.define<EditorInfo>();

const currentLine = Decoration.line({ class: "cm-current-instr" });
const secondaryLine = Decoration.line({ class: "cm-current-instr-site" });
const macroLine = Decoration.line({ class: "cm-macro-call" });

export const editorInfoField = StateField.define<EditorInfo>({
  create: () => EMPTY_INFO,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setEditorInfo)) return e.value;
    return value;
  },
  provide: (f) =>
    // Depends on "doc" too: positions built for the old text can lie past the end of the new
    // text, and CodeMirror then throws a RangeError.
    EditorView.decorations.compute([f, "doc"], (state) => {
      const info = state.field(f);
      const lines = new Map<number, Decoration>();
      for (const l of info.macroLines) lines.set(l, macroLine);
      for (const l of info.secondary) lines.set(l, secondaryLine);
      if (info.current !== null) lines.set(info.current, currentLine);
      const b = new RangeSetBuilder<Decoration>();
      for (const n of [...lines.keys()].sort((a, c) => a - c)) {
        if (n < 1 || n > state.doc.lines) continue;
        b.add(state.doc.line(n).from, state.doc.line(n).from, lines.get(n) as Decoration);
      }
      return b.finish();
    }),
});

const infoChanged = (u: {
  transactions: readonly { effects: readonly StateEffect<unknown>[] }[];
}) => u.transactions.some((tr) => tr.effects.some((e) => e.is(setEditorInfo)));

class BreakpointMarker extends GutterMarker {
  toDOM() {
    const el = document.createElement("span");
    el.className = "cm-bp-dot";
    return el;
  }
}
const BP = new BreakpointMarker();

class AddressMarker extends GutterMarker {
  constructor(readonly text: string) {
    super();
  }
  eq(other: AddressMarker) {
    return other.text === this.text;
  }
  toDOM() {
    return document.createTextNode(this.text);
  }
}

/** Breakpoint gutter: red dot per breakpoint line; mouse down toggles. */
export function breakpointGutter(onToggle: (line: number) => void): Extension {
  return gutter({
    class: "cm-bp-gutter",
    lineMarker(view, line) {
      const n = view.state.doc.lineAt(line.from).number;
      return view.state.field(editorInfoField).breakpoints.has(n) ? BP : null;
    },
    lineMarkerChange: infoChanged,
    initialSpacer: () => BP,
    domEventHandlers: {
      mousedown(view, line) {
        onToggle(view.state.doc.lineAt(line.from).number);
        return true;
      },
    },
  });
}

/** Address gutter: linear address (arch formatted) of lines that emitted bytes. */
export const addressGutter: Extension = gutter({
  class: "cm-addr-gutter",
  lineMarker(view, line) {
    const text = view.state
      .field(editorInfoField)
      .addresses.get(view.state.doc.lineAt(line.from).number);
    return text === undefined ? null : new AddressMarker(text);
  },
  lineMarkerChange: infoChanged,
});

// ─────────────────────────────────── theme ───────────────────────────────────

/** Holds `EditorView.darkTheme`; reconfigure it when the app theme changes. */
export const editorDarkCompartment = new Compartment();

export const editorDarkExtension = (dark: boolean): Extension =>
  editorDarkCompartment.of(EditorView.darkTheme.of(dark));

export const editorTheme = EditorView.theme({
  "&": {
    height: "100%",
    color: "var(--foreground)",
    backgroundColor: "var(--background)",
    fontSize: "var(--editor-font-size, 13px)",
  },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" },
  ".cm-content": { caretColor: "var(--foreground)" },
  ".cm-cursor": { borderLeftColor: "var(--foreground)" },
  ".cm-gutters": {
    backgroundColor: "var(--background)",
    color: "var(--muted-foreground)",
    border: "none",
  },
  ".cm-activeLine": { backgroundColor: "var(--editor-active-line)" },
  ".cm-activeLineGutter": { backgroundColor: "var(--editor-active-line)" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, ::selection":
    { backgroundColor: "var(--editor-selection)" },
  ".cm-current-instr": {
    backgroundColor: "color-mix(in oklch, var(--editor-current) 22%, transparent)",
    boxShadow: "inset 3px 0 0 var(--editor-current)",
  },
  ".cm-current-instr-site": {
    backgroundColor: "color-mix(in oklch, var(--editor-current) 10%, transparent)",
  },
  ".cm-macro-call": { backgroundColor: "var(--editor-macro)" },
  ".cm-bp-gutter": { width: "16px", cursor: "pointer" },
  ".cm-bp-gutter .cm-gutterElement": {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
  },
  ".cm-bp-dot": {
    display: "inline-block",
    width: "10px",
    height: "10px",
    borderRadius: "50%",
    backgroundColor: "var(--editor-breakpoint)",
  },
  ".cm-bp-gutter .cm-gutterElement:hover:not(:has(.cm-bp-dot))::after": {
    content: '""',
    width: "10px",
    height: "10px",
    borderRadius: "50%",
    backgroundColor: "color-mix(in oklch, var(--editor-breakpoint) 30%, transparent)",
  },
  ".cm-addr-gutter": { fontSize: "11px", color: "var(--muted-foreground)", minWidth: "4.5em" },
  ".cm-addr-gutter .cm-gutterElement": { padding: "0 6px", textAlign: "right" },
  ".cm-tooltip": {
    backgroundColor: "var(--popover)",
    color: "var(--popover-foreground)",
    border: "1px solid var(--border)",
  },
  ".cm-panels": {
    backgroundColor: "var(--card)",
    color: "var(--card-foreground)",
    borderColor: "var(--border)",
  },
  ".cm-panels input, .cm-panels button": {
    color: "var(--foreground)",
    backgroundColor: "var(--background)",
    border: "1px solid var(--border)",
    borderRadius: "4px",
  },
  ".cm-panels button": { backgroundImage: "none" },
  ".cm-searchMatch": {
    backgroundColor: "color-mix(in oklch, var(--editor-current) 30%, transparent)",
  },
  ".cm-searchMatch.cm-searchMatch-selected": {
    backgroundColor: "color-mix(in oklch, var(--editor-current) 55%, transparent)",
  },
  ".cm-selectionMatch": { backgroundColor: "var(--editor-active-line)" },
  "&.cm-focused .cm-matchingBracket": {
    backgroundColor: "color-mix(in oklch, var(--editor-selection) 60%, transparent)",
    outline: "1px solid var(--border)",
  },
  "&.cm-focused .cm-nonmatchingBracket": {
    backgroundColor: "color-mix(in oklch, var(--editor-breakpoint) 30%, transparent)",
  },
  ".cm-tooltip-autocomplete ul li[aria-selected]": {
    backgroundColor: "var(--accent)",
    color: "var(--accent-foreground)",
  },
});

// ─────────────────────────────── autocomplete ────────────────────────────────

/** Completion source from a dialect's SyntaxDescriptor plus symbols of the last program. */
export function createCompletionSource(
  desc: SyntaxDescriptor,
  getSymbols: () => readonly AsmSymbol[],
) {
  const word: [string[], Completion["type"]][] = [
    [desc.mnemonics, "keyword"],
    [desc.registers, "variable"],
    [desc.directives, "function"],
    [desc.keywords, "constant"],
  ];
  const base: Completion[] = word.flatMap(([xs, type]) =>
    xs.map((label) => ({ label, type, boost: type === "keyword" ? 1 : 0 })),
  );
  return (ctx: CompletionContext): CompletionResult | null => {
    const m = ctx.matchBefore(/[\w.@$?#%]+/);
    if (!m || (m.from === m.to && !ctx.explicit)) return null;
    const symbols: Completion[] = getSymbols().map((s) => ({
      label: s.name,
      type: s.kind === "var" ? "property" : s.kind === "const" ? "constant" : "class",
      detail: s.kind,
      boost: 2,
    }));
    return { from: m.from, options: [...symbols, ...base], validFor: /^[\w.@$?#%]*$/ };
  };
}

// ─────────────────────────────────── bundle ──────────────────────────────────

export const tabSizeCompartment = new Compartment();

/** Tab width in columns; indentation uses real tab characters. */
export function tabSizeExtension(n: number): Extension {
  return [EditorState.tabSize.of(n), indentUnit.of("\t")];
}

export interface EditorHooks {
  /** Tab width in columns. */
  tabSize: number;
  desc: SyntaxDescriptor;
  /** Initial resolved theme. */
  dark: boolean;
  getSymbols: () => readonly AsmSymbol[];
  onToggleBreakpoint: (line: number) => void;
  onChange: (text: string) => void;
  /** Ctrl/Cmd+click on a word. */
  onGoto: (word: string) => void;
  /** Cursor moved to a line (1-based). */
  onCursor?: (line: number) => void;
}

export function createEditorExtensions(h: EditorHooks): Extension[] {
  return [
    editorInfoField,
    breakpointGutter(h.onToggleBreakpoint),
    lineNumbers(),
    addressGutter,
    lintGutter(),
    highlightActiveLineGutter(),
    highlightActiveLine(),
    history(),
    drawSelection(),
    indentOnInput(),
    bracketMatching(),
    closeBrackets(),
    highlightSelectionMatches(),
    createAsmLanguage(h.desc),
    asmHighlightStyle,
    autocompletion({ override: [createCompletionSource(h.desc, h.getSymbols)] }),
    keymap.of([
      ...completionKeymap,
      ...searchKeymap,
      ...historyKeymap,
      ...defaultKeymap,
      indentWithTab,
    ]),
    editorTheme,
    editorDarkExtension(h.dark),
    tabSizeCompartment.of(tabSizeExtension(h.tabSize)),
    EditorView.updateListener.of((u) => {
      if (u.docChanged) h.onChange(u.state.doc.toString());
      if (u.selectionSet || u.docChanged) {
        h.onCursor?.(u.state.doc.lineAt(u.state.selection.main.head).number);
      }
    }),
    EditorView.domEventHandlers({
      mousedown(e, view) {
        if (!(e.ctrlKey || e.metaKey)) return false;
        const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
        if (pos == null) return false;
        const w = view.state.wordAt(pos);
        if (!w) return false;
        h.onGoto(view.state.sliceDoc(w.from, w.to));
        return true;
      },
    }),
  ];
}

// ─────────────────────────────── diagnostics map ─────────────────────────────

/** Convert assembler diagnostics of one file into CodeMirror lint diagnostics. */
export function toCmDiagnostics(
  diags: readonly Diagnostic[],
  file: string,
  doc: { lines: number; line(n: number): { from: number; to: number } },
): CmDiagnostic[] {
  const out: CmDiagnostic[] = [];
  for (const d of diags) {
    if (d.file !== file || d.line < 1 || d.line > doc.lines) continue;
    const line = doc.line(d.line);
    let from = Math.min(line.from + Math.max(0, d.col), line.to);
    let to = d.endCol !== undefined ? Math.min(line.from + d.endCol, line.to) : line.to;
    if (to <= from) {
      from = line.from;
      to = line.to;
    }
    out.push({ from, to, severity: d.severity, message: d.message });
  }
  return out;
}
