import type { ReadOnlyBus } from "@webemu/emu-core";
import { IMM, INFO, IS_PREFIX, type OpInfo } from "./tables";

/** Segment override codes in {@link Decoded.seg}; same order as the CPU's segment array. */
export const SEG_ES = 0;
export const SEG_CS = 1;
export const SEG_SS = 2;
export const SEG_DS = 3;
export const SEG_NONE = -1;

/**
 * Result of decoding one instruction. Mutable and reusable: `decodeInto` overwrites every
 * field, so the CPU keeps one instance and never allocates per step.
 */
export class Decoded {
  /** Total length in bytes, prefixes included. */
  len = 0;
  /** Number of prefix bytes. */
  prefixLen = 0;
  /** Primary opcode byte (after prefixes). */
  op = 0;
  /** Segment override (SEG_*), or SEG_NONE. Last override wins. */
  seg = SEG_NONE;
  /** 0, 0xF2 (REPNE) or 0xF3 (REP/REPE); last wins. */
  rep = 0;
  lock = false;
  /** True when more than the allowed number of prefix bytes was seen (decoding abandoned). */
  overflow = false;
  hasModrm = false;
  modrm = 0;
  mod = 0;
  reg = 0;
  rm = 0;
  /** Displacement: signed for mod 1, 16-bit as stored for mod 2 and direct (mod 0, rm 6). */
  disp = 0;
  /**
   * Immediate. Unsigned for imm8/imm16/moffs/far offset, sign-extended-to-16 (0..FFFF) for
   * sign-extended imm8, signed for rel8/rel16.
   */
  imm = 0;
  /** Far pointer segment. */
  imm2 = 0;
  info: OpInfo = INFO[0] as OpInfo;
}

/** Allocation-free ModRM facts: base/index register ids (hardware order) per r/m value. */
export const EA_BASE = [3, 3, 5, 5, 6, 7, 5, 3] as const; // BX BX BP BP SI DI BP BX (6 handled by mod)
export const EA_INDEX = [6, 7, 6, 7, -1, -1, -1, -1] as const; // SI DI SI DI

/** Max consecutive prefix bytes the decoder tolerates before giving up. */
export const MAX_PREFIXES = 14;

/**
 * Decode the instruction at `base + ip` (`base` = segment * 16). Fetch addresses wrap inside
 * the 64 KiB segment (IP wraps at 0xFFFF) and the 20-bit address space.
 */
export function decodeInto(
  d: Decoded,
  bus: ReadOnlyBus,
  base: number,
  ip: number,
  maxPrefixes = MAX_PREFIXES,
): Decoded {
  let p = 0;
  let seg = SEG_NONE;
  let rep = 0;
  let lock = false;
  let b = bus.read8((base + ip) & 0xfffff);
  while (IS_PREFIX[b]) {
    switch (b) {
      case 0x26:
        seg = SEG_ES;
        break;
      case 0x2e:
        seg = SEG_CS;
        break;
      case 0x36:
        seg = SEG_SS;
        break;
      case 0x3e:
        seg = SEG_DS;
        break;
      case 0xf0:
      case 0xf1:
        lock = true;
        break;
      default:
        rep = b;
    }
    p++;
    if (p > maxPrefixes) {
      d.len = p;
      d.prefixLen = p;
      d.op = b;
      d.seg = seg;
      d.rep = rep;
      d.lock = lock;
      d.overflow = true;
      d.hasModrm = false;
      d.mod = d.reg = d.rm = d.modrm = 0;
      d.disp = d.imm = d.imm2 = 0;
      d.info = INFO[0x90 << 3] as OpInfo;
      return d;
    }
    b = bus.read8((base + ((ip + p) & 0xffff)) & 0xfffff);
  }
  d.overflow = false;
  d.seg = seg;
  d.rep = rep;
  d.lock = lock;
  d.prefixLen = p;
  d.op = b;
  p++;
  let info = INFO[b << 3] as OpInfo;
  d.disp = 0;
  d.imm = 0;
  d.imm2 = 0;
  if (info.modrm) {
    const m = bus.read8((base + ((ip + p) & 0xffff)) & 0xfffff);
    p++;
    d.hasModrm = true;
    d.modrm = m;
    d.mod = m >> 6;
    d.reg = (m >> 3) & 7;
    d.rm = m & 7;
    info = INFO[(b << 3) | d.reg] as OpInfo;
    if (d.mod === 1) {
      const v = bus.read8((base + ((ip + p) & 0xffff)) & 0xfffff);
      d.disp = (v << 24) >> 24;
      p++;
    } else if (d.mod === 2 || (d.mod === 0 && d.rm === 6)) {
      const lo = bus.read8((base + ((ip + p) & 0xffff)) & 0xfffff);
      const hi = bus.read8((base + ((ip + p + 1) & 0xffff)) & 0xfffff);
      d.disp = lo | (hi << 8);
      p += 2;
    }
  } else {
    d.hasModrm = false;
    d.modrm = 0;
    d.mod = 0;
    d.reg = 0;
    d.rm = 0;
  }
  d.info = info;
  switch (info.imm) {
    case IMM.None:
      break;
    case IMM.B:
      d.imm = bus.read8((base + ((ip + p) & 0xffff)) & 0xfffff);
      p++;
      break;
    case IMM.BS:
      d.imm = (((bus.read8((base + ((ip + p) & 0xffff)) & 0xfffff) << 24) >> 24) & 0xffff) >>> 0;
      p++;
      break;
    case IMM.RelB:
      d.imm = (bus.read8((base + ((ip + p) & 0xffff)) & 0xfffff) << 24) >> 24;
      p++;
      break;
    case IMM.W:
    case IMM.Moffs:
      d.imm =
        bus.read8((base + ((ip + p) & 0xffff)) & 0xfffff) |
        (bus.read8((base + ((ip + p + 1) & 0xffff)) & 0xfffff) << 8);
      p += 2;
      break;
    case IMM.RelW:
      d.imm =
        ((bus.read8((base + ((ip + p) & 0xffff)) & 0xfffff) |
          (bus.read8((base + ((ip + p + 1) & 0xffff)) & 0xfffff) << 8)) <<
          16) >>
        16;
      p += 2;
      break;
    case IMM.Far:
      d.imm =
        bus.read8((base + ((ip + p) & 0xffff)) & 0xfffff) |
        (bus.read8((base + ((ip + p + 1) & 0xffff)) & 0xfffff) << 8);
      d.imm2 =
        bus.read8((base + ((ip + p + 2) & 0xffff)) & 0xfffff) |
        (bus.read8((base + ((ip + p + 3) & 0xffff)) & 0xfffff) << 8);
      p += 4;
      break;
  }
  d.len = p;
  return d;
}
