import {
  AsmError,
  type AssembleInputLike,
  DiagnosticSink,
  defaultLexerConfig,
  type EmitInfo,
  type EvalEnv,
  type Expr,
  ExprEvalError,
  evalExpr,
  type LexerConfig,
  type Pass,
  type PreLine,
  parseExprAll,
  preprocess,
  runPasses,
  type SymDef,
  stripComment,
  type Token,
  type TokenizeResult,
  toAsmSymbols,
  tokenize,
  VirtualFs,
  walkExpr,
} from "@webemu/asm-kit";
import type { AssembledProgram, ListingLine, SourceMapEntry } from "@webemu/emu-core";
import { BUILTIN_INCLUDES } from "../include";
import { type EncodeEnv, encodeInstruction, isMnemonic, MNEMONICS } from "./encode";
import {
  type FormatInput,
  type OutputFormat,
  originOffset,
  originSegment,
  resolveFormat,
} from "./formats";
import {
  type Operand,
  type OperandEnv,
  parseOperand,
  X86_PREFIX_WORDS,
  x86ExprConfig,
} from "./operands";
import { REGISTERS, SEG_PREFIX_BYTE } from "./registers";

export interface X86AsmOptions {
  /** Default 0x0700 (emu8086 convention). */
  loadSegment: number;
  /** Labels and variables case-sensitive (registers/mnemonics never are). Default false. */
  caseSensitive: boolean;
  /** Auto-expand out-of-range conditional jumps into `Jncc +3 / JMP near`. Default false. */
  expandJcc: boolean;
  /** Default 16. */
  maxPasses: number;
}

export function parseOptions(raw: Record<string, unknown> | undefined): X86AsmOptions {
  const o = raw ?? {};
  const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
  const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
  return {
    loadSegment: num(o.loadSegment, 0x0700) & 0xffff,
    caseSensitive: bool(o.caseSensitive, false),
    expandJcc: bool(o.expandJcc, false),
    maxPasses: Math.max(2, Math.min(64, num(o.maxPasses, 16))),
  };
}

export const X86_LEXER: LexerConfig = {
  ...defaultLexerConfig,
  // `.MODEL` / `.DATA` style directives start with a dot. `#MAKE_COM#` style header lines are
  // handled before tokenizing; `#` is plain punctuation.
  identStartExtra: "@.",
};

const DATA_SIZES: Record<string, number> = { DB: 1, DW: 2, DD: 4, DQ: 8, DT: 10 };
const NAME_DIRECTIVES = new Set([
  "DB",
  "DW",
  "DD",
  "DQ",
  "DT",
  "EQU",
  "PROC",
  "ENDP",
  "ENDS",
  "SEGMENT",
  "LABEL",
]);
const IGNORED_DIRECTIVES = new Set([
  "NAME",
  "TITLE",
  "PAGE",
  "SUBTTL",
  "PUBLIC",
  "GLOBAL",
  "EXTRN",
  "EXTERN",
  "COMMENT",
  ".LIST",
  ".NOLIST",
  ".8086",
  ".8087",
  ".XLIST",
  ".LALL",
  ".SALL",
  ".RADIX",
]);
const LATER_DIRECTIVES = new Set([".186", ".286", ".386", ".486", ".586", ".686", ".387"]);
const OWN_DIRECTIVES = new Set([
  ...Object.keys(DATA_SIZES),
  "ORG",
  "EQU",
  "SEGMENT",
  "ENDS",
  "ASSUME",
  "PROC",
  "ENDP",
  "END",
  "LABEL",
  "ALIGN",
  "EVEN",
  ".MODEL",
  ".STACK",
  ".DATA",
  ".CODE",
  ".CONST",
  ".STARTUP",
  ".EXIT",
  ...IGNORED_DIRECTIVES,
  ...LATER_DIRECTIVES,
]);
const KEYWORDS = [
  "STACK",
  "PTR",
  "BYTE",
  "WORD",
  "DWORD",
  "QWORD",
  "TBYTE",
  "FWORD",
  "OFFSET",
  "SEG",
  "DUP",
  "SHORT",
  "NEAR",
  "FAR",
  "TYPE",
  "LENGTH",
  "LENGTHOF",
  "SIZE",
  "SIZEOF",
  "HIGH",
  "LOW",
  "AND",
  "OR",
  "XOR",
  "NOT",
  "MOD",
  "SHL",
  "SHR",
  "EQ",
  "NE",
  "LT",
  "LE",
  "GT",
  "GE",
  "MACRO",
  "ENDM",
  "LOCAL",
  "INCLUDE",
  "REPT",
  "IRP",
  "IRPC",
  "REP",
  "REPE",
  "REPZ",
  "REPNE",
  "REPNZ",
  "LOCK",
];
/** Words that cannot be used as label/variable names (`STACK` is only special inside SEGMENT). */
const RESERVED = new Set<string>([
  ...REGISTERS.keys(),
  ...MNEMONICS,
  ...OWN_DIRECTIVES,
  ...KEYWORDS.filter((k) => k !== "STACK"),
]);

const PREFIX_BYTES: Record<string, number> = {
  LOCK: 0xf0,
  REP: 0xf3,
  REPE: 0xf3,
  REPZ: 0xf3,
  REPNE: 0xf2,
  REPNZ: 0xf2,
};
const STRING_MNEMONICS = new Set([
  "MOVSB",
  "MOVSW",
  "CMPSB",
  "CMPSW",
  "STOSB",
  "STOSW",
  "LODSB",
  "LODSW",
  "SCASB",
  "SCASW",
  "MOVS",
  "CMPS",
  "STOS",
  "LODS",
  "SCAS",
]);

export const X86_SYNTAX_WORDS = {
  directives: [...OWN_DIRECTIVES, "MACRO", "ENDM", "LOCAL", "INCLUDE", "REPT", "IRP", "IRPC"],
  keywords: KEYWORDS,
};

interface Seg {
  name: string;
  base: number;
  offset: number;
  maxOffset: number;
  stack: boolean;
}

