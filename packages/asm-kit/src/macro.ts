import type { DiagnosticSink } from "./diagnostics";
import { evalExpr, parseExprAll } from "./expr";
import {
  commentStart,
  isIdentPart,
  isIdentStart,
  type LexerConfig,
  type Token,
  tokenize,
} from "./lexer";
import { splitLines, type VirtualFs } from "./source";

export interface MacroFrame {
  file: string;
  line: number;
}

/** A source line after INCLUDE flattening and macro expansion. */
export interface PreLine {
  file: string;
  line: number;
  text: string;
  /**
   * Marker lines that carry no statement for the assembler proper (they only appear in the
   * listing): `include` (INCLUDE directive), `macro-def` (MACRO … ENDM lines), `block`
   * (REPT/IRP/ENDM lines) and `macro-call` (the call site; only a leading label is meaningful).
   */
  kind?: "include" | "macro-def" | "macro-call" | "block";
  /** For lines produced by a macro expansion: the outermost call site in user code. */
  origin?: { file: string; line: number; colFrom: number; colTo: number; macro: string };
  /**
   * For lines produced by a macro expansion: definition-body lines, innermost first (the line
   * itself, then the body lines of enclosing macros whose expansion produced it).
   */
  macroStack?: MacroFrame[];
}

export interface MacroInfo {
  name: string;
  params: string[];
  file: string;
  line: number;
}

/**
 * Words the preprocessor treats as macro/include structure. Matching is case-insensitive.
 * Defaults are the MASM/emu8086 ones (`name MACRO args` … `ENDM`, `LOCAL`, `INCLUDE`).
 */
export interface PreprocessKeywords {
  /** Starts a macro definition. Default `["MACRO"]`. */
  macro: string[];
  /** Ends a macro (or REPT/IRP) block. Default `["ENDM"]`. */
  endm: string[];
  /** Declares macro-local labels. Default `["LOCAL"]`. */
  local: string[];
  /** Includes another file. Default `["INCLUDE"]`. */
  include: string[];
  /** Also accept the MASM form `name MACRO params`. Default true; ca65 only has `.macro name`. */
  nameBeforeMacro: boolean;
}

export const defaultPreprocessKeywords: PreprocessKeywords = {
  macro: ["MACRO"],
  endm: ["ENDM"],
  local: ["LOCAL"],
  include: ["INCLUDE"],
  nameBeforeMacro: true,
};

export interface PreprocessConfig {
  lexer: LexerConfig;
  /** Overrides of the macro/include keywords (unset fields keep the MASM defaults). */
  keywords?: Partial<PreprocessKeywords>;
  caseSensitive: boolean;
  /** Default 32. */
  maxIncludeDepth?: number;
  /** Default 32. */
  maxExpansionDepth?: number;
  /** Default 500000. */
  maxLines?: number;
}

export interface PreprocessResult {
  lines: PreLine[];
  macros: MacroInfo[];
}

interface Src {
  file: string;
  line: number;
  text: string;
  kind?: PreLine["kind"];
  origin?: PreLine["origin"];
  stack?: MacroFrame[];
}

interface Head {
  tokens: Token[];
  /** Index of the first non-label token. */
  idx: number;
  word?: Token;
}

function head(text: string, cfg: LexerConfig): Head {
  const tokens = tokenize(text, cfg).tokens;
  let idx = 0;
  while (
    tokens[idx]?.kind === "ident" &&
    tokens[idx + 1]?.kind === "punct" &&
    tokens[idx + 1]?.text === ":"
  )
    idx += 2;
  const t = tokens[idx];
  const h: Head = { tokens, idx };
  if (t && t.kind === "ident") h.word = t;
  return h;
}

const up = (t: Token | undefined) => (t ? t.text.toUpperCase() : "");

/** Split macro arguments at top-level commas; `<...>` groups one literal argument. */
export function splitArgs(rest: string): string[] {
  const out: string[] = [];
  let cur = "";
  let depth = 0;
  let angle = 0;
  let quote = "";
  const flush = () => {
    let a = cur.trim();
    if (a.startsWith("<") && a.endsWith(">")) a = a.slice(1, -1);
    out.push(a);
    cur = "";
  };
  for (let i = 0; i < rest.length; i++) {
    const c = rest.charAt(i);
    if (quote) {
      cur += c;
      if (c === quote) quote = "";
      continue;
    }
    if (angle > 0) {
      if (c === "<") angle++;
      else if (c === ">") angle--;
      cur += c;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      cur += c;
    } else if (c === "<" && cur.trim() === "") {
      angle = 1;
      cur += c;
    } else if (c === "(" || c === "[") {
      depth++;
      cur += c;
    } else if (c === ")" || c === "]") {
      depth--;
      cur += c;
    } else if (c === "," && depth <= 0) flush();
    else cur += c;
  }
  if (cur.trim() !== "" || out.length > 0) flush();
  return out;
}

