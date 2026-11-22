import type { Token } from "./lexer";

export type Expr =
  | { k: "num"; v: bigint; col: number; endCol: number }
  | { k: "sym"; name: string; col: number; endCol: number }
  | { k: "loc"; col: number; endCol: number }
  | { k: "un"; op: string; arg: Expr; col: number; endCol: number }
  | { k: "bin"; op: string; l: Expr; r: Expr; col: number; endCol: number };

export interface ExprConfig {
  /** Binary operator precedence levels, lowest first. Word operators are matched case-insensitively. */
  levels: string[][];
  /** Symbolic or word prefix operators handled at unary level (`+`, `-`, `NOT`, `OFFSET`, …). */
  prefixOps: string[];
  /** Word operators that are valid in binary position (subset of `levels`, for ident detection). */
  wordOps: string[];
}

/** MASM-like precedence: OR XOR < AND < comparisons < + - < * / MOD SHL SHR < unary. */
export const masmExprConfig: ExprConfig = {
  levels: [
    ["OR", "XOR"],
    ["AND"],
    ["EQ", "NE", "LT", "LE", "GT", "GE"],
    ["+", "-"],
    ["*", "/", "MOD", "SHL", "SHR"],
  ],
  prefixOps: ["+", "-", "NOT"],
  wordOps: ["OR", "XOR", "AND", "EQ", "NE", "LT", "LE", "GT", "GE", "MOD", "SHL", "SHR"],
};

export class ExprSyntaxError extends Error {
  constructor(
    message: string,
    readonly col: number,
    readonly endCol: number,
  ) {
    super(message);
  }
}

export class ExprEvalError extends Error {
  constructor(
    message: string,
    readonly col: number,
    readonly endCol: number,
    /** Set when the failure is just an unresolved symbol (maybe a forward reference). */
    readonly undefinedSym?: string,
  ) {
    super(message);
  }
}

export interface ExprCursor {
  tokens: Token[];
  i: number;
}

function opText(t: Token | undefined): string | undefined {
  if (!t) return undefined;
  if (t.kind === "punct") return t.text;
  if (t.kind === "ident") return t.text.toUpperCase();
  return undefined;
}

/**
 * Parse an expression starting at `cur.i`; stops at the first token that cannot continue it
 * (e.g. `,` `)` `]` or an unknown identifier) and leaves `cur.i` pointing there.
 */
export function parseExpr(cur: ExprCursor, cfg: ExprConfig = masmExprConfig): Expr {
  const levelOf = new Map<string, number>();
  cfg.levels.forEach((ops, i) => {
    for (const o of ops) levelOf.set(o, i);
  });
  const prefix = new Set(cfg.prefixOps);

  const peek = () => cur.tokens[cur.i];
  const binOp = (level: number): string | undefined => {
    const t = peek();
    const o = opText(t);
    if (o === undefined || levelOf.get(o) !== level) return undefined;
    if (t?.kind === "ident" && !cfg.wordOps.includes(o)) return undefined;
    return o;
  };

  const parseLevel = (level: number): Expr => {
    if (level >= cfg.levels.length) return parseUnary();
    let left = parseLevel(level + 1);
    for (;;) {
      const o = binOp(level);
      if (o === undefined) return left;
      cur.i++;
      const right = parseLevel(level + 1);
      left = { k: "bin", op: o, l: left, r: right, col: left.col, endCol: right.endCol };
    }
  };

  const parseUnary = (): Expr => {
    const t = peek();
    if (!t || t.kind === "end") {
      const col = t?.col ?? 0;
      throw new ExprSyntaxError("expression expected", col, col + 1);
    }
    const o = opText(t);
    if (o !== undefined && prefix.has(o) && !(t.kind === "ident" && levelOf.has(o))) {
      cur.i++;
      const arg = parseUnary();
      return { k: "un", op: o, arg, col: t.col, endCol: arg.endCol };
    }
    return parsePrimary();
  };

  const parsePrimary = (): Expr => {
    const t = peek() as Token;
    if (t.kind === "num" && t.value !== undefined) {
      cur.i++;
      return { k: "num", v: t.value, col: t.col, endCol: t.endCol };
    }
    if (t.kind === "str") {
      if (t.value === undefined)
        throw new ExprSyntaxError(
          t.str === "" ? "empty character literal" : "string too long to be used as a number",
          t.col,
          t.endCol,
        );
      cur.i++;
      return { k: "num", v: t.value, col: t.col, endCol: t.endCol };
    }
    if (t.kind === "ident") {
      cur.i++;
      if (t.text === "$") return { k: "loc", col: t.col, endCol: t.endCol };
      return { k: "sym", name: t.text, col: t.col, endCol: t.endCol };
    }
    if (t.kind === "punct" && t.text === "(") {
      cur.i++;
      const e = parseLevel(0);
      const close = peek();
      if (close?.kind !== "punct" || close.text !== ")")
        throw new ExprSyntaxError(
          'missing ")"',
          close?.col ?? t.col,
          Math.max(close?.endCol ?? t.endCol, (close?.col ?? t.col) + 1),
        );
      cur.i++;
      return { ...e, col: t.col, endCol: close.endCol };
    }
    throw new ExprSyntaxError(`unexpected "${t.text}" in expression`, t.col, t.endCol);
  };

  return parseLevel(0);
}

