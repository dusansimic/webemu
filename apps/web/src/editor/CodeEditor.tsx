import { setDiagnostics } from "@codemirror/lint";
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { AsmSymbol } from "@webemu/emu-core";
import { useEffect, useMemo, useRef } from "react";
import { formatAddress } from "@/lib/address";
import { useArch, useDialect } from "@/lib/hooks";
import { SourceMapIndex } from "@/lib/sourcemap";
import { useResolvedTheme } from "@/lib/useTheme";
import { useEditorStore } from "@/stores/editorStore";
import { useProjectStore } from "@/stores/projectStore";
import { useSessionStore } from "@/stores/sessionStore";
import { useSettingsStore } from "@/stores/settingsStore";
import {
  createEditorExtensions,
  type EditorInfo,
  EMPTY_INFO,
  editorDarkCompartment,
  setEditorInfo,
  tabSizeCompartment,
  tabSizeExtension,
  toCmDiagnostics,
} from "./extensions";

/** Build the info (gutters/highlights) for one file. Pure; exported for tests. */
export function buildEditorInfo(args: {
  file: string;
  index: SourceMapIndex;
  formatAddr: (addr: number) => string;
  breakpoints: readonly number[] | undefined;
  pc: number | undefined;
}): EditorInfo {
  const { file, index, formatAddr, breakpoints, pc } = args;
  const addresses = new Map<number, string>();
  for (const [line, e] of index.linesOf(file)) {
    if (e.len > 0) addresses.set(line, formatAddr(e.addr));
  }
  let current: number | null = null;
  const secondary = new Set<number>();
  const entry = pc === undefined ? undefined : index.lookupAddr(pc);
  if (entry) {
    const sites = (entry.macroStack ?? []).filter((s) => s.file === file).map((s) => s.line);
    if (entry.file === file) {
      current = entry.line;
      for (const l of sites) secondary.add(l);
    } else if (sites.length > 0) {
      current = sites[sites.length - 1] as number; // outermost call site in this file
    }
  }
  return {
    breakpoints: new Set(breakpoints ?? []),
    addresses,
    current,
    secondary,
    macroLines: index.macroCallLines(file),
  };
}