interface HeaderInfo {
  formatDirective?: OutputFormat;
  regs: Map<string, number>;
  loadSegment?: number;
  loadOffset?: number;
  hasSegments: boolean;
  model?: string;
}

const tokCache = new WeakMap<PreLine, TokenizeResult>();
function lexLine(pl: PreLine): TokenizeResult {
  let r = tokCache.get(pl);
  if (!r) {
    r = tokenize(pl.text, X86_LEXER);
    tokCache.set(pl, r);
  }
  return r;
}

const isPunct = (t: Token | undefined, s: string) => t?.kind === "punct" && t.text === s;
const upperOf = (t: Token | undefined) => (t?.kind === "ident" ? t.text.toUpperCase() : "");

const HEADER_REGS = new Set([
  "AX",
  "BX",
  "CX",
  "DX",
  "SI",
  "DI",
  "BP",
  "SP",
  "CS",
  "IP",
  "DS",
  "ES",
  "SS",
  "FLAGS",
]);

function constEval(text: string): bigint {
  const toks = tokenize(text, X86_LEXER);
  if (toks.error) throw new AsmError(toks.error.message, toks.error.col, toks.error.endCol);
  const e = parseExprAll(toks.tokens, 0, toks.tokens.length - 1, x86ExprConfig);
  return evalExpr(e, {
    lookup: () => undefined,
    location: () => 0n,
  });
}

function prescan(lines: PreLine[], sink: DiagnosticSink): HeaderInfo {
  const info: HeaderInfo = { regs: new Map(), hasSegments: false };
  for (const pl of lines) {
    if (pl.kind) continue;
    const code = stripComment(pl.text, X86_LEXER);
    const trimmed = code.trim();
    if (trimmed.startsWith("#")) {
      const re = /#\s*([A-Za-z_]\w*)\s*(?:=\s*([^#]*?))?\s*#/g;
      for (let m = re.exec(code); m; m = re.exec(code)) {
        const key = (m[1] as string).toUpperCase();
        const val = m[2];
        const col = m.index;
        const endCol = m.index + m[0].length;
        const at = (msg: string, sev: "error" | "warning" = "error") =>
          sink.add(sev, pl.file, pl.line, col, endCol, msg);
        if (key.startsWith("MAKE_")) {
          const f = key.slice(5).toLowerCase();
          if (f === "com" || f === "bin" || f === "boot" || f === "exe") {
            if (info.formatDirective && info.formatDirective !== f)
              at(
                `multiple output format directives; using #MAKE_${info.formatDirective.toUpperCase()}#`,
                "warning",
              );
            else info.formatDirective = f;
          } else at(`unknown output format "#${m[1]}#"`);
          continue;
        }
        const isLoad = key === "LOAD_SEGMENT" || key === "LOAD_OFFSET";
        if (!isLoad && !HEADER_REGS.has(key)) {
          at(`unknown header directive "#${m[1]}#"`, "warning");
          continue;
        }
        if (val === undefined || val === "") {
          at(`header directive "#${m[1]}#" needs a value (#${key}=value#)`);
          continue;
        }
        let v: bigint;
        try {
          v = constEval(val);
        } catch (e) {
          at(`invalid value for #${key}#: ${(e as Error).message}`);
          continue;
        }
        if (v < 0n || v > 0xffffn) {
          at(`value of #${key}# must be in 0..FFFFh`);
          continue;
        }
        if (key === "LOAD_SEGMENT") info.loadSegment = Number(v);
        else if (key === "LOAD_OFFSET") info.loadOffset = Number(v);
        else info.regs.set(key, Number(v));
      }
      continue;
    }
    if (/^\s*(?:[A-Za-z_@?$][\w@$?]*\s+)?segment\b/i.test(code)) info.hasSegments = true;
    const model = /^\s*\.model\s+(\w+)/i.exec(code);
    if (model) info.model = (model[1] as string).toLowerCase();
  }
  return info;
}

class State implements OperandEnv {
  segs: Seg[] = [];
  segByName = new Map<string, Seg>();
  cur!: Seg;
  segStack: Seg[] = [];
  procs: { name: string; far: boolean }[] = [];
  ended = false;
  orgSeen = false;
  endName?: string;
  startup?: { seg: number; off: number };
  first?: FormatInput["first"];
  totalBytes = 0;
  // per line
  pl!: PreLine;
  lineIndex = 0;
  lineLabel?: SymDef;
  lineHadLabel = false;
  modelName?: string;
  dataSegName = "_DATA";

  constructor(
    readonly pass: Pass,
    readonly opts: X86AsmOptions,
    readonly hdr: HeaderInfo,
    readonly format: OutputFormat,
    readonly loadSegment: number,
  ) {
    const implicit: Seg = {
      name: "",
      base: originSegment(format, loadSegment),
      offset: originOffset(format, hdr.loadOffset ?? 0),
      maxOffset: 0,
      stack: false,
    };
    this.segs.push(implicit);
    this.cur = implicit;
  }

  // ── diagnostics ──
  private loc(col: number, endCol: number | undefined) {
    const o = this.pl.origin;
    if (o) return { file: o.file, line: o.line, col: o.colFrom, endCol: o.colTo, macro: o.macro };
    return { file: this.pl.file, line: this.pl.line, col, endCol, macro: undefined };
  }

  report(sev: "error" | "warning", col: number, endCol: number | undefined, msg: string): void {
    const l = this.loc(col, endCol);
    const m = l.macro ? `${msg} (in expansion of macro "${l.macro}")` : msg;
    this.pass.diagnostics.add(sev, l.file, l.line, l.col, l.endCol, m);
  }

  // ── symbols ──
  lookupSym(name: string): SymDef | undefined {
    return this.pass.lookup(name);
  }

