import type { ParseError } from "./types";

export type ValueFormat = "hex" | "udec" | "sdec" | "oct" | "bin" | "ascii";

export interface FormatOptions {
  /** Group binary digits by nibble, separated by spaces. */
  groupBin?: boolean;
  /** Add `0x` / `0b` / `0o` prefixes to hex / bin / oct. */
  prefix?: boolean;
  /** Zero-pad hex/bin/oct to the full width of `bits` (default true). */
  pad?: boolean;
}

/** Truncate `v` to `bits` bits (two's-complement wrap). */
export function maskBits(v: bigint, bits: number): bigint {
  return BigInt.asUintN(bits, v);
}

/** Interpret the low `bits` bits of `v` as a signed two's-complement number. */
export function toSigned(v: bigint, bits: number): bigint {
  return BigInt.asIntN(bits, v);
}

/** Format `v` as the unsigned/signed/ascii/... text for a `bits`-wide value. */
export function formatValue(
  v: bigint,
  bits: number,
  fmt: ValueFormat,
  opts: FormatOptions = {},
): string {
  const u = maskBits(v, bits);
  const pad = opts.pad ?? true;
  switch (fmt) {
    case "hex": {
      const s = u.toString(16).toUpperCase();
      return (opts.prefix ? "0x" : "") + (pad ? s.padStart(Math.ceil(bits / 4), "0") : s);
    }
    case "udec":
      return u.toString(10);
    case "sdec":
      return toSigned(u, bits).toString(10);
    case "oct": {
      const s = u.toString(8);
      return (opts.prefix ? "0o" : "") + (pad ? s.padStart(Math.ceil(bits / 3), "0") : s);
    }
    case "bin": {
      let s = u.toString(2);
      if (pad) s = s.padStart(bits, "0");
      if (opts.groupBin) {
        const groups: string[] = [];
        for (let end = s.length; end > 0; end -= 4)
          groups.unshift(s.slice(Math.max(0, end - 4), end));
        s = groups.join(" ");
      }
      return (opts.prefix ? "0b" : "") + s;
    }
    case "ascii": {
      const n = Math.ceil(bits / 8);
      let out = "";
      for (let i = n - 1; i >= 0; i--) {
        const b = Number((u >> BigInt(i * 8)) & 0xffn);
        out += b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : "·";
      }
      return out;
    }
  }
}

// ─────────────────────────────────── parsing ─────────────────────────────────

export type ParseResult = { ok: true; value: bigint } | ParseError;

type Tok =
  | { t: "num"; v: bigint; pos: number }
  | { t: "op"; v: string; pos: number }
  | { t: "end"; pos: number };

class ParseFail extends Error {}

function fail(msg: string): never {
  throw new ParseFail(msg);
}

/** Parse a single numeric word such as `1Ah`, `0x1A`, `101b`, `0b101`, `17o`, `42`. */
export function parseNumberWord(word: string): bigint | undefined {
  const w = word.toLowerCase();
  if (/^0x[0-9a-f]+$/.test(w)) return BigInt(w);
  if (/^[0-9][0-9a-f]*h$/.test(w)) return BigInt(`0x${w.slice(0, -1)}`);
  if (/^0b[01]+$/.test(w)) return BigInt(w);
  if (/^[01]+b$/.test(w)) return BigInt(`0b${w.slice(0, -1)}`);
  if (/^[0-7]+[oq]$/.test(w)) return BigInt(`0o${w.slice(0, -1)}`);
  if (/^[0-9]+d?$/.test(w)) return BigInt(w.replace(/d$/, ""));
  return undefined;
}

/** True when the previous token ends an operand (so `%` is the modulo operator). */
function endsOperand(toks: Tok[]): boolean {
  const last = toks[toks.length - 1];
  return !!last && (last.t === "num" || (last.t === "op" && last.v === ")"));
}

