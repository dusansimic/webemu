export const R8 = ["AL", "CL", "DL", "BL", "AH", "CH", "DH", "BH"] as const;
export const R16 = ["AX", "CX", "DX", "BX", "SP", "BP", "SI", "DI"] as const;
export const SEGS = ["ES", "CS", "SS", "DS"] as const;
export const EA = ["BX+SI", "BX+DI", "BP+SI", "BP+DI", "SI", "DI", "BP", "BX"] as const;

/** `0105h`-style number: upper-case hex, zero-padded, leading `0` if it would start with a letter. */
export function hexNum(v: number, digits: number): string {
  const s = (v >>> 0).toString(16).toUpperCase().padStart(digits, "0");
  return `${/^[A-F]/.test(s) ? "0" : ""}${s}h`;
}

/**
 * Split a linear address into code segment and offset. When `segment` is given and
 * `addr - segment * 16` is a valid offset (0..FFFFh), they are used. If not, the segment is
 * the one that has an offset equal to the low 16 bits of the address.
 */
export function splitAddress(addr: number, segment?: number): { cs: number; ip: number } {
  if (typeof segment === "number") {
    const cs = segment & 0xffff;
    const rel = addr - cs * 16;
    if (rel >= 0 && rel <= 0xffff) return { cs, ip: rel };
  }
  const ip = addr & 0xffff;
  return { cs: ((addr - ip) >>> 4) & 0xffff, ip };
}
