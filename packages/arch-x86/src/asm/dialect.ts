import type { AssembleInput, AssemblerDialect } from "@webemu/emu-core";
import { x86SyntaxDescriptor } from "../syntax";
import { x86Templates } from "../templates";
import { exportX86 } from "./artifacts";
import { assembleX86 } from "./assembler";

export const X86_DIALECT_ID = "emu8086";

/** emu8086 / MASM-like 8086 assembler. See `assembler.ts` / `formats.ts` for semantics. */
export const x86EmuDialect: AssemblerDialect = {
  id: X86_DIALECT_ID,
  name: "emu8086 / MASM",
  fileExtension: ".asm",
  syntax: x86SyntaxDescriptor,
  templates: x86Templates,
  assemble: (input: AssembleInput) => assembleX86(input, X86_DIALECT_ID),
  exportBinary: exportX86,
};
