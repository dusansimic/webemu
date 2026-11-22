import type { SymDef } from "@webemu/asm-kit";
import {
  AsmError,
  type Expr,
  type ExprConfig,
  ExprEvalError,
  masmExprConfig,
  parseExprAll,
  type Token,
  walkExpr,
} from "@webemu/asm-kit";
import { LATER_CPU_REGISTERS, type RegInfo, regInfo } from "./registers";

interface Base {
  col: number;
  endCol: number;
}
export interface RegOp extends Base {
  k: "reg";
  reg: RegInfo;
}
export interface ImmOp extends Base {
  k: "imm";
  value: bigint;
  unresolved: boolean;
  expr: Expr;
  modifier?: "short" | "near" | "far";
  /** Set when the expression is a bare symbol. */
  sym?: SymDef;
  /** Explicit `BYTE PTR` etc. before an immediate (used by `push word ptr 5`-like misuse). */
  size: number;
}
export interface MemOp extends Base {
  k: "mem";
  /** Size in bytes; 0 when unknown. */
  size: number;
  /** True when the size came from a variable's declaration rather than `PTR`. */
  sizeFromVar: boolean;
  base?: RegInfo;
  index?: RegInfo;
  disp: bigint;
  hasDisp: boolean;
  unresolved: boolean;
  seg?: RegInfo;
  varName?: string;
  modifier?: "short" | "near" | "far";
}
export interface FarOp extends Base {
  k: "far";
  seg: bigint;
  off: bigint;
  unresolved: boolean;
}
export type Operand = RegOp | ImmOp | MemOp | FarOp;

export interface OperandEnv {
  lookupSym(name: string): SymDef | undefined;
  /** Evaluate (reporting undefined symbols / math errors as diagnostics, returning 0). */
  evalNum(e: Expr): { value: bigint; unresolved: boolean };
}

export const X86_PREFIX_WORDS = [
  "OFFSET",
  "SEG",
  "TYPE",
  "LENGTH",
  "LENGTHOF",
  "SIZE",
  "SIZEOF",
  "HIGH",
  "LOW",
];

export const x86ExprConfig: ExprConfig = {
  ...masmExprConfig,
  prefixOps: [...masmExprConfig.prefixOps, ...X86_PREFIX_WORDS],
};

const SIZE_WORDS: Record<string, number> = {
  BYTE: 1,
  WORD: 2,
  DWORD: 4,
  FWORD: 6,
  QWORD: 8,
  TBYTE: 10,
};

const isPunct = (t: Token | undefined, s: string) => t?.kind === "punct" && t.text === s;
const upper = (t: Token | undefined) => (t?.kind === "ident" ? t.text.toUpperCase() : "");

function checkRegWord(t: Token): RegInfo | undefined {
  const r = regInfo(t.text);
  if (r) return r;
  if (t.kind === "ident" && LATER_CPU_REGISTERS.has(t.text.toUpperCase()))
    throw new AsmError(
      `register ${t.text.toUpperCase()} does not exist on the 8086`,
      t.col,
      t.endCol,
    );
  return undefined;
}

interface Term {
  sign: 1 | -1;
  from: number;
  to: number;
}

interface Collected {
  regs: { reg: RegInfo; tok: Token }[];
  terms: Term[];
  seg?: RegInfo;
  hasBracket: boolean;
}

function matching(tokens: Token[], open: number, to: number, o: string, c: string): number {
  let depth = 0;
  for (let j = open; j < to; j++) {
    if (isPunct(tokens[j], o)) depth++;
    else if (isPunct(tokens[j], c)) {
      depth--;
      if (depth === 0) return j;
    }
  }
  const t = tokens[open] as Token;
  throw new AsmError(`missing "${c}"`, t.col, t.endCol);
}

