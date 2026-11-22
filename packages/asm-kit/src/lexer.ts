import { parseNumberWord } from "@webemu/emu-core";

export type TokKind = "num" | "ident" | "str" | "punct" | "end";

export interface Token {
  kind: TokKind;
  /** Source text of the token. */
  text: string;
  /** Numeric value (num tokens, and 1..8 char strings). */
  value?: bigint;
  /** String contents without delimiters / doubled-delimiter escapes. */
  str?: string;
  /** 0-based column. */
  col: number;
  /** Exclusive end column. */
  endCol: number;
}

export interface NumberPrefix {
  prefix: string;
  radix: 2 | 8 | 16;
  /** Used in error messages ("hex", "binary", "octal"); defaults from `radix`. */
  name?: string;
}

const RADIX_DIGITS: Record<number, RegExp> = {
  2: /^[01_]+$/,
  8: /^[0-7_]+$/,
  16: /^[0-9a-fA-F_]+$/,
};
const RADIX_NAMES: Record<number, string> = { 2: "binary", 8: "octal", 16: "hex" };

export interface LexerConfig {
  /** Characters that start a line comment (outside strings). */
  commentChars: string[];
  /** String / character literal delimiters. A doubled delimiter inside is a literal one. */
  stringDelims: string[];
  /** Extra characters allowed inside identifiers (besides letters, digits, `_`). */
  identExtra: string;
  /** Extra characters allowed to start an identifier (besides letters and `_`). */
  identStartExtra: string;
  /** Parses a number word (digits first). Default: emu-core `parseNumberWord` (h/b/o/q/d, 0x). */
  parseNumber?: (word: string) => bigint | undefined;
  /**
   * Prefixed number literals such as `$1F` (hex) or `%1010` (binary). The prefix must be directly
   * followed by a word of digits valid for `radix` (`_` allowed); anything else is a lex error.
   */
  numberPrefixes?: NumberPrefix[];
  /** `$`-style "current location" symbol; lexed as an identifier with this text. */
  locationSymbol?: string;
  /** Multi-character punctuation, longest first. */
  multiPunct: string[];
}

export const defaultLexerConfig: LexerConfig = {
  commentChars: [";"],
  stringDelims: ["'", '"'],
  identExtra: "@$?",
  identStartExtra: "@",
  locationSymbol: "$",
  multiPunct: ["<<", ">>", "==", "!=", "<=", ">=", "<>"],
};

export interface LexError {
  message: string;
  col: number;
  endCol: number;
}