/** CodeMirror editor bound to the active project file. */
export function CodeEditor() {
  const arch = useArch();
  const dialect = useDialect();
  const files = useProjectStore((s) => s.files);
  const entryFile = useProjectStore((s) => s.entry);
  const bps = useProjectStore((s) => s.prefs.breakpoints);
  const activeStored = useEditorStore((s) => s.activeFile);
  const jump = useEditorStore((s) => s.jump);
  const program = useSessionStore((s) => s.program);
  const liveProgram = useSessionStore((s) => s.liveProgram);
  const diagnostics = useSessionStore((s) => s.diagnostics);
  const pc = useSessionStore((s) => s.snapshot?.pc);
  const snapRegs = useSessionStore((s) => s.snapshot?.regs);
  const addrRegs = snapRegs ?? program?.entry.regs;
  const lastStop = useSessionStore((s) => s.lastStop);
  const dark = useResolvedTheme() === "dark";
  const darkRef = useRef(dark);
  darkRef.current = dark;
  const tabSize = useSettingsStore((s) => s.tabSize);

  const active = activeStored in files ? activeStored : entryFile;
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const statesRef = useRef(new Map<string, EditorState>());
  const prevFileRef = useRef<string | null>(null);
  const extRef = useRef<Extension[]>([]);
  const activeRef = useRef(active);
  activeRef.current = active;
  const filesRef = useRef(files);
  filesRef.current = files;
  const symbolsRef = useRef<readonly AsmSymbol[]>([]);
  symbolsRef.current = (liveProgram ?? program)?.symbols ?? [];

  const index = useMemo(() => SourceMapIndex.from(program), [program]);

  // (Re)create the view when the dialect changes.
  useEffect(() => {
    const host = hostRef.current;
    if (!host || !dialect) return;
    const extensions = createEditorExtensions({
      tabSize: useSettingsStore.getState().tabSize,
      desc: dialect.syntax,
      dark: darkRef.current,
      getSymbols: () => symbolsRef.current,
      onToggleBreakpoint: (line) =>
        useProjectStore.getState().toggleBreakpoint(activeRef.current, line),
      onChange: (text) => useProjectStore.getState().setFile(activeRef.current, text),
      onCursor: (line) => useEditorStore.getState().setCursor({ file: activeRef.current, line }),
      onGoto: (word) => {
        const lw = word.toLowerCase();
        const sym = symbolsRef.current.find((s) =>
          dialect.syntax.caseInsensitive ? s.name.toLowerCase() === lw : s.name === word,
        );
        if (sym) useEditorStore.getState().jumpTo(sym.file, sym.line);
      },
    });
    const view = new EditorView({ parent: host });
    viewRef.current = view;
    statesRef.current.clear();
    prevFileRef.current = null;
    extRef.current = extensions;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, [dialect]);

  // Theme change: reconfigure the dark flag on the live view and every stored state.
  useEffect(() => {
    const effect = editorDarkCompartment.reconfigure(EditorView.darkTheme.of(dark));
    const view = viewRef.current;
    view?.dispatch({ effects: effect });
    for (const [file, st] of statesRef.current) {
      statesRef.current.set(file, st.update({ effects: effect }).state);
    }
  }, [dark]);

  // Switch file: keep one EditorState (undo history) per file.
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !dialect) return;
    const ext = extRef.current;
    const prev = prevFileRef.current;
    if (prev !== null && prev !== active) statesRef.current.set(prev, view.state);
    prevFileRef.current = active;
    const text = filesRef.current[active] ?? "";
    let state = statesRef.current.get(active);
    if (!state || state.doc.toString() !== text) {
      state = EditorState.create({ doc: text, extensions: ext });
    }
    if (view.state !== state) view.setState(state);
    useEditorStore.getState().setCursor({
      file: active,
      line: view.state.doc.lineAt(view.state.selection.main.head).number,
    });
  }, [active, dialect]);

  // Tab size changes: reconfigure the live state (also refreshes after a file switch).
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-apply after a file switch too
  useEffect(() => {
    const view = viewRef.current;
    if (view && view.state.tabSize !== tabSize) {
      view.dispatch({ effects: tabSizeCompartment.reconfigure(tabSizeExtension(tabSize)) });
    }
  }, [tabSize, active, dialect]);

  // External changes of the active file's text (not from typing).
  const text = files[active];
  useEffect(() => {
    const view = viewRef.current;
    if (!view || text === undefined) return;
    if (view.state.doc.toString() !== text) {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
    }
  }, [text]);

  // Gutters + highlights.
  const info = useMemo(
    () =>
      arch
        ? buildEditorInfo({
            file: active,
            index,
            formatAddr: (a) => formatAddress(arch, a, addrRegs, "code"),
            breakpoints: bps[active],
            pc: program ? pc : undefined,
          })
        : EMPTY_INFO,
    [arch, active, index, bps, pc, program, addrRegs],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-apply after a file switch too
  useEffect(() => {
    viewRef.current?.dispatch({ effects: setEditorInfo.of(info) });
  }, [info, active, dialect]);

  // Squiggles.
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-apply after a file switch too
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch(setDiagnostics(view.state, toCmDiagnostics(diagnostics, active, view.state.doc)));
  }, [diagnostics, active, dialect, text]);

  // Scroll to the current instruction when it changes.
  const currentLine = info.current;
  useEffect(() => {
    const view = viewRef.current;
    if (!view || currentLine === null || currentLine > view.state.doc.lines) return;
    view.dispatch({
      effects: EditorView.scrollIntoView(view.state.doc.line(currentLine).from, {
        y: "nearest",
        yMargin: 40,
      }),
    });
  }, [currentLine]);

  // Follow the current instruction into another file when execution stops there.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only on stop events
  useEffect(() => {
    if (!lastStop) return;
    const e = index.lookupAddr(lastStop.pc);
    if (e && e.file !== activeRef.current && e.file in filesRef.current) {
      useEditorStore.getState().setActiveFile(e.file);
    }
  }, [lastStop]);

  // Jump requests (Problems panel, go-to-definition).
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !jump || jump.file !== active) return;
    const doc = view.state.doc;
    const line = doc.line(Math.min(Math.max(1, jump.line), doc.lines));
    const pos = Math.min(line.from + jump.col, line.to);
    view.dispatch({
      selection: { anchor: pos },
      effects: EditorView.scrollIntoView(pos, { y: "center" }),
    });
    view.focus();
  }, [jump, active]);

  return <div ref={hostRef} className="h-full min-h-0 overflow-hidden" data-testid="code-editor" />;
}