function collect(tokens: Token[], from: number, to: number, sign: 1 | -1, out: Collected): void {
  // optional segment override inside brackets: [es:bx]
  const t0 = tokens[from];
  if (t0 && t0.kind === "ident" && isPunct(tokens[from + 1], ":")) {
    const r = regInfo(t0.text);
    if (r?.seg) {
      out.seg = r;
      from += 2;
    }
  }
  let start = from;
  let curSign = sign;
  const flush = (end: number) => {
    if (end > start) out.terms.push({ sign: curSign, from: start, to: end });
  };
  let depth = 0;
  for (let i = from; i < to; i++) {
    const t = tokens[i] as Token;
    if (isPunct(t, "(")) depth++;
    else if (isPunct(t, ")")) depth--;
    else if (depth === 0 && isPunct(t, "[")) {
      flush(i);
      const j = matching(tokens, i, to, "[", "]");
      out.hasBracket = true;
      collect(tokens, i + 1, j, curSign, out);
      i = j;
      start = j + 1;
      curSign = sign;
    } else if (depth === 0 && (isPunct(t, "+") || isPunct(t, "-")) && i > from) {
      const p = tokens[i - 1] as Token;
      const binary =
        p.kind === "num" ||
        p.kind === "ident" ||
        p.kind === "str" ||
        isPunct(p, ")") ||
        isPunct(p, "]");
      if (binary) {
        flush(i);
        curSign = (t.text === "-" ? -sign : sign) as 1 | -1;
        start = i + 1;
      }
    }
  }
  flush(to);
  // lone registers become base/index
  const kept: Term[] = [];
  for (const term of out.terms) {
    const tok = tokens[term.from] as Token;
    if (term.to - term.from === 1 && tok.kind === "ident") {
      const r = checkRegWord(tok);
      if (r) {
        if (term.sign < 0)
          throw new AsmError("a register cannot be subtracted in an address", tok.col, tok.endCol);
        out.regs.push({ reg: r, tok });
        continue;
      }
    }
    for (let k = term.from; k < term.to; k++) {
      const tk = tokens[k] as Token;
      if (tk.kind === "ident" && checkRegWord(tk))
        throw new AsmError(
          `register ${tk.text.toUpperCase()} cannot be used inside an address expression (8086 allows only [BX|BP] + [SI|DI] + displacement)`,
          tk.col,
          tk.endCol,
        );
    }
    kept.push(term);
  }
  out.terms = kept;
}

/** True when the expression references a variable's memory (outside OFFSET/SEG/TYPE/…). */
function findVar(e: Expr, env: OperandEnv): SymDef | undefined {
  let found: SymDef | undefined;
  walkExpr(e, (n) => {
    if (found) return false;
    if (n.k === "un" && X86_PREFIX_WORDS.includes(n.op)) return false;
    if (n.k === "sym") {
      const s = env.lookupSym(n.name);
      if (s && s.kind === "var") found = s;
    }
    return undefined;
  });
  return found;
}