const isDigit = (c: string) => c >= "0" && c <= "9";
const isAlpha = (c: string) => (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || c === "_";

export function isIdentStart(cfg: LexerConfig, c: string, next?: string): boolean {
  if (isAlpha(c) || cfg.identStartExtra.includes(c)) return true;
  // `??name` style generated identifiers (a lone `?` stays punctuation)
  return c === "?" && next === "?";
}

export function isIdentPart(cfg: LexerConfig, c: string): boolean {
  return isAlpha(c) || isDigit(c) || cfg.identExtra.includes(c);
}

/** Position of the first comment character that is outside a string literal, or -1. */
export function commentStart(text: string, cfg: LexerConfig): number {
  let quote = "";
  for (let i = 0; i < text.length; i++) {
    const c = text.charAt(i);
    if (quote) {
      if (c === quote) quote = "";
    } else if (cfg.stringDelims.includes(c)) quote = c;
    else if (cfg.commentChars.includes(c)) return i;
  }
  return -1;
}

/** Text without the trailing comment (same columns as the original). */
export function stripComment(text: string, cfg: LexerConfig): string {
  const i = commentStart(text, cfg);
  return i < 0 ? text : text.slice(0, i);
}

function strValue(s: string): bigint | undefined {
  if (s.length === 0 || s.length > 8) return undefined;
  let v = 0n;
  for (const ch of s) {
    const code = ch.codePointAt(0) ?? 0;
    if (code > 0xff) return undefined;
    v = (v << 8n) | BigInt(code);
  }
  return v;
}

export interface TokenizeResult {
  tokens: Token[];
  error?: LexError;
  /** Column where the comment started, or -1. */
  commentCol: number;
}

/**
 * Tokenize one source line. Always ends with an `end` token. On a lexical error, tokens up to the
 * error are returned together with `error`.
 */
export function tokenize(text: string, cfg: LexerConfig): TokenizeResult {
  const tokens: Token[] = [];
  const parseNum = cfg.parseNumber ?? parseNumberWord;
  const cmt = commentStart(text, cfg);
  const end = cmt < 0 ? text.length : cmt;
  let i = 0;
  const finish = (error?: LexError): TokenizeResult => {
    tokens.push({ kind: "end", text: "", col: end, endCol: end });
    const r: TokenizeResult = { tokens, commentCol: cmt };
    if (error) r.error = error;
    return r;
  };
  // A prefix that doubles as the location symbol (`$`) only starts a number when a word follows.
  const prefixApplies = (p: NumberPrefix): boolean =>
    cfg.locationSymbol !== p.prefix || isIdentPart(cfg, text.charAt(i + p.prefix.length) || " ");
  while (i < end) {
    const c = text.charAt(i);
    const np = cfg.numberPrefixes?.find((p) => text.startsWith(p.prefix, i) && prefixApplies(p));
    if (c === " " || c === "\t") {
      i++;
    } else if (cfg.stringDelims.includes(c)) {
      let j = i + 1;
      let s = "";
      let closed = false;
      while (j < end) {
        const d = text.charAt(j);
        if (d === c) {
          if (text.charAt(j + 1) === c && j + 1 < end) {
            s += c;
            j += 2;
            continue;
          }
          closed = true;
          j++;
          break;
        }
        s += d;
        j++;
      }
      if (!closed) return finish({ message: "unterminated string literal", col: i, endCol: end });
      const tok: Token = { kind: "str", text: text.slice(i, j), str: s, col: i, endCol: j };
      const v = strValue(s);
      if (v !== undefined) tok.value = v;
      tokens.push(tok);
      i = j;
    } else if (np) {
      let j = i + np.prefix.length;
      while (j < end && isIdentPart(cfg, text.charAt(j))) j++;
      const word = text.slice(i, j);
      const digits = word.slice(np.prefix.length);
      if (!(RADIX_DIGITS[np.radix] as RegExp).test(digits))
        return finish({
          message: `invalid ${np.name ?? RADIX_NAMES[np.radix]} number after "${np.prefix}"`,
          col: i,
          endCol: Math.max(j, i + np.prefix.length),
        });
      tokens.push({
        kind: "num",
        text: word,
        value: BigInt(
          `0${np.radix === 16 ? "x" : np.radix === 8 ? "o" : "b"}${digits.replace(/_/g, "")}`,
        ),
        col: i,
        endCol: j,
      });
      i = j;
    } else if (isDigit(c)) {
      let j = i;
      while (j < end && isIdentPart(cfg, text.charAt(j))) j++;
      const word = text.slice(i, j);
      const v = parseNum(word.replace(/_/g, ""));
      if (v === undefined)
        return finish({ message: `invalid number "${word}"`, col: i, endCol: j });
      tokens.push({ kind: "num", text: word, value: v, col: i, endCol: j });
      i = j;
    } else if (cfg.locationSymbol === c && !isIdentPart(cfg, text.charAt(i + 1) || " ")) {
      tokens.push({ kind: "ident", text: c, col: i, endCol: i + 1 });
      i++;
    } else if (isIdentStart(cfg, c, text.charAt(i + 1))) {
      let j = i + 1;
      while (j < end && isIdentPart(cfg, text.charAt(j))) j++;
      tokens.push({ kind: "ident", text: text.slice(i, j), col: i, endCol: j });
      i = j;
    } else {
      const multi = cfg.multiPunct.find((m) => text.startsWith(m, i));
      const p = multi ?? c;
      tokens.push({ kind: "punct", text: p, col: i, endCol: i + p.length });
      i += p.length;
    }
  }
  return finish();
}
