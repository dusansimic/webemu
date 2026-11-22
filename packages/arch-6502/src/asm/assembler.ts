import {
  AsmError,
  type AssembleInputLike,
  DiagnosticSink,
  type EvalEnv,
  type ExprConfig,
  ExprEvalError,
  ExprSyntaxError,
  evalExpr,
  type LexerConfig,
  type Pass,
  type PreLine,
  type PreprocessKeywords,
  parseExprAll,
  preprocess,
  runPasses,
  type SymDef,
  type Token,
  toAsmSymbols,
  tokenize,
  VirtualFs,
} from "@webemu/asm-kit";
import type { AssembledProgram, ListingLine, SourceMapEntry } from "@webemu/emu-core";
import { ARCH_6502_ID } from "../ids";
import { OPCODES } from "../opcodes";

export interface Asm6502Options {
  /** Address the code starts at when the source has no `.org`. Default `$0600`. */
  origin: number;
  /** Labels and constants are case-sensitive (like ca65). Mnemonics never are. Default true. */
  caseSensitive: boolean;
  /** Default 16. */
  maxPasses: number;
}

export const DEFAULT_ORIGIN = 0x0600;

export function parseOptions(raw: Record<string, unknown> | undefined): Asm6502Options {
  const o = raw ?? {};
  const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
  const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
  return {
    origin: num(o.origin, DEFAULT_ORIGIN) & 0xffff,
    caseSensitive: bool(o.caseSensitive, true),
    maxPasses: Math.max(2, Math.min(64, num(o.maxPasses, 16))),
  };
}

/** Tokenizer configuration: `$1F` / `%1010` literals come straight from the lexer. */
export const LEXER_6502: LexerConfig = {
  commentChars: [";"],
  stringDelims: ["'", '"'],
  identExtra: "?",
  identStartExtra: "@.",
  multiPunct: ["<<", ">>"],
  numberPrefixes: [
    { prefix: "$", radix: 16 },
    { prefix: "%", radix: 2 },
  ],
  // digit-first words are decimal only (hex needs a `$`)
  parseNumber: (word) => (/^[0-9]+$/.test(word) ? BigInt(word) : undefined),
};

/** ca65 spelling of the preprocessor structure words (`.macro name args` … `.endmacro`). */
export const PREPROCESS_KEYWORDS_6502: Partial<PreprocessKeywords> = {
  macro: [".macro"],
  endm: [".endmacro", ".endmac", ".endm"],
  local: [".local"],
  include: [".include"],
  nameBeforeMacro: false,
};

/** Expression grammar: `| ^ & << >> + - * /` with prefix `- + ~ < >` (low/high byte). */
export const EXPR_6502: ExprConfig = {
  levels: [["|"], ["^"], ["&"], ["<<", ">>"], ["+", "-"], ["*", "/"]],
  prefixOps: ["-", "+", "~", "<", ">"],
  wordOps: [],
};

const DIRECTIVES = [
  ".org",
  ".byte",
  ".byt",
  ".word",
  ".addr",
  ".res",
  ".ascii",
  ".asciiz",
  ".macro",
  ".endmacro",
  ".endmac",
  ".endm",
  ".local",
  ".include",
];

export const SYNTAX_WORDS = { directives: DIRECTIVES };

const ENTRY_LABELS = ["start", "main", "reset", "_start"];

// ───────────────────────────────── tokens ─────────────────────────────────

const isPunct = (t: Token | undefined, text: string): boolean =>
  t?.kind === "punct" && t.text === text;

const isRegIdent = (t: Token | undefined, names: string): boolean =>
  t?.kind === "ident" && names.includes(t.text.toUpperCase()) && t.text.length === 1;

/** Turn `*` in operand position into the location counter (`$` in asm-kit's expression syntax). */
export function resolveLocationStar(tokens: Token[]): Token[] {
  const out: Token[] = [];
  const operandBefore = () => {
    const t = out[out.length - 1];
    if (!t) return false;
    return t.kind === "num" || t.kind === "str" || t.kind === "ident" || isPunct(t, ")");
  };
  for (const t of tokens) {
    if (t.kind === "punct" && t.text === "*" && !operandBefore())
      out.push({ kind: "ident", text: "$", col: t.col, endCol: t.endCol });
    else out.push(t);
  }
  return out;
}

