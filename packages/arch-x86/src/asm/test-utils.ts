import type { AssembledProgram, Diagnostic } from "@webemu/emu-core";
import { x86EmuDialect } from "./dialect";

export function asm(
  src: string | Record<string, string>,
  options?: Record<string, unknown>,
  entry = "main.asm",
): AssembledProgram {
  const files = typeof src === "string" ? { [entry]: src } : src;
  return x86EmuDialect.assemble({ files, entry, ...(options ? { options } : {}) });
}

export const hex = (b: ArrayLike<number>) => Buffer.from(Uint8Array.from(b)).toString("hex");

/** All emitted bytes in address order as hex. */
export function code(p: AssembledProgram): string {
  return hex(Buffer.concat(p.chunks.map((c) => Buffer.from(c.bytes))));
}

export const errors = (p: AssembledProgram): Diagnostic[] =>
  p.diagnostics.filter((d) => d.severity === "error");

/** `line:col-endCol message` */
export const fmt = (d: Diagnostic) => `${d.line}:${d.col}-${d.endCol} ${d.message}`;