  define(def: SymDef, redefinable = false): boolean {
    const existing = this.pass.symbols.get(def.name);
    if (existing) {
      if (redefinable && existing.kind === "const" && def.kind === "const") {
        this.pass.symbols.set({ ...def, name: existing.name });
        return true;
      }
      this.report(
        "error",
        def.col,
        def.col + def.name.length,
        `symbol "${def.name}" is already defined (line ${existing.line})`,
      );
      return false;
    }
    this.pass.symbols.set(def);
    return true;
  }

  private position(): { file: string; line: number } {
    const o = this.pl.origin;
    return o ? { file: o.file, line: o.line } : { file: this.pl.file, line: this.pl.line };
  }

  private mkSym(
    name: string,
    tok: Token,
    kind: SymDef["kind"],
    value: bigint,
    extra?: Record<string, unknown>,
  ): SymDef {
    const p = this.position();
    const d: SymDef = {
      name,
      kind,
      value,
      elemBytes: 1,
      count: 1,
      file: p.file,
      line: p.line,
      col: tok.col,
    };
    if (extra) d.extra = extra;
    return d;
  }

  private checkName(tok: Token, what: string): boolean {
    if (RESERVED.has(tok.text.toUpperCase()) || tok.text.toUpperCase() === "$") {
      this.report(
        "error",
        tok.col,
        tok.endCol,
        `"${tok.text}" is a reserved word and cannot be used as ${what}`,
      );
      return false;
    }
    return true;
  }

  linear(seg: Seg = this.cur, off: number = seg.offset): number {
    return seg.base * 16 + off;
  }

  defineLoc(
    tok: Token,
    kind: "label" | "var" | "proc",
    extra?: Record<string, unknown>,
  ): SymDef | undefined {
    if (!this.checkName(tok, "a label or variable name")) return undefined;
    const d = this.mkSym(tok.text, tok, kind, BigInt(this.cur.offset), {
      seg: this.cur.base,
      ...extra,
    });
    d.addr = this.linear();
    return this.define(d) ? d : undefined;
  }

  // ── expression evaluation ──
  private checkRegisters(e: Expr): void {
    walkExpr(e, (n) => {
      if (n.k === "sym" && REGISTERS.has(n.name.toUpperCase()))
        throw new AsmError(
          `register ${n.name.toUpperCase()} cannot be used in a constant expression`,
          n.col,
          n.endCol,
        );
      return undefined;
    });
  }

  private symValue(s: SymDef): bigint {
    return s.value;
  }

  private evalEnv(): EvalEnv {
    const sym = (e: Expr): SymDef => {
      if (e.k !== "sym")
        throw new ExprEvalError("a label or variable name is required here", e.col, e.endCol);
      const s = this.pass.lookup(e.name);
      if (!s) throw new ExprEvalError(`undefined symbol "${e.name}"`, e.col, e.endCol, e.name);
      return s;
    };
    return {
      lookup: (name) => {
        const s = this.pass.lookup(name);
        return s ? this.symValue(s) : undefined;
      },
      location: () => BigInt(this.cur.offset),
      unary: (op, arg, ev) => {
        switch (op) {
          case "OFFSET":
            return ev(arg);
          case "SEG": {
            const s = sym(arg);
            if (s.kind === "segment") return s.value;
            const seg = s.extra?.seg;
            if (typeof seg !== "number")
              throw new ExprEvalError(
                "SEG needs a label, variable or segment name",
                arg.col,
                arg.endCol,
              );
            return BigInt(seg);
          }
          case "TYPE": {
            const s = sym(arg);
            if (s.kind === "var") return BigInt(s.elemBytes);
            if (s.kind === "label" || s.kind === "proc") return s.extra?.far ? 0xfffen : 0xffffn;
            return 0n;
          }
          case "LENGTH":
          case "LENGTHOF": {
            const s = sym(arg);
            return BigInt(s.kind === "var" ? s.count : 1);
          }
          case "SIZE":
          case "SIZEOF": {
            const s = sym(arg);
            return BigInt(s.kind === "var" ? s.elemBytes * s.count : s.elemBytes);
          }
          case "HIGH":
            return (BigInt.asUintN(16, ev(arg)) >> 8n) & 0xffn;
          case "LOW":
            return BigInt.asUintN(16, ev(arg)) & 0xffn;
          default:
            return undefined;
        }
      },
    };
  }

  evalNum(e: Expr): { value: bigint; unresolved: boolean } {
    try {
      this.checkRegisters(e);
      return { value: evalExpr(e, this.evalEnv()), unresolved: false };
    } catch (err) {
      if (err instanceof ExprEvalError) {
        this.report("error", err.col, err.endCol, err.message);
        return { value: 0n, unresolved: err.undefinedSym !== undefined };
      }
      if (err instanceof AsmError) {
        this.report("error", err.col, err.endCol, err.message);
        return { value: 0n, unresolved: false };
      }
      throw err;
    }
  }

  /** Evaluate token range as a single expression (reporting syntax errors). */
  exprAt(
    tokens: Token[],
    a: number,
    b: number,
  ): { value: bigint; unresolved: boolean; expr?: Expr } {
    try {
      const e = parseExprAll(tokens, a, b, x86ExprConfig);
      return { ...this.evalNum(e), expr: e };
    } catch (err) {
      const x = err as { message: string; col?: number; endCol?: number };
      if (x.col === undefined) throw err;
      throw new AsmError(x.message, x.col, x.endCol ?? x.col + 1);
    }
  }

  // ── emission ──
  emit(bytes: number[], tokenStart: number, tokenEnd: number, code = false): void {
    const n = bytes.length;
    if (n === 0) return;
    const seg = this.cur;
    if (seg.offset + n > 0x10000)
      throw new AsmError(
        `segment overflow: offset ${(seg.offset + n).toString(16).toUpperCase()}h exceeds 64 KiB`,
        tokenStart,
        tokenEnd,
      );
    const lin = this.linear();
    if (lin + n > 0x100000)
      throw new AsmError("program extends beyond the 1 MiB address space", tokenStart, tokenEnd);
    const o = this.pl.origin;
    const info: EmitInfo = o
      ? {
          file: o.file,
          line: o.line,
          colFrom: o.colFrom,
          colTo: o.colTo,
          ...(this.pl.macroStack ? { macroStack: this.pl.macroStack } : {}),
        }
      : { file: this.pl.file, line: this.pl.line, colFrom: tokenStart, colTo: tokenEnd };
    if (code) info.code = { segment: seg.base };
    if (!this.first) {
      this.first = {
        seg: seg.base,
        offset: seg.offset,
        file: info.file,
        line: info.line,
        col: info.colFrom,
        endCol: info.colTo,
      };
    }
    this.pass.out.emit(lin, bytes, info);
    seg.offset += n;
    if (seg.offset > seg.maxOffset) seg.maxOffset = seg.offset;
    this.totalBytes += n;
  }

