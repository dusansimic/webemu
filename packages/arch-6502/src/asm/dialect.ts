import type { AssembleInput, AssemblerDialect } from "@webemu/emu-core";
import { DIALECT_6502_ID } from "../ids";
import { assemble6502 } from "./assembler";
import { export6502 } from "./export";
import { syntax6502 } from "./syntax";
import { templates6502 } from "./templates";

/** ca65-flavoured 6502 assembler (labels, `@locals`, `.org`, `.byte`, `.word`, `.res`, macros...). */
export const ca65LiteDialect: AssemblerDialect = {
  id: DIALECT_6502_ID,
  name: "ca65-lite",
  fileExtension: ".s",
  syntax: syntax6502,
  templates: templates6502,
  assemble: (input: AssembleInput) => assemble6502(input, DIALECT_6502_ID),
  exportBinary: export6502,
};
