import type { SyntaxDescriptor } from "@webemu/emu-core";
import { X86_SYNTAX_WORDS } from "./asm/assembler";
import { MNEMONICS } from "./asm/encode";
import { REGISTERS } from "./asm/registers";

/** Lexical description of the emu8086 / MASM-like dialect (editor highlighting + completion). */
export const x86SyntaxDescriptor: SyntaxDescriptor = {
  mnemonics: [...new Set(MNEMONICS)].sort(),
  registers: [...REGISTERS.keys()],
  directives: [...new Set(X86_SYNTAX_WORDS.directives)].sort(),
  keywords: [...new Set(X86_SYNTAX_WORDS.keywords)].sort(),
  operators: [
    "+",
    "-",
    "*",
    "/",
    "MOD",
    "SHL",
    "SHR",
    "AND",
    "OR",
    "XOR",
    "NOT",
    "EQ",
    "NE",
    "LT",
    "LE",
    "GT",
    "GE",
  ],
  lineComment: [";"],
  caseInsensitive: true,
  numberPatterns: [
    "0[xX][0-9a-fA-F]+",
    "[0-9][0-9a-fA-F]*[hH]\\b",
    "[01]+[bB]\\b",
    "[0-7]+[oOqQ]\\b",
    "[0-9]+[dD]?\\b",
  ],
  stringDelimiters: ["'", '"'],
};