// ─────────────────────────────── operands ───────────────────────────────

type IndexKind = "plain" | "x" | "y";

type Operand =
  | { k: "none" }
  | { k: "acc" }
  | { k: "imm"; from: number; to: number }
  | { k: "ind"; from: number; to: number }
  | { k: "izx"; from: number; to: number }
  | { k: "izy"; from: number; to: number }
  | { k: "mem"; from: number; to: number; index: IndexKind; force?: "a" | "z" };

/** Index of the `)` matching the `(` at `open` (or -1). Tokens end with an `end` token. */
function matchParen(ops: Token[], open: number): number {
  let depth = 0;
  for (let i = open; i < ops.length; i++) {
    const t = ops[i] as Token;
    if (isPunct(t, "(")) depth++;
    else if (isPunct(t, ")") && --depth === 0) return i;
  }
  return -1;
}

/** Split `ops[from, to)` at top-level commas into ranges. */
function splitCommas(ops: Token[], from: number, to: number): [number, number][] {
  const parts: [number, number][] = [];
  let depth = 0;
  let start = from;
  for (let i = from; i < to; i++) {
    const t = ops[i] as Token;
    if (isPunct(t, "(")) depth++;
    else if (isPunct(t, ")")) depth--;
    else if (isPunct(t, ",") && depth === 0) {
      parts.push([start, i]);
      start = i + 1;
    }
  }
  parts.push([start, to]);
  return parts;
}

function parseOperand(ops: Token[], mn: string): Operand {
  const n = ops.length - 1; // real tokens (the last one is `end`)
  if (n === 0) return { k: "none" };
  const first = ops[0] as Token;
  if (n === 1 && isRegIdent(first, "A")) return { k: "acc" };
  if (isPunct(first, "#")) return { k: "imm", from: 1, to: n };
  let start = 0;
  let force: "a" | "z" | undefined;
  if (isRegIdent(first, "AZ") && isPunct(ops[1], ":")) {
    force = first.text.toLowerCase() === "a" ? "a" : "z";
    start = 2;
  }
  if (isPunct(ops[start], "(") && force === undefined) {
    const close = matchParen(ops, start);
    if (close === n - 1) {
      const inner = splitCommas(ops, start + 1, close);
      if (inner.length === 2) {
        const [a, b] = inner as [[number, number], [number, number]];
        if (b[1] - b[0] === 1 && isRegIdent(ops[b[0]], "X"))
          return { k: "izx", from: a[0], to: a[1] };
      }
      if (inner.length === 1) return { k: "ind", from: start + 1, to: close };
    } else if (close === n - 3 && isPunct(ops[close + 1], ",") && isRegIdent(ops[close + 2], "Y")) {
      return { k: "izy", from: start + 1, to: close };
    }
  }
  let end = n;
  let index: IndexKind = "plain";
  if (n - start >= 3 && isPunct(ops[n - 2], ",") && isRegIdent(ops[n - 1], "XY")) {
    index = (ops[n - 1] as Token).text.toUpperCase() === "X" ? "x" : "y";
    end = n - 2;
  }
  if (end <= start) throw new AsmError(`operand expected after ${mn}`, first.col, first.endCol);
  const m: Operand = { k: "mem", from: start, to: end, index };
  if (force) m.force = force;
  return m;
}

// ──────────────────────────────── assembler ────────────────────────────────

interface LabelInfo {
  def: SymDef;
}

class State {
  pc: number;
  scope = "";
  lineIndex = 0;
  pl!: PreLine;
  lineLabel: LabelInfo | undefined;
  first: number | undefined;
  lineHadLabel = false;