export interface EvalEnv {
  /** Value of a symbol or `undefined` when unresolved. */
  lookup(name: string): bigint | undefined;
  /** Current location counter (`$`). */
  location(): bigint;
  /** Dialect hook for prefix word operators (OFFSET, SEG, TYPE, LENGTH, SIZE, HIGH, LOW …). */
  unary?(op: string, arg: Expr, evalArg: (e: Expr) => bigint): bigint | undefined;
}

export function evalExpr(e: Expr, env: EvalEnv): bigint {
  const ev = (x: Expr): bigint => evalExpr(x, env);
  switch (e.k) {
    case "num":
      return e.v;
    case "loc":
      return env.location();
    case "sym": {
      const v = env.lookup(e.name);
      if (v === undefined)
        throw new ExprEvalError(`undefined symbol "${e.name}"`, e.col, e.endCol, e.name);
      return v;
    }
    case "un": {
      if (e.op === "-") return -ev(e.arg);
      if (e.op === "+") return ev(e.arg);
      if (e.op === "NOT" || e.op === "~") return ~ev(e.arg);
      const r = env.unary?.(e.op, e.arg, ev);
      if (r === undefined)
        throw new ExprEvalError(`unsupported operator "${e.op}"`, e.col, e.endCol);
      return r;
    }
    case "bin": {
      const a = ev(e.l);
      const b = ev(e.r);
      switch (e.op) {
        case "+":
          return a + b;
        case "-":
          return a - b;
        case "*":
          return a * b;
        case "/":
        case "MOD":
        case "%":
          if (b === 0n) throw new ExprEvalError("division by zero", e.col, e.endCol);
          return e.op === "/" ? a / b : a % b;
        case "SHL":
        case "<<":
        case "SHR":
        case ">>": {
          if (b < 0n || b > 4096n) throw new ExprEvalError("invalid shift count", e.col, e.endCol);
          return e.op === "SHL" || e.op === "<<" ? a << b : a >> b;
        }
        case "AND":
        case "&":
          return a & b;
        case "OR":
        case "|":
          return a | b;
        case "XOR":
        case "^":
          return a ^ b;
        case "EQ":
        case "==":
          return a === b ? -1n : 0n;
        case "NE":
        case "!=":
        case "<>":
          return a !== b ? -1n : 0n;
        case "LT":
          return a < b ? -1n : 0n;
        case "LE":
          return a <= b ? -1n : 0n;
        case "GT":
          return a > b ? -1n : 0n;
        case "GE":
          return a >= b ? -1n : 0n;
        default:
          throw new ExprEvalError(`unsupported operator "${e.op}"`, e.col, e.endCol);
      }
    }
  }
}

/** Visit all nodes (pre-order, left to right). Return `false` from `f` to skip children. */
export function walkExpr(e: Expr, f: (n: Expr) => boolean | undefined): void {
  if (f(e) === false) return;
  if (e.k === "un") walkExpr(e.arg, f);
  else if (e.k === "bin") {
    walkExpr(e.l, f);
    walkExpr(e.r, f);
  }
}

/** Parse a whole token slice as one expression; errors if tokens are left over. */
export function parseExprAll(
  tokens: Token[],
  from: number,
  to: number,
  cfg: ExprConfig = masmExprConfig,
): Expr {
  const slice = tokens.slice(from, to);
  const last = slice[slice.length - 1];
  const endTok: Token = {
    kind: "end",
    text: "",
    col: last?.endCol ?? tokens[from]?.col ?? 0,
    endCol: last?.endCol ?? tokens[from]?.col ?? 0,
  };
  const cur: ExprCursor = { tokens: [...slice, endTok], i: 0 };
  const e = parseExpr(cur, cfg);
  const t = cur.tokens[cur.i];
  if (t && t.kind !== "end")
    throw new ExprSyntaxError(`unexpected "${t.text}" in expression`, t.col, t.endCol);
  return e;
}
