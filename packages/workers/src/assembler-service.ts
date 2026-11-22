import { type AssembledProgram, type AssembleInput, getArch } from "@webemu/emu-core";
import type { AssemblerApi } from "./api";

/**
 * Assembles source through the registry. User errors (syntax, unknown symbols,
 * even an unexpected dialect crash) come back as diagnostics; only an unknown
 * arch/dialect id throws.
 */
export class AssemblerService implements AssemblerApi {
  async assemble(
    archId: string,
    dialectId: string,
    input: AssembleInput,
  ): Promise<AssembledProgram> {
    const arch = getArch(archId);
    if (!arch) throw new Error(`unknown architecture "${archId}"`);
    const dialect = arch.dialects.find((d) => d.id === dialectId);
    if (!dialect) throw new Error(`unknown dialect "${dialectId}" for architecture "${archId}"`);
    try {
      return dialect.assemble(input);
    } catch (e) {
      return {
        arch: archId,
        dialect: dialectId,
        format: "raw",
        chunks: [],
        entry: { pc: 0 },
        sourceMap: [],
        symbols: [],
        listing: [],
        diagnostics: [
          {
            severity: "error",
            file: input.entry,
            line: 1,
            col: 0,
            message: `internal assembler error: ${e instanceof Error ? e.message : String(e)}`,
          },
        ],
      };
    }
  }
}