  // ── segments ──
  private nextBase(): number {
    const origin = originSegment(this.format, this.loadSegment);
    let next = origin;
    for (const s of this.segs) {
      const end = s.base + Math.ceil(s.maxOffset / 16);
      if (end > next) next = end;
    }
    return next & 0xffff;
  }

  openSegment(nameTok: Token, opts: { stack?: boolean; at?: number } = {}): Seg {
    const key = this.pass.symbols.key(nameTok.text);
    let seg = this.segByName.get(key);
    if (!seg) {
      seg = {
        name: nameTok.text,
        base: opts.at ?? this.nextBase(),
        offset: 0,
        maxOffset: 0,
        stack: !!opts.stack,
      };
      this.segs.push(seg);
      this.segByName.set(key, seg);
      const d = this.mkSym(nameTok.text, nameTok, "segment", BigInt(seg.base));
      d.addr = seg.base * 16;
      this.define(d);
    } else if (opts.stack) seg.stack = true;
    return seg;
  }

  // ── statement processing ──
  statement(pl: PreLine, labelsOnly: boolean): void {
    this.pl = pl;
    this.lineLabel = undefined;
    const lr = lexLine(pl);
    if (lr.error) {
      this.report("error", lr.error.col, lr.error.endCol, lr.error.message);
      return;
    }
    const tokens = lr.tokens;
    let i = 0;
    if (isPunct(tokens[0], "#")) return; // header directive: handled in the prescan
    while (
      tokens[i]?.kind === "ident" &&
      isPunct(tokens[i + 1], ":") &&
      !REGISTERS.get(upperOf(tokens[i]))?.seg
    ) {
      const t = tokens[i] as Token;
      this.lineHadLabel = true;
      const d = this.defineLoc(t, "label", { far: false });
      if (d) this.lineLabel = d;
      i += 2;
      if (isPunct(tokens[i], ":")) i++; // `name::`
    }
    if (labelsOnly || this.ended) return;
    if (tokens[i]?.kind === "end") return;

    const stmtStart = (tokens[i] as Token).col;
    const lastTok = tokens[tokens.length - 2] as Token;
    const stmtEnd = lastTok.endCol;
    const startOffset = this.cur.offset;
    const prefixes: number[] = [];
    let prefixWord = "";
    for (;;) {
      const t = tokens[i] as Token;
      const u = upperOf(t);
      const pb = PREFIX_BYTES[u];
      if (pb !== undefined) {
        prefixes.push(pb);
        prefixWord = u;
        i++;
        continue;
      }
      const r = REGISTERS.get(u);
      if (r?.seg && isPunct(tokens[i + 1], ":")) {
        prefixes.push(SEG_PREFIX_BYTE[r.num] as number);
        i += 2;
        continue;
      }
      break;
    }
    const t = tokens[i] as Token;
    if (t.kind === "end") {
      this.emit(prefixes, stmtStart, stmtEnd, true);
      return;
    }
    if (t.kind !== "ident") {
      this.report("error", t.col, t.endCol, `unexpected "${t.text}"`);
      return;
    }
    const u = t.text.toUpperCase();
    const t2 = tokens[i + 1];
    const u2 = upperOf(t2);
    if (isPunct(t2, "=")) {
      this.assign(tokens, i);
      return;
    }
    if (NAME_DIRECTIVES.has(u2) && !OWN_DIRECTIVES.has(u) && !isMnemonic(u)) {
      this.directive(u2, tokens, i + 2, t, stmtStart, stmtEnd);
      return;
    }
    if (OWN_DIRECTIVES.has(u)) {
      this.directive(u, tokens, i + 1, undefined, stmtStart, stmtEnd);
      return;
    }
    if (isMnemonic(u)) {
      if (prefixes.length > 0 && /^REP/.test(prefixWord) && !STRING_MNEMONICS.has(u))
        this.report(
          "warning",
          t.col,
          t.endCol,
          `${prefixWord} only affects string instructions; it has no effect on ${u}`,
        );
      this.instruction(u, t, tokens, i + 1, prefixes, startOffset, stmtStart, stmtEnd);
      return;
    }
    this.report("error", t.col, t.endCol, `unknown instruction or directive "${t.text}"`);
  }

  private splitRanges(tokens: Token[], from: number): [number, number][] {
    const end = tokens.length - 1;
    const out: [number, number][] = [];
    if (from >= end) return out;
    let depth = 0;
    let start = from;
    for (let j = from; j < end; j++) {
      const t = tokens[j] as Token;
      if (isPunct(t, "(") || isPunct(t, "[")) depth++;
      else if (isPunct(t, ")") || isPunct(t, "]")) depth--;
      else if (depth === 0 && isPunct(t, ",")) {
        out.push([start, j]);
        start = j + 1;
      }
    }
    out.push([start, end]);
    return out;
  }

  private instruction(
    mn: string,
    mnTok: Token,
    tokens: Token[],
    from: number,
    prefixes: number[],
    startOffset: number,
    stmtStart: number,
    stmtEnd: number,
  ): void {
    const ranges = this.splitRanges(tokens, from);
    const ops: Operand[] = ranges.map(([a, b]) => parseOperand(tokens, a, b, this));
    const env: EncodeEnv = {
      statementOffset: startOffset,
      prefixLen: prefixes.length,
      site: String(this.lineIndex),
      floor: (k, n) => this.pass.size(k, n),
      inFarProc: this.procs.length > 0 && !!this.procs[this.procs.length - 1]?.far,
      expandJcc: this.opts.expandJcc,
      curSeg: this.cur.base,
    };
    const bytes = encodeInstruction(env, mn, ops, { col: mnTok.col, endCol: mnTok.endCol });
    this.emit([...prefixes, ...bytes], stmtStart, stmtEnd, true);
  }

