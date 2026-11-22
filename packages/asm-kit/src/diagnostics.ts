import type { Diagnostic } from "@webemu/emu-core";

/** Collects diagnostics; never throws. */
export class DiagnosticSink {
  readonly items: Diagnostic[] = [];

  add(
    severity: Diagnostic["severity"],
    file: string,
    line: number,
    col: number,
    endCol: number | undefined,
    message: string,
  ): void {
    const d: Diagnostic = { severity, file, line, col, message };
    if (endCol !== undefined) d.endCol = endCol;
    this.items.push(d);
  }

  error(file: string, line: number, col: number, endCol: number | undefined, message: string) {
    this.add("error", file, line, col, endCol, message);
  }

  warning(file: string, line: number, col: number, endCol: number | undefined, message: string) {
    this.add("warning", file, line, col, endCol, message);
  }

  get errorCount(): number {
    return this.items.filter((d) => d.severity === "error").length;
  }
}

/** Thrown inside statement handlers; caught at line level and turned into a diagnostic. */
export class AsmError extends Error {
  constructor(
    message: string,
    readonly col: number,
    readonly endCol: number,
  ) {
    super(message);
  }
}
