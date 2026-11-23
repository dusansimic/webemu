import type { AssembledProgram } from "./types";

/** Contiguous bytes from the lowest to the highest chunk (gaps are zero), plus where they start. */
export function flatImage(p: Pick<AssembledProgram, "chunks">): {
  base: number;
  bytes: Uint8Array;
} {
  if (p.chunks.length === 0) return { base: 0, bytes: new Uint8Array(0) };
  let lo = Number.POSITIVE_INFINITY;
  let hi = 0;
  for (const c of p.chunks) {
    lo = Math.min(lo, c.loadAddr);
    hi = Math.max(hi, c.loadAddr + c.bytes.length);
  }
  const bytes = new Uint8Array(hi - lo);
  for (const c of p.chunks) bytes.set(c.bytes, c.loadAddr - lo);
  return { base: lo, bytes };
}