  private assign(tokens: Token[], i: number): void {
    const nameTok = tokens[i] as Token;
    const r = this.exprAt(tokens, i + 2, tokens.length - 1);
    if (!this.checkName(nameTok, "a symbol name")) return;
    this.define(this.mkSym(nameTok.text, nameTok, "const", r.value), true);
  }

  private directive(
    d: string,
    tokens: Token[],
    from: number,
    nameTok: Token | undefined,
    stmtStart: number,
    stmtEnd: number,
  ): void {
    const end = tokens.length - 1;
    const dirTok = (nameTok ? tokens[from - 1] : tokens[from - 1]) as Token;
    const size = DATA_SIZES[d];
    if (size !== undefined) {
      this.data(d, size, tokens, from, nameTok, dirTok, stmtStart, stmtEnd);
      return;
    }
    if (IGNORED_DIRECTIVES.has(d)) return;
    if (LATER_DIRECTIVES.has(d))
      throw new AsmError(
        `${d} is not supported: this emulator assembles 8086 code only`,
        dirTok.col,
        dirTok.endCol,
      );
    switch (d) {
      case "EQU": {
        if (!nameTok)
          throw new AsmError("EQU needs a name: NAME EQU value", dirTok.col, dirTok.endCol);
        if (from >= end) throw new AsmError("EQU needs a value", dirTok.col, dirTok.endCol);
        const r = this.exprAt(tokens, from, end);
        if (!this.checkName(nameTok, "a symbol name")) return;
        this.define(this.mkSym(nameTok.text, nameTok, "const", r.value));
        return;
      }
      case "ORG": {
        if (from >= end) throw new AsmError("ORG needs an address", dirTok.col, dirTok.endCol);
        const r = this.exprAt(tokens, from, end);
        if (r.value < 0n || r.value > 0xffffn)
          throw new AsmError(
            `ORG address ${r.value} out of range (0..FFFFh)`,
            (tokens[from] as Token).col,
            (tokens[end - 1] as Token).endCol,
          );
        this.cur.offset = Number(r.value);
        this.orgSeen = true;
        return;
      }
      case "SEGMENT": {
        if (!nameTok)
          throw new AsmError("SEGMENT needs a name: NAME SEGMENT", dirTok.col, dirTok.endCol);
        if (!this.checkName(nameTok, "a segment name")) return;
        let stack = false;
        let at: number | undefined;
        for (let j = from; j < end; j++) {
          const w = upperOf(tokens[j]);
          if (w === "STACK") stack = true;
          else if (w === "AT") {
            const r = this.exprAt(tokens, j + 1, end);
            at = Number(BigInt.asUintN(16, r.value));
            break;
          } else if (
            [
              "BYTE",
              "WORD",
              "PARA",
              "PAGE",
              "PUBLIC",
              "PRIVATE",
              "COMMON",
              "MEMORY",
              "USE16",
            ].includes(w) ||
            tokens[j]?.kind === "str"
          ) {
          } else if (w !== "") {
            throw new AsmError(
              `unknown SEGMENT option "${(tokens[j] as Token).text}"`,
              (tokens[j] as Token).col,
              (tokens[j] as Token).endCol,
            );
          }
        }
        const seg = this.openSegment(nameTok, { stack, ...(at !== undefined ? { at } : {}) });
        this.segStack.push(this.cur);
        this.cur = seg;
        return;
      }
      case "ENDS": {
        const prev = this.segStack.pop();
        if (!prev) throw new AsmError("ENDS without matching SEGMENT", dirTok.col, dirTok.endCol);
        if (
          nameTok &&
          this.cur.name.toLowerCase() !== nameTok.text.toLowerCase() &&
          !this.opts.caseSensitive
        )
          this.report(
            "error",
            nameTok.col,
            nameTok.endCol,
            `ENDS "${nameTok.text}" does not match open SEGMENT "${this.cur.name}"`,
          );
        this.cur = prev;
        return;
      }
      case "ASSUME": {
        const parts = this.splitRanges(tokens, from);
        if (parts.length === 0)
          throw new AsmError(
            "ASSUME needs segment register assignments (ASSUME CS:code, DS:data)",
            dirTok.col,
            dirTok.endCol,
          );
        for (const [a, b] of parts) {
          const r = REGISTERS.get(upperOf(tokens[a]));
          const ok =
            r?.seg &&
            isPunct(tokens[a + 1], ":") &&
            b - a >= 3 &&
            (tokens[a + 2] as Token).kind === "ident";
          if (!ok)
            throw new AsmError(
              'invalid ASSUME item; expected "segreg:segment-name" (for example ASSUME CS:code, DS:data)',
              (tokens[a] as Token | undefined)?.col ?? dirTok.col,
              (tokens[b - 1] as Token | undefined)?.endCol ?? dirTok.endCol,
            );
        }
        return;
      }
      case "PROC": {
        if (!nameTok)
          throw new AsmError("PROC needs a name: NAME PROC [NEAR|FAR]", dirTok.col, dirTok.endCol);
        let far = false;
        for (let j = from; j < end; j++) {
          const w = upperOf(tokens[j]);
          if (w === "FAR") far = true;
          else if (w === "NEAR" || w === "PUBLIC" || w === "PRIVATE") continue;
          else
            throw new AsmError(
              `unexpected "${(tokens[j] as Token).text}" after PROC`,
              (tokens[j] as Token).col,
              (tokens[j] as Token).endCol,
            );
        }
        this.defineLoc(nameTok, "proc", { far });
        this.procs.push({ name: nameTok.text, far });
        return;
      }
      case "ENDP": {
        const p = this.procs.pop();
        if (!p) throw new AsmError("ENDP without matching PROC", dirTok.col, dirTok.endCol);
        if (
          nameTok &&
          nameTok.text.toLowerCase() !== p.name.toLowerCase() &&
          !this.opts.caseSensitive
        )
          this.report(
            "error",
            nameTok.col,
            nameTok.endCol,
            `ENDP "${nameTok.text}" does not match open PROC "${p.name}"`,
          );
        return;
      }
      case "LABEL": {
        if (!nameTok)
          throw new AsmError("LABEL needs a name: NAME LABEL type", dirTok.col, dirTok.endCol);
        const w = upperOf(tokens[from]);
        const sizes: Record<string, number> = { BYTE: 1, WORD: 2, DWORD: 4, QWORD: 8 };
        if (w in sizes) {
          const sd = this.defineLoc(nameTok, "var");
          if (sd) sd.elemBytes = sizes[w] as number;
        } else if (w === "NEAR" || w === "FAR")
          this.defineLoc(nameTok, "label", { far: w === "FAR" });
        else
          throw new AsmError(
            "LABEL type must be BYTE, WORD, DWORD, QWORD, NEAR or FAR",
            dirTok.col,
            dirTok.endCol,
          );
        return;
      }
      case "END": {
        if (from < end) {
          const t = tokens[from] as Token;
          if (t.kind !== "ident" || end - from !== 1)
            throw new AsmError(
              "END operand must be a label (the program entry point)",
              t.col,
              (tokens[end - 1] as Token).endCol,
            );
          this.endName = t.text;
          // referencing marks a forward use so the label resolves in later passes
          this.pass.lookup(t.text);
        }
        this.ended = true;
        return;
      }
      case "ALIGN":
      case "EVEN": {
        let n = 2;
        if (d === "ALIGN") {
          if (from >= end)
            throw new AsmError("ALIGN needs a power of two", dirTok.col, dirTok.endCol);
          n = Number(this.exprAt(tokens, from, end).value);
          if (n < 1 || n > 4096 || (n & (n - 1)) !== 0)
            throw new AsmError(
              "ALIGN value must be a power of two up to 4096",
              (tokens[from] as Token).col,
              (tokens[end - 1] as Token).endCol,
            );
        }
        const pad = (n - (this.cur.offset % n)) % n;
        this.emit(new Array<number>(pad).fill(0x90), stmtStart, stmtEnd, true);
        return;
      }
      case ".MODEL": {
        this.modelName = upperOf(tokens[from]).toLowerCase();
        return;
      }
      case ".STACK": {
        let n = 1024;
        if (from < end) n = Number(this.exprAt(tokens, from, end).value);
        if (n < 0 || n > 0xffff)
          throw new AsmError("invalid stack size", dirTok.col, dirTok.endCol);
        const tok: Token = { kind: "ident", text: "STACK", col: dirTok.col, endCol: dirTok.endCol };
        const prev = this.cur;
        const seg = this.openSegment(tok, { stack: true });
        this.cur = seg;
        this.emit(new Array<number>(n).fill(0), stmtStart, stmtEnd);
        this.cur = prev;
        return;
      }
      case ".DATA":
      case ".CONST":
      case ".CODE": {
        const nm = d === ".CODE" ? "_TEXT" : d === ".DATA" ? "_DATA" : "CONST";
        const tok: Token = { kind: "ident", text: nm, col: dirTok.col, endCol: dirTok.endCol };
        this.cur = this.openSegment(tok);
        const alias = d === ".CODE" ? "@code" : d === ".DATA" ? "@data" : undefined;
        if (alias && !this.pass.symbols.has(alias)) {
          const a = this.mkSym(alias, tok, "segment", BigInt(this.cur.base));
          a.addr = this.cur.base * 16;
          this.define(a);
        }
        return;
      }
      case ".STARTUP": {
        const ds = this.pass.lookup("@data");
        const base = ds ? Number(ds.value) : 0;
        this.startup = { seg: this.cur.base, off: this.cur.offset };
        this.emit([0xb8, base & 0xff, (base >> 8) & 0xff, 0x8e, 0xd8], stmtStart, stmtEnd, true);
        return;
      }
      case ".EXIT": {
        let n = 0;
        if (from < end) n = Number(this.exprAt(tokens, from, end).value & 0xffn);
        this.emit([0xb8, n, 0x4c, 0xcd, 0x21], stmtStart, stmtEnd, true);
        return;
      }
      default:
        throw new AsmError(`directive ${d} is not supported`, dirTok.col, dirTok.endCol);
    }
  }

