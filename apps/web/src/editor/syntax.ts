import {
  HighlightStyle,
  StreamLanguage,
  StringStream,
  syntaxHighlighting,
} from "@codemirror/language";
import { tags as t } from "@lezer/highlight";
import type { SyntaxDescriptor } from "@webemu/emu-core";

/** Token names understood by CodeMirror's StreamLanguage (see `tokenTable`). */
export type TokenName =
  | "comment"
  | "string"
  | "number"
  | "keyword"
  | "variableName.special"
  | "meta"
  | "atom"
  | "labelName"
  | "variableName"
  | "operator";

interface State {
  _?: never;
}

const WORD = /[A-Za-z_.@$?#%][\w.@$?]*/y;

/**
 * Build a StreamLanguage token function from a dialect's SyntaxDescriptor.
 * Pure data in → tokenizer out; no architecture knowledge.
 */
export function createTokenizer(desc: SyntaxDescriptor) {
  const ci = desc.caseInsensitive;
  const norm = (s: string) => (ci ? s.toLowerCase() : s);
  const set = (xs: string[]) => new Set(xs.map(norm));
  const mnemonics = set(desc.mnemonics);
  const registers = set(desc.registers);
  const directives = set(desc.directives);
  const keywords = set(desc.keywords);
  const numberRes = desc.numberPatterns.map(
    (p) => new RegExp(`(?:${p})(?![\\w])`, ci ? "iy" : "y"),
  );
  const strDelims = desc.stringDelimiters ?? ["'", '"'];
  const operators = [...desc.operators].sort((a, b) => b.length - a.length);
  const comments = desc.lineComment;

  return (stream: StringStream): TokenName | null => {
    if (stream.eatSpace()) return null;
    const rest = stream.string.slice(stream.pos);
    for (const c of comments) {
      if (c && rest.startsWith(c)) {
        stream.skipToEnd();
        return "comment";
      }
    }
    const ch = stream.peek() ?? "";
    if (strDelims.includes(ch)) {
      stream.next();
      let escaped = false;
      for (let c = stream.next(); c != null; c = stream.next()) {
        if (c === ch && !escaped) break;
        escaped = c === "\\" && !escaped;
      }
      return "string";
    }
    for (const re of numberRes) {
      re.lastIndex = stream.pos;
      const m = re.exec(stream.string);
      if (m && m[0].length > 0) {
        stream.pos += m[0].length;
        return "number";
      }
    }
    WORD.lastIndex = stream.pos;
    const w = WORD.exec(stream.string);
    if (w) {
      stream.pos += w[0].length;
      const word = norm(w[0]);
      if (stream.string.charAt(stream.pos) === ":") return "labelName";
      if (mnemonics.has(word)) return "keyword";
      if (registers.has(word)) return "variableName.special";
      if (directives.has(word)) return "meta";
      if (keywords.has(word)) return "atom";
      return "variableName";
    }
    for (const op of operators) {
      if (rest.startsWith(op)) {
        stream.pos += op.length;
        return "operator";
      }
    }
    stream.next();
    return null;
  };
}

/** Tokenise one line (used by tests and tooling). */
export function tokenizeLine(
  desc: SyntaxDescriptor,
  line: string,
): { text: string; type: TokenName | null }[] {
  const token = createTokenizer(desc);
  const stream = new StringStream(line, 4, 2);
  const out: { text: string; type: TokenName | null }[] = [];
  while (!stream.eol()) {
    const start = stream.pos;
    const type = token(stream);
    if (stream.pos === start) stream.next();
    const text = line.slice(start, stream.pos);
    if (type !== null || text.trim() !== "") out.push({ text, type });
  }
  return out;
}

export function createAsmLanguage(desc: SyntaxDescriptor): StreamLanguage<State> {
  const token = createTokenizer(desc);
  return StreamLanguage.define<State>({
    name: "asm",
    startState: () => ({}),
    token: (stream) => token(stream),
    languageData: { commentTokens: { line: desc.lineComment[0] ?? ";" } },
  });
}

export const asmHighlightStyle = syntaxHighlighting(
  HighlightStyle.define([
    { tag: t.comment, color: "var(--syntax-comment)", fontStyle: "italic" },
    { tag: t.string, color: "var(--syntax-string)" },
    { tag: t.number, color: "var(--syntax-number)" },
    { tag: t.keyword, color: "var(--syntax-keyword)", fontWeight: "600" },
    { tag: t.special(t.variableName), color: "var(--syntax-register)" },
    { tag: t.meta, color: "var(--syntax-meta)" },
    { tag: t.atom, color: "var(--syntax-atom)" },
    { tag: t.labelName, color: "var(--syntax-label)", fontWeight: "600" },
    { tag: t.operator, color: "var(--syntax-operator)" },
  ]),
);
