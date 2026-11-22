export const arch_x86Package = "@webemu/arch-x86";

import type { ArchPlugin } from "@webemu/emu-core";
import { createX86Arch } from "./arch";
import { x86EmuDialect } from "./asm";

export * from "./arch";
export type { X86AsmOptions } from "./asm";
export {
  assembleX86,
  type MzHeader,
  parseMz,
  relocateMz,
  toBinFile,
  toComFile,
  toExeFile,
  X86_DIALECT_ID,
  x86EmuDialect,
} from "./asm";
export * from "./cpu/cpu";
export * from "./cpu/flags";
export * from "./decode";
export * from "./disasm";
export { BUILTIN_INCLUDES, STDIO_INC_NAME, stdioInc } from "./include";
export * from "./regs";
export * from "./samples";
export { x86SyntaxDescriptor } from "./syntax";
export { x86Templates } from "./templates";

/** The ready-to-register 8086 architecture with the emu8086-style assembler dialect. */
export const x86Arch: ArchPlugin = createX86Arch([x86EmuDialect]);