function tokenize(text: string): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  while (i < text.length) {
    const c = text.charAt(i);
    if (/\s/.test(c)) {
      i++;
    } else if (c === "'" || c === '"') {
      const close = text.indexOf(c, i + 1);
      if (close < 0) fail("unterminated character literal");
      const body = text.slice(i + 1, close);
      if (body.length === 0) fail("empty character literal");
      let v = 0n;
      for (const ch of body) {
        const code = ch.codePointAt(0) ?? 0;
        if (code > 0xff) fail(`character "${ch}" is outside 8-bit range`);
        v = (v << 8n) | BigInt(code);
      }
      toks.push({ t: "num", v, pos: i });
      i = close + 1;
    } else if (c === "$" && /[0-9A-Fa-f]/.test(text.charAt(i + 1))) {
      let j = i + 1;
      while (j < text.length && /[0-9A-Za-z_]/.test(text.charAt(j))) j++;
      const word = text.slice(i, j);
      if (!/^[0-9A-Fa-f_]+$/.test(word.slice(1))) fail(`invalid number "${word}"`);
      toks.push({ t: "num", v: BigInt(`0x${word.slice(1).replace(/_/g, "")}`), pos: i });
      i = j;
    } else if (c === "%" && /[01]/.test(text.charAt(i + 1)) && !endsOperand(toks)) {
      let j = i + 1;
      while (j < text.length && /[0-9A-Za-z_]/.test(text.charAt(j))) j++;
      const word = text.slice(i, j);
      if (!/^[01_]+$/.test(word.slice(1))) fail(`invalid number "${word}"`);
      toks.push({ t: "num", v: BigInt(`0b${word.slice(1).replace(/_/g, "")}`), pos: i });
      i = j;
    } else if (/[0-9]/.test(c)) {
      let j = i;
      while (j < text.length && /[0-9A-Za-z_]/.test(text.charAt(j))) j++;
      const word = text.slice(i, j);
      const v = parseNumberWord(word.replace(/_/g, ""));
      if (v === undefined) fail(`invalid number "${word}"`);
      toks.push({ t: "num", v, pos: i });
      i = j;
    } else if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < text.length && /[0-9A-Za-z_]/.test(text.charAt(j))) j++;
      fail(
        `unknown identifier "${text.slice(i, j)}" (hex numbers need a leading digit, e.g. 0ABh)`,
      );
    } else if (text.startsWith("<<", i) || text.startsWith(">>", i)) {
      toks.push({ t: "op", v: text.slice(i, i + 2), pos: i });
      i += 2;
    } else if ("+-*/%&|^~()".includes(c)) {
      toks.push({ t: "op", v: c, pos: i });
      i++;
    } else {
      fail(`unexpected character "${c}"`);
    }
  }
  toks.push({ t: "end", pos: text.length });
  return toks;
}

// Precedence (low → high): | ^ & shift additive multiplicative unary
const BIN_LEVELS: string[][] = [["|"], ["^"], ["&"], ["<<", ">>"], ["+", "-"], ["*", "/", "%"]];

function evaluate(toks: Tok[]): bigint {
  let p = 0;
  const peek = (): Tok => toks[p] ?? { t: "end", pos: 0 };

  function binary(level: number): bigint {
    const ops = BIN_LEVELS[level];
    if (!ops) return unary();
    let left = binary(level + 1);
    for (;;) {
      const t = peek();
      if (t.t !== "op" || !ops.includes(t.v)) return left;
      p++;
      const right = binary(level + 1);
      switch (t.v) {
        case "|":
          left |= right;
          break;
        case "^":
          left ^= right;
          break;
        case "&":
          left &= right;
          break;
        case "<<":
        case ">>":
          if (right < 0n || right > 4096n) fail("shift amount out of range");
          left = t.v === "<<" ? left << right : left >> right;
          break;
        case "+":
          left += right;
          break;
        case "-":
          left -= right;
          break;
        case "*":
          left *= right;
          break;
        default:
          if (right === 0n) fail("division by zero");
          left = t.v === "/" ? left / right : left % right;
      }
    }
  }

  function unary(): bigint {
    const t = peek();
    if (t.t === "op") {
      if (t.v === "-") {
        p++;
        return -unary();
      }
      if (t.v === "+") {
        p++;
        return unary();
      }
      if (t.v === "~") {
        p++;
        return ~unary();
      }
      if (t.v === "(") {
        p++;
        const v = binary(0);
        const close = peek();
        if (close.t !== "op" || close.v !== ")") fail("missing closing parenthesis");
        p++;
        return v;
      }
      fail(`unexpected "${t.v}"`);
    }
    if (t.t === "num") {
      p++;
      return t.v;
    }
    return fail("unexpected end of expression");
  }

  const v = binary(0);
  const rest = peek();
  if (rest.t !== "end") fail(rest.t === "op" ? `unexpected "${rest.v}"` : "unexpected token");
  return v;
}

/**
 * Parse a number or simple integer expression. Accepts decimal, `1Ah`, `0x1A`,
 * `101b`, `0b101`, `17o`/`17q`, `$1F` (hex), `%1010` (binary), `'A'`/`'AB'` and `+ - * / % & | ^ ~ << >> ( )`.
 * The result wraps to `bits`.
 */
export function parseValue(text: string, bits: number): ParseResult {
  if (text.trim() === "") return { ok: false, error: "empty input" };
  try {
    return { ok: true, value: maskBits(evaluate(tokenize(text)), bits) };
  } catch (e) {
    if (e instanceof ParseFail) return { ok: false, error: e.message };
    throw e;
  }
}