  // ── data ──
  private data(
    d: string,
    size: number,
    tokens: Token[],
    from: number,
    nameTok: Token | undefined,
    dirTok: Token,
    stmtStart: number,
    stmtEnd: number,
  ): void {
    if (size === 10)
      throw new AsmError("DT (10-byte) data is not supported", dirTok.col, dirTok.endCol);
    const ranges = this.splitRanges(tokens, from);
    if (ranges.length === 0)
      throw new AsmError(`${d} needs at least one value`, dirTok.col, dirTok.endCol);
    let sym: SymDef | undefined;
    if (nameTok) sym = this.defineLoc(nameTok, "var");
    else if (this.lineLabel) {
      sym = this.lineLabel;
      sym.kind = "var";
    }
    const bytes: number[] = [];
    let count = 0;
    for (const [a, b] of ranges) count += this.dataItem(d, size, tokens, a, b, bytes);
    if (sym) {
      sym.elemBytes = size;
      sym.count = count;
    }
    this.emit(bytes, stmtStart, stmtEnd);
  }

  private dataItem(
    d: string,
    size: number,
    tokens: Token[],
    a: number,
    b: number,
    out: number[],
  ): number {
    if (a >= b) {
      const c = (tokens[a] as Token | undefined) ?? (tokens[a - 1] as Token);
      throw new AsmError("value expected", c.col, c.endCol);
    }
    const first = tokens[a] as Token;
    const last = tokens[b - 1] as Token;
    if (b - a === 1 && isPunct(first, "?")) {
      for (let k = 0; k < size; k++) out.push(0);
      return 1;
    }
    // n DUP (...)
    let depth = 0;
    let dup = -1;
    for (let j = a; j < b; j++) {
      const t = tokens[j] as Token;
      if (isPunct(t, "(")) depth++;
      else if (isPunct(t, ")")) depth--;
      else if (depth === 0 && upperOf(t) === "DUP") {
        dup = j;
        break;
      }
    }
    if (dup >= 0) {
      if (dup === a)
        throw new AsmError("DUP needs a repeat count before it", first.col, first.endCol);
      if (!isPunct(tokens[dup + 1], "(") || !isPunct(tokens[b - 1], ")"))
        throw new AsmError(
          "DUP needs a parenthesised value list: count DUP (value, ...)",
          (tokens[dup] as Token).col,
          last.endCol,
        );
      const cnt = this.exprAt(tokens, a, dup);
      if (cnt.value < 0n || cnt.value > 0x100000n)
        throw new AsmError(
          `invalid DUP count ${cnt.value}`,
          first.col,
          (tokens[dup - 1] as Token).endCol,
        );
      const inner: number[] = [];
      let innerCount = 0;
      const innerRanges = this.splitRanges(this.sliceWithEnd(tokens, dup + 2, b - 1), 0);
      // splitRanges worked on a re-based slice; map back
      for (const [x, y] of innerRanges)
        innerCount += this.dataItem(d, size, tokens, x + dup + 2, y + dup + 2, inner);
      const n = Number(cnt.value);
      for (let k = 0; k < n; k++) for (const v of inner) out.push(v);
      return n * innerCount;
    }
    // string
    if (b - a === 1 && first.kind === "str" && size === 1) {
      const s = first.str ?? "";
      if (s.length === 0) throw new AsmError("empty string", first.col, first.endCol);
      for (const ch of s) {
        const code = ch.codePointAt(0) as number;
        if (code > 0xff)
          throw new AsmError(
            `character "${ch}" does not fit in a byte (only 8-bit characters are supported)`,
            first.col,
            first.endCol,
          );
        out.push(code);
      }
      return [...s].length;
    }
    // far pointer for DD: seg:off
    let colon = -1;
    depth = 0;
    for (let j = a; j < b; j++) {
      const t = tokens[j] as Token;
      if (isPunct(t, "(") || isPunct(t, "[")) depth++;
      else if (isPunct(t, ")") || isPunct(t, "]")) depth--;
      else if (depth === 0 && isPunct(t, ":")) colon = j;
    }
    let value: bigint;
    if (colon >= 0) {
      if (size !== 4)
        throw new AsmError("segment:offset values are only valid in DD", first.col, last.endCol);
      const s = this.exprAt(tokens, a, colon);
      const o = this.exprAt(tokens, colon + 1, b);
      value = (BigInt.asUintN(16, s.value) << 16n) | BigInt.asUintN(16, o.value);
    } else {
      const r = this.exprAt(tokens, a, b);
      value = r.value;
      const bits = BigInt(size * 8);
      const lo = -(1n << (bits - 1n));
      const hi = (1n << bits) - 1n;
      if (!r.unresolved && (value < lo || value > hi))
        throw new AsmError(
          `value ${value} out of range for ${d} (${lo}..${hi})`,
          first.col,
          last.endCol,
        );
    }
    const u = BigInt.asUintN(size * 8, value);
    for (let k = 0; k < size; k++) out.push(Number((u >> BigInt(8 * k)) & 0xffn));
    return 1;
  }

