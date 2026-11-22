import type { AssembledProgram } from "@webemu/emu-core";
import { assemble6502 } from "./asm";
import { DIALECT_6502_ID } from "./ids";

export function asm(source: string, options?: Record<string, unknown>): AssembledProgram {
  return assemble6502(
    { files: { "main.s": source }, entry: "main.s", ...(options ? { options } : {}) },
    DIALECT_6502_ID,
  );
}

/** Assemble and return the bytes of the first chunk; throws on errors. */
export function bytesOf(source: string, options?: Record<string, unknown>): number[] {
  const p = asm(source, options);
  const errs = p.diagnostics.filter((d) => d.severity === "error");
  if (errs.length > 0) {
    throw new Error(errs.map((e) => `${e.line}:${e.col} ${e.message}`).join("\n"));
  }
  return [...(p.chunks[0]?.bytes ?? [])];
}

export function errorsOf(source: string): string[] {
  return asm(source)
    .diagnostics.filter((d) => d.severity === "error")
    .map((d) => d.message);
}

export function hex(bytes: ArrayLike<number>): string {
  return Array.from(bytes, (b) => b.toString(16).toUpperCase().padStart(2, "0")).join(" ");
}