/** Parse the tokens `[from, to)` of one operand. */
export function parseOperand(tokens: Token[], from: number, to: number, env: OperandEnv): Operand {
  const first = tokens[from];
  if (!first || from >= to) {
    const c = tokens[to]?.col ?? first?.col ?? 0;
    throw new AsmError("operand expected", c, c + 1);
  }
  const col = first.col;
  const endCol = (tokens[to - 1] as Token).endCol;
  let size = 0;
  let modifier: "short" | "near" | "far" | undefined;
  let segOv: RegInfo | undefined;
  let i = from;
  for (;;) {
    const t = tokens[i] as Token;
    if (i >= to) break;
    const u = upper(t);
    const sz = SIZE_WORDS[u];
    if (sz !== undefined && !isPunct(tokens[i + 1], ":")) {
      size = sz;
      i++;
      if (upper(tokens[i]) === "PTR") i++;
      continue;
    }
    if (u === "SHORT" || u === "NEAR" || u === "FAR") {
      modifier = u.toLowerCase() as "short" | "near" | "far";
      i++;
      if (upper(tokens[i]) === "PTR") i++;
      continue;
    }
    if (t.kind === "ident" && isPunct(tokens[i + 1], ":")) {
      const r = regInfo(t.text);
      if (r?.seg) {
        segOv = r;
        i += 2;
        continue;
      }
    }
    break;
  }
  if (i >= to) throw new AsmError("operand expected after size/segment prefix", col, endCol);

  // register
  const rt = tokens[i] as Token;
  if (i + 1 === to && rt.kind === "ident") {
    const r = checkRegWord(rt);
    if (r) {
      if (size || segOv)
        throw new AsmError(
          `"PTR" or segment override cannot be applied to register ${r.name}`,
          col,
          endCol,
        );
      return { k: "reg", reg: r, col, endCol };
    }
  }

  // seg:off pair (not inside brackets)
  let depth = 0;
  let colonAt = -1;
  for (let j = i; j < to; j++) {
    const t = tokens[j] as Token;
    if (isPunct(t, "(") || isPunct(t, "[")) depth++;
    else if (isPunct(t, ")") || isPunct(t, "]")) depth--;
    else if (depth === 0 && isPunct(t, ":")) {
      colonAt = j;
      break;
    }
  }
  if (colonAt >= 0) {
    if (colonAt === i || colonAt + 1 >= to)
      throw new AsmError('expected "segment:offset"', col, endCol);
    let se: Expr;
    let oe: Expr;
    try {
      se = parseExprAll(tokens, i, colonAt, x86ExprConfig);
      oe = parseExprAll(tokens, colonAt + 1, to, x86ExprConfig);
    } catch (err) {
      throw wrap(err);
    }
    const a = env.evalNum(se);
    const b = env.evalNum(oe);
    return {
      k: "far",
      seg: a.value,
      off: b.value,
      unresolved: a.unresolved || b.unresolved,
      col,
      endCol,
    };
  }

  const hasBracket = tokens.slice(i, to).some((t) => isPunct(t, "["));
  if (hasBracket) {
    const c: Collected = { regs: [], terms: [], hasBracket: false };
    if (segOv) c.seg = segOv;
    collect(tokens, i, to, 1, c);
    let base: RegInfo | undefined;
    let index: RegInfo | undefined;
    for (const { reg, tok } of c.regs) {
      if (reg.size !== 16 || reg.seg)
        throw new AsmError(
          `${reg.name} cannot be used in an address (8086 allows BX, BP, SI, DI)`,
          tok.col,
          tok.endCol,
        );
      if (reg.name === "BX" || reg.name === "BP") {
        if (base)
          throw new AsmError(
            base.name === reg.name
              ? `${reg.name} used twice in an address`
              : "BX and BP cannot be combined in one address",
            tok.col,
            tok.endCol,
          );
        base = reg;
      } else if (reg.name === "SI" || reg.name === "DI") {
        if (index)
          throw new AsmError(
            index.name === reg.name
              ? `${reg.name} used twice in an address`
              : "SI and DI cannot be combined in one address",
            tok.col,
            tok.endCol,
          );
        index = reg;
      } else
        throw new AsmError(
          `${reg.name} cannot be used in an address (8086 allows BX, BP, SI, DI)`,
          tok.col,
          tok.endCol,
        );
    }
    let disp = 0n;
    let unresolved = false;
    let varSym: SymDef | undefined;
    for (const term of c.terms) {
      let e: Expr;
      try {
        e = parseExprAll(tokens, term.from, term.to, x86ExprConfig);
      } catch (err) {
        throw wrap(err);
      }
      varSym ??= findVar(e, env);
      const r = env.evalNum(e);
      unresolved ||= r.unresolved;
      disp += BigInt(term.sign) * r.value;
    }
    const m: MemOp = {
      k: "mem",
      size: size || varSym?.elemBytes || 0,
      sizeFromVar: size === 0 && !!varSym,
      disp,
      hasDisp: c.terms.length > 0,
      unresolved,
      col,
      endCol,
    };
    if (base) m.base = base;
    if (index) m.index = index;
    if (c.seg) m.seg = c.seg;
    if (varSym) m.varName = varSym.name;
    if (modifier) m.modifier = modifier;
    return m;
  }

  // plain expression: immediate, or direct memory when it names a variable
  let e: Expr;
  try {
    e = parseExprAll(tokens, i, to, x86ExprConfig);
  } catch (err) {
    throw wrap(err);
  }
  const varSym = findVar(e, env);
  const r = env.evalNum(e);
  if (varSym || segOv) {
    const m: MemOp = {
      k: "mem",
      size: size || varSym?.elemBytes || 0,
      sizeFromVar: size === 0 && !!varSym,
      disp: r.value,
      hasDisp: true,
      unresolved: r.unresolved,
      col,
      endCol,
    };
    if (segOv) m.seg = segOv;
    if (varSym) m.varName = varSym.name;
    if (modifier) m.modifier = modifier;
    return m;
  }
  const im: ImmOp = {
    k: "imm",
    value: r.value,
    unresolved: r.unresolved,
    expr: e,
    col,
    endCol,
    size,
  };
  if (modifier) im.modifier = modifier;
  if (e.k === "sym") {
    const s = env.lookupSym(e.name);
    if (s) im.sym = s;
  }
  return im;
}

function wrap(err: unknown): Error {
  if (err instanceof AsmError) return err;
  if (err instanceof ExprEvalError || (err as { col?: number }).col !== undefined) {
    const e = err as { message: string; col: number; endCol: number };
    return new AsmError(e.message, e.col, e.endCol);
  }
  return err as Error;
}
