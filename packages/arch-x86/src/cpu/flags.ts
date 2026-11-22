/** Flag bit masks in the FLAGS register image. */
export const CF = 0x0001;
export const PF = 0x0004;
export const AF = 0x0010;
export const ZF = 0x0040;
export const SF = 0x0080;
export const TF = 0x0100;
export const IF = 0x0200;
export const DF = 0x0400;
export const OF = 0x0800;
/** Flags written by arithmetic/logic instructions. */
export const ARITH = CF | PF | AF | ZF | SF | OF;
/** Bits of FLAGS that exist on the 8086 (others are fixed). */
export const FLAGS_WRITABLE = ARITH | TF | IF | DF;
/** Bits that always read as 1 on the 8086 (bit 1 and 12-15). */
export const FLAGS_FIXED = 0xf002;

/** PF value (4) for each byte with even parity. */
export const PARITY: Uint8Array = (() => {
  const t = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    let v = i;
    v ^= v >> 4;
    v ^= v >> 2;
    v ^= v >> 1;
    t[i] = (v & 1) === 0 ? PF : 0;
  }
  return t;
})();
