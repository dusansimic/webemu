import type { SyntaxDescriptor } from "@webemu/emu-core";
import { MNEMONICS } from "../opcodes";
import { SYNTAX_WORDS } from "./assembler";

/** Lexical description of the ca65-lite dialect (editor highlighting + completion). */
export const syntax6502: SyntaxDescriptor = {
  mnemonics: [...MNEMONICS].sort(),
  registers: ["A", "X", "Y"],
  directives: [...SYNTAX_WORDS.directives],
  keywords: [],
  operators: ["+", "-", "*", "/", "&", "|", "^", "~", "<<", ">>", "<", ">", "#", "="],
  lineComment: [";"],
  caseInsensitive: true,
  numberPatterns: ["\\$[0-9a-fA-F]+", "%[01]+", "[0-9]+"],
  stringDelimiters: ['"', "'"],
};