  /** Copy of tokens [a, b) terminated by an `end` token, so range helpers see a standalone list. */
  private sliceWithEnd(tokens: Token[], a: number, b: number): Token[] {
    const end = tokens[b] ?? (tokens[tokens.length - 1] as Token);
    return [...tokens.slice(a, b), { kind: "end", text: "", col: end.col, endCol: end.col }];
  }
}

// ───────────────────────────── driver ─────────────────────────────

/** Where the EXE image starts in linear memory: the first segment follows the 256-byte PSP. */
export function exeImageBase(loadSegment: number): number {
  return ((loadSegment + 0x10) & 0xffff) * 16;
}

function flatten(p: AssembledProgram, base: number, len: number): Uint8Array {
  const out = new Uint8Array(len);
  for (const c of p.chunks) {
    const at = c.loadAddr - base;
    if (at >= 0 && at + c.bytes.length <= len) out.set(c.bytes, at);
  }
  return out;
}

/**
 * Locate every 16-bit segment value in an EXE image by assembling the program a second time at a
 * different load segment: words that moved by exactly the load-segment delta are segment fixups.
 * Returns offsets (relative to the image start) of those words, or undefined if the two
 * assemblies do not line up.
 */
function findRelocations(
  a: AssembledProgram,
  b: AssembledProgram,
  loadA: number,
  loadB: number,
): number[] | undefined {
  const baseA = exeImageBase(loadA);
  const baseB = exeImageBase(loadB);
  const end = (p: AssembledProgram, base: number) =>
    p.chunks.reduce((m, c) => Math.max(m, c.loadAddr + c.bytes.length - base), 0);
  const len = end(a, baseA);
  if (len !== end(b, baseB) || a.chunks.length !== b.chunks.length) return undefined;
  const ia = flatten(a, baseA, len);
  const ib = flatten(b, baseB, len);
  const delta = (loadB - loadA) & 0xffff;
  const out: number[] = [];
  for (let i = 0; i + 1 < len; i++) {
    const wa = (ia[i] as number) | ((ia[i + 1] as number) << 8);
    const wb = (ib[i] as number) | ((ib[i + 1] as number) << 8);
    if (wa !== wb && ((wb - wa) & 0xffff) === delta) {
      out.push(i);
      i++;
    }
  }
  return out;
}