  constructor(
    readonly pass: Pass,
    readonly opts: Asm6502Options,
  ) {
    this.pc = opts.origin;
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
  private symKey(name: string): string {
    return name.startsWith("@") ? `${this.scope}.${name}` : name;
  }

  private position(): { file: string; line: number } {
    const o = this.pl.origin;
    return o ? { file: o.file, line: o.line } : { file: this.pl.file, line: this.pl.line };
  }

  private define(tok: Token, kind: "label" | "const", value: bigint): SymDef | undefined {
    const name = this.symKey(tok.text);
    const existing = this.pass.symbols.get(name);
    if (existing) {
      this.report(
        "error",
        tok.col,
        tok.endCol,
        `symbol "${tok.text}" is already defined (line ${existing.line})`,
      );
      return undefined;
    }
    const pos = this.position();
    const def: SymDef = {
      name,
      kind,
      value,
      elemBytes: 1,
      count: 1,
      file: pos.file,
      line: pos.line,
      col: tok.col,
    };
    if (kind === "label") def.addr = Number(value);
    this.pass.symbols.set(def);
    return def;
  }

  private evalEnv(): EvalEnv {
    return {
      lookup: (name) => this.pass.lookup(this.symKey(name))?.value,
      location: () => BigInt(this.pc),
      unary: (op, arg, ev) => {
        if (op === "<") return ev(arg) & 0xffn;
        if (op === ">") return (ev(arg) >> 8n) & 0xffn;
        return undefined;
      },
    };
  }

  /** Evaluate `ops[from, to)`. Unresolved symbols are reported and yield `unresolved`. */
  value(ops: Token[], from: number, to: number): { v: bigint; unresolved: boolean } {
    try {
      const e = parseExprAll(ops, from, to, EXPR_6502);
      return { v: evalExpr(e, this.evalEnv()), unresolved: false };
    } catch (err) {
      if (err instanceof ExprEvalError) {
        this.report("error", err.col, err.endCol, err.message);
        return { v: 0n, unresolved: err.undefinedSym !== undefined };
      }
      if (err instanceof ExprSyntaxError) throw new AsmError(err.message, err.col, err.endCol);
      throw err;
    }
  }

  /** Evaluate an expression that must be known right now (no forward references). */
  known(ops: Token[], from: number, to: number): bigint {
    const r = this.value(ops, from, to);
    if (r.unresolved) {
      const t = ops[from] as Token;
      throw new AsmError("value must be known at this point", t.col, (ops[to - 1] ?? t).endCol);
    }
    return r.v;
  }

  // ── emission ──
  emit(bytes: number[], colFrom: number, colTo: number): void {
    if (bytes.length === 0) return;
    if (this.pc + bytes.length > 0x10000) {
      throw new AsmError("code exceeds the 64 KiB address space", colFrom, colTo);
    }
    const o = this.pl.origin;
    const info = o
      ? {
          file: o.file,
          line: o.line,
          colFrom: o.colFrom,
          colTo: o.colTo,
          ...(this.pl.macroStack ? { macroStack: this.pl.macroStack } : {}),
        }
      : { file: this.pl.file, line: this.pl.line, colFrom, colTo };
    if (this.first === undefined) this.first = this.pc;
    this.pass.out.emit(this.pc, bytes, info);
    this.pc += bytes.length;
  }

  // ── statements ──
  statement(pl: PreLine, macroCall: boolean): void {
    this.pl = pl;
    this.lineLabel = undefined;
    const lex = tokenize(pl.text, LEXER_6502);
    if (lex.error) {
      this.report("error", lex.error.col, lex.error.endCol, lex.error.message);
      return;
    }
    const toks = lex.tokens;
    let i = 0;
    while (
      toks[i]?.kind === "ident" &&
      isPunct(toks[i + 1], ":") &&
      !(toks[i] as Token).text.startsWith(".")
    ) {
      this.defineLabel(toks[i] as Token);
      i += 2;
    }
    if (macroCall) return;
    const head = toks[i] as Token;
    if (head.kind === "end") return;
    if (isPunct(head, "*") && isPunct(toks[i + 1], "=")) {
      const ops = resolveLocationStar(toks.slice(i + 2));
      this.setOrigin(ops, head);
      return;
    }
    if (head.kind !== "ident")
      throw new AsmError(`unexpected "${head.text}"`, head.col, head.endCol);
    if (isPunct(toks[i + 1], "=")) {
      const ops = resolveLocationStar(toks.slice(i + 2));
      const r = this.value(ops, 0, ops.length - 1);
      this.define(head, "const", r.v);
      return;
    }
    const ops = resolveLocationStar(toks.slice(i + 1));
    if (head.text.startsWith(".")) this.directive(head, ops);
    else this.instruction(head, ops);
  }

  private defineLabel(tok: Token): void {
    if (!tok.text.startsWith("@") && !tok.text.startsWith("??")) this.scope = tok.text;
    const def = this.define(tok, "label", BigInt(this.pc));
    if (def) this.lineLabel = { def };
    this.lineHadLabel = true;
  }

  private setOrigin(ops: Token[], at: Token): void {
    if (ops.length <= 1) throw new AsmError("address expected", at.col, at.endCol);
    const v = this.known(ops, 0, ops.length - 1);
    if (v < 0n || v > 0xffffn) throw new AsmError("address out of range", at.col, at.endCol);
    this.pc = Number(v);
  }

  /** Mark the label on this line as a variable of `count` elements. */
  private markVar(elemBytes: number, count: number): void {
    const l = this.lineLabel;
    if (!l) return;
    const def: SymDef = { ...l.def, kind: "var", elemBytes, count };
    this.pass.symbols.set(def);
    this.lineLabel = { def };
  }

  private directive(head: Token, ops: Token[]): void {
    const name = head.text.toLowerCase();
    const n = ops.length - 1;
    const args = n === 0 ? [] : splitCommas(ops, 0, n);
    const endCol = (ops[n] as Token).col;
    switch (name) {
      case ".org":
        this.setOrigin(ops, head);
        return;
      case ".byte":
      case ".byt": {
        const bytes: number[] = [];
        for (const [a, b] of args) {
          const t = ops[a] as Token;
          if (b - a === 1 && t.kind === "str" && t.str !== undefined) {
            bytes.push(...this.stringBytes(t));
            continue;
          }
          const v = this.value(ops, a, b).v;
          if (v < -128n || v > 255n)
            this.report(
              "error",
              t.col,
              (ops[b - 1] as Token).endCol,
              `value ${v} does not fit in a byte`,
            );
          bytes.push(Number(BigInt.asUintN(8, v)));
        }
        this.markVar(1, bytes.length);
        this.emit(bytes, head.col, endCol);
        return;
      }
      case ".word":
      case ".addr": {
        const bytes: number[] = [];
        for (const [a, b] of args) {
          const t = ops[a] as Token;
          const v = this.value(ops, a, b).v;
          if (v < -32768n || v > 65535n)
            this.report(
              "error",
              t.col,
              (ops[b - 1] as Token).endCol,
              `value ${v} does not fit in a word`,
            );
          const w = Number(BigInt.asUintN(16, v));
          bytes.push(w & 0xff, w >>> 8);
        }
        this.markVar(2, bytes.length / 2);
        this.emit(bytes, head.col, endCol);
        return;
      }
      case ".ascii":
      case ".asciiz": {
        const bytes: number[] = [];
        for (const [a, b] of args) {
          const t = ops[a] as Token;
          if (b - a === 1 && t.kind === "str" && t.str !== undefined)
            bytes.push(...this.stringBytes(t));
          else throw new AsmError("string expected", t.col, (ops[b - 1] as Token).endCol);
        }
        if (name === ".asciiz") bytes.push(0);
        this.markVar(1, bytes.length);
        this.emit(bytes, head.col, endCol);
        return;
      }
      case ".res": {
        if (args.length < 1 || args.length > 2)
          throw new AsmError(
            ".res takes a count and an optional fill value",
            head.col,
            head.endCol,
          );
        const [a, b] = args[0] as [number, number];
        const count = this.known(ops, a, b);
        if (count < 0n || count > 0x10000n)
          throw new AsmError(`invalid .res count ${count}`, head.col, head.endCol);
        this.markVar(1, Number(count));
        if (args.length === 2) {
          const [c, d] = args[1] as [number, number];
          const fill = Number(BigInt.asUintN(8, this.value(ops, c, d).v));
          this.emit(new Array<number>(Number(count)).fill(fill), head.col, endCol);
        } else {
          if (this.pc + Number(count) > 0x10000)
            throw new AsmError("code exceeds the 64 KiB address space", head.col, head.endCol);
          this.pc += Number(count); // reserved, not emitted
        }
        return;
      }
      default:
        throw new AsmError(`unknown directive "${head.text}"`, head.col, head.endCol);
    }
  }

  private stringBytes(t: Token): number[] {
    const out: number[] = [];
    for (const ch of t.str ?? "") {
      const c = ch.codePointAt(0) ?? 0;
      if (c > 0xff)
        this.report("error", t.col, t.endCol, `character "${ch}" does not fit in a byte`);
      out.push(c & 0xff);
    }
    return out;
  }

  private instruction(head: Token, ops: Token[]): void {
    const mn = head.text.toUpperCase();
    const table = OPCODES[mn];
    if (!table)
      throw new AsmError(`unknown mnemonic or directive "${head.text}"`, head.col, head.endCol);
    const opnd = parseOperand(ops, mn);
    const endCol = Math.max((ops[ops.length - 1] as Token).col, head.endCol);
    const bad = (): never => {
      throw new AsmError(`${mn} does not support this addressing mode`, head.col, endCol);
    };
    const need = (mode: keyof typeof table): number => {
      const op = table[mode];
      if (op === undefined) return bad();
      return op;
    };
    const rangeCheck = (
      v: bigint,
      lo: bigint,
      hi: bigint,
      what: string,
      from: number,
      to: number,
    ) => {
      if (v < lo || v > hi)
        this.report(
          "error",
          (ops[from] as Token).col,
          (ops[to - 1] as Token).endCol,
          `${what} out of range (${v})`,
        );
    };
    const u8 = (v: bigint) => Number(BigInt.asUintN(8, v));
    const u16 = (v: bigint) => Number(BigInt.asUintN(16, v));
    switch (opnd.k) {
      case "none": {
        if (table.imp !== undefined) {
          // BRK keeps its padding byte so the return address (pc + 2) lands on real code
          this.emit(mn === "BRK" ? [table.imp, 0] : [table.imp], head.col, endCol);
        } else if (table.acc !== undefined) this.emit([table.acc], head.col, endCol);
        else throw new AsmError(`${mn} needs an operand`, head.col, head.endCol);
        return;
      }
      case "acc":
        this.emit([need("acc")], head.col, endCol);
        return;
      case "imm": {
        if (mn === "BRK") {
          const v = this.value(ops, opnd.from, opnd.to).v;
          rangeCheck(v, -128n, 255n, "signature byte", opnd.from, opnd.to);
          this.emit([need("imp"), u8(v)], head.col, endCol);
          return;
        }
        const op = need("imm");
        const v = this.value(ops, opnd.from, opnd.to).v;
        rangeCheck(v, -128n, 255n, "immediate value", opnd.from, opnd.to);
        this.emit([op, u8(v)], head.col, endCol);
        return;
      }
      case "ind": {
        const op = need("ind");
        const v = this.value(ops, opnd.from, opnd.to).v;
        rangeCheck(v, 0n, 0xffffn, "address", opnd.from, opnd.to);
        this.emit([op, u16(v) & 0xff, u16(v) >>> 8], head.col, endCol);
        return;
      }
      case "izx":
      case "izy": {
        const op = need(opnd.k);
        const v = this.value(ops, opnd.from, opnd.to).v;
        rangeCheck(v, 0n, 255n, "zero-page address", opnd.from, opnd.to);
        this.emit([op, u8(v)], head.col, endCol);
        return;
      }
      case "mem": {
        const r = this.value(ops, opnd.from, opnd.to);
        if (table.rel !== undefined) {
          if (opnd.index !== "plain" || opnd.force) bad();
          const target = u16(r.v);
          const off = r.unresolved ? 0 : target - (this.pc + 2);
          if (off < -128 || off > 127)
            this.report(
              "error",
              (ops[opnd.from] as Token).col,
              (ops[opnd.to - 1] as Token).endCol,
              `branch target out of range (${off > 0 ? "+" : ""}${off} bytes, limit -128..127)`,
            );
          this.emit([table.rel, off & 0xff], head.col, endCol);
          return;
        }
        const zpMode = opnd.index === "plain" ? "zp" : opnd.index === "x" ? "zpx" : "zpy";
        const absMode = opnd.index === "plain" ? "abs" : opnd.index === "x" ? "abx" : "aby";
        const zpOp = table[zpMode];
        const absOp = table[absMode];
        if (zpOp === undefined && absOp === undefined) bad();
        let useZp: boolean;
        if (opnd.force === "z") {
          if (zpOp === undefined) bad();
          useZp = true;
        } else if (opnd.force === "a") {
          if (absOp === undefined) bad();
          useZp = false;
        } else if (zpOp !== undefined && absOp !== undefined) {
          // unresolved (forward) values optimistically try zero page; sizes only ever grow
          const fits = r.unresolved || (r.v >= 0n && r.v <= 255n);
          useZp = this.pass.size(`${this.lineIndex}`, fits ? 2 : 3) === 2;
        } else useZp = zpOp !== undefined;
        if (useZp) {
          rangeCheck(r.v, 0n, 255n, "zero-page address", opnd.from, opnd.to);
          this.emit([zpOp as number, u8(r.v)], head.col, endCol);
        } else {
          rangeCheck(r.v, 0n, 0xffffn, "address", opnd.from, opnd.to);
          this.emit([absOp as number, u16(r.v) & 0xff, u16(r.v) >>> 8], head.col, endCol);
        }
        return;
      }
    }
  }
}

// ───────────────────────────────── driver ─────────────────────────────────

export function assemble6502(input: AssembleInputLike, dialectId: string): AssembledProgram {
  const opts = parseOptions(input.options);
  const vfs = new VirtualFs(input.files);
  const preSink = new DiagnosticSink();
  const pre = preprocess(
    vfs,
    input.entry,
    {
      lexer: LEXER_6502,
      keywords: PREPROCESS_KEYWORDS_6502,
      caseSensitive: opts.caseSensitive,
    },
    preSink,
  );

  let last: State | undefined;
  const res = runPasses({
    maxPasses: opts.maxPasses,
    caseSensitive: opts.caseSensitive,
    runPass(pass) {
      const st = new State(pass, opts);
      last = st;
      for (let idx = 0; idx < pre.lines.length; idx++) {
        const pl = pre.lines[idx] as PreLine;
        st.lineIndex = idx;
        st.lineHadLabel = false;
        pass.out.beginLine(pl.file, pl.line, pl.text);
        const before = st.pc;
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
  const diagnostics = [...preSink.items, ...pass.diagnostics.items];
  if (!res.converged)
    diagnostics.push({
      severity: "error",
      file: input.entry,
      line: 1,
      col: 0,
      message: `assembly did not converge after ${res.passes} passes`,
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

  let entry = st.first ?? opts.origin;
  for (const name of ENTRY_LABELS) {
    const s = [...pass.symbols.values()].find(
      (d) => d.kind === "label" && d.name.toLowerCase() === name,
    );
    if (s?.addr !== undefined) {
      entry = s.addr;
      break;
    }
  }

  const sourceMap: SourceMapEntry[] = pass.out.sourceMap;
  const listing: ListingLine[] = pass.out.listing;
  return {
    arch: ARCH_6502_ID,
    dialect: dialectId,
    format: "bin",
    chunks: pass.out.chunkList,
    entry: { pc: entry },
    sourceMap,
    symbols,
    listing,
    diagnostics,
    metadata: { passes: res.passes },
  };
}