/** Replace whole identifiers according to `map` (keys already case-normalised by `norm`). */
function substitute(
  text: string,
  map: Map<string, string>,
  norm: (s: string) => string,
  cfg: LexerConfig,
): string {
  if (map.size === 0) return text;
  const cmt = commentStart(text, cfg);
  const code = cmt < 0 ? text : text.slice(0, cmt);
  const tail = cmt < 0 ? "" : text.slice(cmt);
  let out = "";
  let i = 0;
  let quote = "";
  while (i < code.length) {
    const c = code.charAt(i);
    if (quote) {
      if (c === "&") {
        // `&param` inside a string substitutes too
        let j = i + 1;
        while (j < code.length && isIdentPart(cfg, code.charAt(j))) j++;
        const w = code.slice(i + 1, j);
        const r = map.get(norm(w));
        if (r !== undefined && w !== "") {
          out += r;
          i = j;
          if (code.charAt(i) === "&") i++;
          continue;
        }
      }
      out += c;
      if (c === quote) quote = "";
      i++;
    } else if (cfg.stringDelims.includes(c)) {
      quote = c;
      out += c;
      i++;
    } else if (isIdentStart(cfg, c, code.charAt(i + 1))) {
      let j = i + 1;
      while (j < code.length && isIdentPart(cfg, code.charAt(j))) j++;
      const w = code.slice(i, j);
      const r = map.get(norm(w));
      if (r !== undefined) {
        if (out.endsWith("&")) out = out.slice(0, -1);
        out += r;
        if (code.charAt(j) === "&") j++;
      } else out += w;
      i = j;
    } else {
      out += c;
      i++;
    }
  }
  return out + tail;
}