export function assembleX86(input: AssembleInputLike, dialectId: string): AssembledProgram {
  const prog = assembleOnce(input, dialectId);
  if (prog.format !== "exe" || prog.diagnostics.some((d) => d.severity === "error")) return prog;
  // EXE: record segment fixups (offsets of 16-bit segment words, relative to the image start).
  const ls = (prog.metadata?.loadSegment as number) ?? 0x0700;
  const shifted = ls < 0x8000 ? ls + 0x1000 : ls - 0x1000;
  const other = assembleOnce(input, dialectId, shifted);
  const relocs =
    other.format === "exe" && !other.diagnostics.some((d) => d.severity === "error")
      ? findRelocations(prog, other, ls, shifted)
      : undefined;
  if (prog.metadata) {
    prog.metadata.relocations = relocs ?? [];
    prog.metadata.imageBase = exeImageBase(ls);
    if (!relocs) prog.metadata.relocationsUnreliable = true;
  }
  return prog;
}

function assembleOnce(
  input: AssembleInputLike,
  dialectId: string,
  loadOverride?: number,
): AssembledProgram {
  const opts = parseOptions(input.options);
  if (loadOverride !== undefined) opts.loadSegment = loadOverride;
  const vfs = new VirtualFs({ ...BUILTIN_INCLUDES, ...input.files });
  const preSink = new DiagnosticSink();
  const pre = preprocess(
    vfs,
    input.entry,
    { lexer: X86_LEXER, caseSensitive: opts.caseSensitive },
    preSink,
  );
  const hdrSink = new DiagnosticSink();
  const hdr = prescan(pre.lines, hdrSink);

  let format: OutputFormat;
  if (hdr.formatDirective) format = hdr.formatDirective;
  else if (hdr.hasSegments || (hdr.model !== undefined && hdr.model !== "tiny")) format = "exe";
  else format = "com";
  const loadSegment = format === "boot" ? 0 : (loadOverride ?? hdr.loadSegment ?? opts.loadSegment);

  let last: State | undefined;
  const res = runPasses({
    maxPasses: opts.maxPasses,
    caseSensitive: opts.caseSensitive,
    runPass(pass) {
      const st = new State(pass, opts, hdr, format, loadSegment);
      last = st;
      for (let idx = 0; idx < pre.lines.length; idx++) {
        const pl = pre.lines[idx] as PreLine;
        st.lineIndex = idx;
        st.lineHadLabel = false;
        pass.out.beginLine(pl.file, pl.line, pl.text);
        const before = st.linear();
        try {
          if (pl.kind === "macro-call") st.statement(pl, true);
          else if (!pl.kind) st.statement(pl, false);
        } catch (e) {
          if (e instanceof AsmError) st.report("error", e.col, e.endCol, e.message);
          else throw e;
        }
        pass.out.endLine(st.lineHadLabel ? before : undefined);
      }
    },
  });
  const st = last as State;
  const pass = res.pass;
  const diagnostics = [...preSink.items, ...hdrSink.items, ...pass.diagnostics.items];
  const entryFile = input.entry;
  if (!res.converged)
    diagnostics.push({
      severity: "error",
      file: entryFile,
      line: 1,
      col: 0,
      message: `assembly did not converge after ${res.passes} passes (instruction sizes keep changing; check for circular size dependencies)`,
    });

  // entry
  let endLoc: { seg: number; off: number } | undefined;
  if (st.endName) {
    const s = pass.symbols.get(st.endName);
    if (s && (s.kind === "label" || s.kind === "proc"))
      endLoc = { seg: Number(s.extra?.seg ?? 0), off: Number(BigInt.asUintN(16, s.value)) };
    else
      diagnostics.push({
        severity: "error",
        file: entryFile,
        line: 1,
        col: 0,
        message: s
          ? `END operand "${st.endName}" is not a code label`
          : `END operand: undefined label "${st.endName}"`,
      });
  }
  const fi: FormatInput = {
    format,
    loadSegment,
    loadOffset: hdr.loadOffset ?? 0,
    headerRegs: hdr.regs,
    segments: st.segs.map((s) => ({
      name: s.name,
      base: s.base,
      maxOffset: s.maxOffset,
      stack: s.stack,
    })),
    orgSeen: st.orgSeen,
    totalBytes: st.totalBytes,
  };
  if (st.first) fi.first = st.first;
  if (endLoc) fi.endLoc = endLoc;
  if (st.startup) fi.startupLoc = st.startup;
  const fr = resolveFormat(fi);
  for (const w of fr.warnings)
    diagnostics.push({
      severity: "warning",
      file: w.file || entryFile,
      line: w.line,
      col: w.col,
      endCol: w.endCol,
      message: w.message,
    });

  const symbols = toAsmSymbols(pass.symbols);
  for (const m of pre.macros)
    symbols.push({
      name: m.name,
      kind: "macro",
      elemBytes: 1,
      count: 1,
      file: m.file,
      line: m.line,
    });
  const symbolSegments: Record<string, { seg: number; off: number }> = {};
  for (const s of pass.symbols.values()) {
    if (s.kind === "label" || s.kind === "var" || s.kind === "proc")
      symbolSegments[s.name] = {
        seg: Number(s.extra?.seg ?? 0),
        off: Number(BigInt.asUintN(16, s.value)),
      };
  }

  const sourceMap: SourceMapEntry[] = pass.out.sourceMap;
  const listing: ListingLine[] = pass.out.listing;
  return {
    arch: "x86",
    dialect: dialectId,
    format,
    chunks: pass.out.chunkList,
    entry: fr.entry,
    sourceMap,
    symbols,
    listing,
    diagnostics,
    metadata: {
      loadSegment,
      symbolSegments,
      outputFormat: format,
      passes: res.passes,
      segments: st.segs
        .filter((s) => s.name !== "" || s.maxOffset > 0)
        .map((s) => ({ name: s.name, seg: s.base, size: s.maxOffset, stack: s.stack })),
    },
  };
}

export { X86_PREFIX_WORDS };