export function preprocess(
  vfs: VirtualFs,
  entry: string,
  cfg: PreprocessConfig,
  sink: DiagnosticSink,
): PreprocessResult {
  const lex = cfg.lexer;
  const kw: PreprocessKeywords = { ...defaultPreprocessKeywords, ...cfg.keywords };
  const toSet = (words: string[]) => new Set(words.map((w) => w.toUpperCase()));
  const macroWords = toSet(kw.macro);
  const endmWords = toSet(kw.endm);
  const localWords = toSet(kw.local);
  const includeWords = toSet(kw.include);
  const isMacroWord = (t: Token | undefined) => t?.kind === "ident" && macroWords.has(up(t));
  const isEndm = (h: Head) => h.idx === 0 && endmWords.has(up(h.word));
  const norm = (s: string) => (cfg.caseSensitive ? s : s.toLowerCase());
  const maxInc = cfg.maxIncludeDepth ?? 32;
  const maxExp = cfg.maxExpansionDepth ?? 32;
  const maxLines = cfg.maxLines ?? 500000;

  // ── phase 1: flatten INCLUDE ──────────────────────────────────────────────
  const flat: Src[] = [];
  const flatten = (file: string, stack: string[]): void => {
    const text = vfs.read(file);
    if (text === undefined) return;
    const lines = splitLines(text);
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i] as string;
      const h = head(raw, lex);
      if (h.word && includeWords.has(up(h.word)) && h.idx === 0) {
        flat.push({ file, line: i + 1, text: raw, kind: "include" });
        const nameTok = h.tokens[h.idx + 1];
        let name = "";
        let col = h.word.endCol;
        let endCol = raw.length;
        if (nameTok && nameTok.kind === "str") {
          name = nameTok.str ?? "";
          col = nameTok.col;
          endCol = nameTok.endCol;
        } else {
          const body = raw.slice(
            h.word.endCol,
            commentStart(raw, lex) < 0 ? raw.length : commentStart(raw, lex),
          );
          name = body.trim().replace(/^<(.*)>$/, "$1");
          col = h.word.endCol + (body.length - body.trimStart().length);
          endCol = col + name.length;
        }
        if (name === "") {
          sink.error(file, i + 1, h.word.col, h.word.endCol, "INCLUDE needs a file name");
          continue;
        }
        const target = vfs.resolve(file, name);
        if (target === undefined) {
          sink.error(file, i + 1, col, endCol, `cannot find include file "${name}"`);
          continue;
        }
        if (stack.includes(target)) {
          sink.error(
            file,
            i + 1,
            col,
            endCol,
            `circular INCLUDE: ${[...stack, target].join(" -> ")}`,
          );
          continue;
        }
        if (stack.length >= maxInc) {
          sink.error(file, i + 1, col, endCol, "INCLUDE nested too deeply");
          continue;
        }
        flatten(target, [...stack, target]);
      } else flat.push({ file, line: i + 1, text: raw });
    }
  };
  if (!vfs.has(entry)) {
    sink.error(entry, 1, 0, undefined, `entry file "${entry}" not found`);
    return { lines: [], macros: [] };
  }
  const entryKey = vfs.resolve("", entry) ?? entry;
  flatten(entryKey, [entryKey]);

  // ── phase 2: collect MACRO definitions ───────────────────────────────────
  interface MacroDef extends MacroInfo {
    body: Src[];
  }
  const defs = new Map<string, MacroDef>();
  const macros: MacroInfo[] = [];
  const stream: Src[] = [];
  const isBlockStart = (h: Head) => {
    const w = up(h.word);
    return w === "REPT" || w === "IRP" || w === "IRPC" || w === "WHILE";
  };
  const macroHeader = (h: Head): { name: Token; params: string[] } | undefined => {
    if (h.idx !== 0) return undefined;
    const t0 = h.tokens[0];
    const t1 = h.tokens[1];
    let nameTok: Token | undefined;
    let from = 0;
    if (kw.nameBeforeMacro && t0?.kind === "ident" && isMacroWord(t1)) {
      nameTok = t0;
      from = 2;
    } else if (isMacroWord(t0) && t1?.kind === "ident") {
      nameTok = t1;
      from = 2;
    }
    if (!nameTok) return undefined;
    const params: string[] = [];
    for (let k = from; k < h.tokens.length; k++) {
      const t = h.tokens[k] as Token;
      if (t.kind === "ident") {
        params.push(t.text);
        // skip `:REQ` style qualifiers
        if (h.tokens[k + 1]?.text === ":") k += 2;
      }
    }
    return { name: nameTok, params };
  };

  let blockDepth = 0;
  for (let i = 0; i < flat.length; i++) {
    const s = flat[i] as Src;
    if (s.kind === "include") {
      stream.push(s);
      continue;
    }
    const h = head(s.text, lex);
    const mh = macroHeader(h);
    if (mh) {
      const def: MacroDef = {
        name: mh.name.text,
        params: mh.params,
        file: s.file,
        line: s.line,
        body: [],
      };
      stream.push({ ...s, kind: "macro-def" });
      let depth = 1;
      let closed = false;
      for (i++; i < flat.length; i++) {
        const b = flat[i] as Src;
        if (b.kind === "include") {
          def.body.push(b);
          continue;
        }
        const bh = head(b.text, lex);
        if (macroHeader(bh) || isBlockStart(bh)) depth++;
        else if (isEndm(bh)) depth--;
        stream.push({ ...b, kind: "macro-def" });
        if (depth === 0) {
          closed = true;
          break;
        }
        def.body.push(b);
      }
      if (!closed)
        sink.error(
          def.file,
          def.line,
          mh.name.col,
          mh.name.endCol,
          `MACRO "${def.name}" has no matching ENDM`,
        );
      if (defs.has(norm(def.name)))
        sink.error(
          def.file,
          def.line,
          mh.name.col,
          mh.name.endCol,
          `macro "${def.name}" is already defined`,
        );
      else {
        defs.set(norm(def.name), def);
        macros.push({ name: def.name, params: def.params, file: def.file, line: def.line });
      }
      continue;
    }
    if (isBlockStart(h)) blockDepth++;
    else if (isEndm(h)) {
      if (blockDepth === 0) {
        sink.error(
          s.file,
          s.line,
          h.word?.col ?? 0,
          h.word?.endCol,
          "ENDM without matching MACRO/REPT",
        );
        stream.push({ ...s, kind: "block" });
        continue;
      }
      blockDepth--;
    }
    stream.push(s);
  }

  // ── phase 3: expand ──────────────────────────────────────────────────────
  const out: PreLine[] = [];
  let uniq = 0;
  let overflow = false;

  const evalConst = (text: string, s: Src): bigint | undefined => {
    try {
      const toks = tokenize(text, lex).tokens;
      const e = parseExprAll(toks, 0, toks.length - 1);
      return evalExpr(e, {
        lookup: () => undefined,
        location: () => 0n,
      });
    } catch (err) {
      sink.error(
        s.file,
        s.line,
        0,
        undefined,
        `REPT count must be a constant expression (${(err as Error).message})`,
      );
      return undefined;
    }
  };

  const gatherBlock = (lines: Src[], start: number): { body: Src[]; end: number } => {
    const body: Src[] = [];
    let depth = 1;
    let j = start + 1;
    for (; j < lines.length; j++) {
      const b = lines[j] as Src;
      const bh = head(b.text, lex);
      if (b.kind === undefined) {
        if (isBlockStart(bh)) depth++;
        else if (isEndm(bh)) {
          depth--;
          if (depth === 0) break;
        }
      }
      body.push(b);
    }
    return { body, end: j };
  };

  const emitLine = (s: Src, kind?: PreLine["kind"]) => {
    if (out.length >= maxLines) {
      if (!overflow) {
        overflow = true;
        sink.error(s.file, s.line, 0, undefined, "expansion produced too many lines");
      }
      return;
    }
    const pl: PreLine = { file: s.file, line: s.line, text: s.text };
    const k = kind ?? s.kind;
    if (k) pl.kind = k;
    if (s.origin) pl.origin = s.origin;
    if (s.stack && s.stack.length > 0) pl.macroStack = s.stack;
    out.push(pl);
  };

  const expand = (lines: Src[], depth: number): void => {
    for (let i = 0; i < lines.length; i++) {
      const s = lines[i] as Src;
      if (overflow) return;
      if (s.kind) {
        emitLine(s);
        continue;
      }
      const h = head(s.text, lex);
      const w = up(h.word);
      const isBlockKw = h.word && h.idx === 0 && (w === "REPT" || w === "IRP" || w === "IRPC");
      if (isBlockKw && h.word) {
        const { body, end } = gatherBlock(lines, i);
        emitLine(s, "block");
        const endLine = lines[end];
        const code = s.text.slice(
          h.word.endCol,
          commentStart(s.text, lex) < 0 ? undefined : commentStart(s.text, lex),
        );
        if (depth >= maxExp) {
          sink.error(s.file, s.line, h.word.col, h.word.endCol, "blocks nested too deeply");
        } else if (w === "REPT") {
          const n = evalConst(code, s);
          if (n !== undefined) {
            if (n < 0n || n > 100000n)
              sink.error(s.file, s.line, h.word.col, h.word.endCol, `invalid REPT count ${n}`);
            else for (let k = 0n; k < n; k++) expand(body, depth + 1);
          }
        } else {
          const args = splitArgs(code);
          const varName = (args[0] ?? "").trim();
          let items: string[] = [];
          if (w === "IRP") items = splitArgs(args.slice(1).join(","));
          else
            items = [
              ...args
                .slice(1)
                .join(",")
                .trim()
                .replace(/^<(.*)>$/, "$1"),
            ];
          if (varName === "")
            sink.error(s.file, s.line, h.word.col, h.word.endCol, `${w} needs a variable name`);
          else
            for (const it of items) {
              const m = new Map([[norm(varName), it]]);
              expand(
                body.map((b) => ({
                  ...b,
                  text: b.kind ? b.text : substitute(b.text, m, norm, lex),
                })),
                depth + 1,
              );
            }
        }
        if (endLine) emitLine(endLine, "block");
        i = end;
        continue;
      }
      const mdef = h.word ? defs.get(norm(h.word.text)) : undefined;
      if (mdef && h.word) {
        const cmt = commentStart(s.text, lex);
        const codeEnd = cmt < 0 ? s.text.length : cmt;
        const rest = s.text.slice(h.word.endCol, codeEnd);
        const callEnd = s.text.slice(0, codeEnd).trimEnd().length;
        const origin = s.origin ?? {
          file: s.file,
          line: s.line,
          colFrom: h.word.col,
          colTo: Math.max(callEnd, h.word.endCol),
          macro: mdef.name,
        };
        const call: Src = { ...s, kind: "macro-call" };
        emitLine(call);
        if (depth >= maxExp) {
          sink.error(
            origin.file,
            origin.line,
            origin.colFrom,
            origin.colTo,
            `macro "${mdef.name}" nested too deeply (recursive macro?)`,
          );
          continue;
        }
        const args = rest.trim() === "" ? [] : splitArgs(rest);
        if (args.length > mdef.params.length) {
          sink.error(
            origin.file,
            origin.line,
            origin.colFrom,
            origin.colTo,
            `macro "${mdef.name}" takes ${mdef.params.length} argument(s), ${args.length} given`,
          );
        }
        const map = new Map<string, string>();
        mdef.params.forEach((p, k) => {
          map.set(norm(p), args[k] ?? "");
        });
        // LOCAL labels
        uniq++;
        const bodyLines: Src[] = [];
        for (const b of mdef.body) {
          if (b.kind === undefined) {
            const bh = head(b.text, lex);
            if (bh.idx === 0 && localWords.has(up(bh.word))) {
              for (const t of bh.tokens.slice(bh.idx + 1)) {
                if (t.kind === "ident")
                  map.set(norm(t.text), `??${t.text}_${String(uniq).padStart(4, "0")}`);
              }
              continue;
            }
          }
          bodyLines.push(b);
        }
        const expanded: Src[] = bodyLines.map((b) => ({
          file: b.file,
          line: b.line,
          text: b.kind ? b.text : substitute(b.text, map, norm, lex),
          ...(b.kind ? { kind: b.kind } : {}),
          origin,
          stack: [{ file: b.file, line: b.line }, ...(s.stack ?? [])],
        }));
        expand(expanded, depth + 1);
        continue;
      }
      emitLine(s);
    }
  };
  expand(stream, 0);
  return { lines: out, macros };
}
