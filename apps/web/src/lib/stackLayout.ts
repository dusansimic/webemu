import type { ArchPlugin, AsmSymbol, CallFrame } from "@webemu/emu-core";
import { regDesc, regValue } from "./registers";

export interface StackSlot {
  /** Slot index relative to SP (0 = the slot SP points at). */
  k: number;
  /** Address in the stack pointer's own space (offset inside SS on segmented archs). */
  off: number;
  /** Linear address. */
  linear: number;
}

export interface StackWindow {
  /** Stack-pointer register value. */
  sp: number;
  /** Linear address the pointer register refers to. */
  spLinear: number;
  /** Linear address of offset 0 of the stack space (0 on flat archs). */
  base: number;
  slotBytes: number;
  /** Ascending address order. */
  slots: StackSlot[];
  /** First linear address / byte length to watch. */
  watchAddr: number;
  watchLen: number;
}

export function isSegmented(arch: ArchPlugin): boolean {
  return (
    arch.addressing.kind === "segmented" &&
    !!arch.segmentRoles &&
    typeof arch.addressing.toLinear === "function"
  );
}

/**
 * Linear address of offset 0 in the stack space: the segment base on segmented archs plus
 * `arch.stack.base` (6502: $0100), 0 on plain flat archs.
 */
export function stackBase(arch: ArchPlugin, regs: Record<string, bigint> | undefined): number {
  const fixed = arch.stack.base ?? 0;
  const toLinear = arch.addressing.toLinear;
  if (!isSegmented(arch) || !arch.segmentRoles || !toLinear) return fixed;
  const seg = regValue(arch, regs, arch.segmentRoles.stack);
  return (seg === undefined ? 0 : toLinear(Number(seg), 0)) + fixed;
}

/** Largest offset of the stack space (limited by the SP register width and the address space). */
function maxOffset(arch: ArchPlugin): number {
  const bits = regDesc(arch, arch.stack.sp)?.bits ?? 16;
  const spMax = 2 ** bits - 1;
  if (isSegmented(arch)) return spMax;
  return Math.min(spMax, 2 ** arch.addressBits - 1 - (arch.stack.base ?? 0));
}

/** Return-address layout of a call (defaults to one plain slot). */
export function returnLayout(arch: ArchPlugin): { bytes: number; bias: number } {
  return arch.stack.returnAddress ?? { bytes: arch.stack.slotBytes, bias: 0 };
}

/**
 * Slots around SP: `before` slots at lower addresses and `after` at higher ones (the stack
 * grows towards lower addresses on `growsDown` archs, so "after" holds older entries).
 */
export function computeStackWindow(
  arch: ArchPlugin,
  regs: Record<string, bigint> | undefined,
  before: number,
  after: number,
): StackWindow | undefined {
  const spv = regValue(arch, regs, arch.stack.sp);
  if (spv === undefined) return undefined;
  const sp = Number(spv);
  const base = stackBase(arch, regs);
  const slotBytes = arch.stack.slotBytes;
  const max = maxOffset(arch);
  const slots: StackSlot[] = [];
  for (let k = -before; k <= after; k++) {
    const off = sp + k * slotBytes;
    if (off < 0 || off + slotBytes - 1 > max) continue;
    slots.push({ k, off, linear: base + off });
  }
  const first = slots[0];
  const last = slots[slots.length - 1];
  if (!first || !last) return undefined;
  return {
    sp,
    spLinear: base + sp,
    base,
    slotBytes,
    slots,
    watchAddr: first.linear,
    watchLen: last.linear + slotBytes - first.linear,
  };
}

/** Nearest proc/label at or before `addr`, as `name` or `name+0xN`. */
export function nearestSymbol(symbols: AsmSymbol[], addr: number): string | undefined {
  let best: AsmSymbol | undefined;
  for (const s of symbols) {
    if ((s.kind !== "proc" && s.kind !== "label") || s.addr === undefined || s.addr > addr)
      continue;
    if (!best || (best.addr ?? 0) < s.addr || (best.addr === s.addr && s.kind === "proc")) best = s;
  }
  if (!best || best.addr === undefined) return undefined;
  const d = addr - best.addr;
  return d === 0 ? best.name : `${best.name}+0x${d.toString(16).toUpperCase()}`;
}

/**
 * Call frame whose return address starts in the slot at `off`. `readStack(off, bytes)` returns
 * the little/big-endian value of `bytes` stack bytes at offset `off` (undefined when not
 * loaded). The stored value is `returnAddr - bias` (6502 JSR pushes return-1 over two slots);
 * on segmented archs it is an offset in the code segment and is converted to linear.
 */
export function frameForSlot(
  arch: ArchPlugin,
  regs: Record<string, bigint> | undefined,
  frames: CallFrame[],
  off: number,
  readStack: (off: number, bytes: number) => bigint | undefined,
): CallFrame | undefined {
  const { bytes, bias } = returnLayout(arch);
  const value = readStack(off, bytes);
  if (value === undefined) return undefined;
  const toLinear = arch.addressing.toLinear;
  let linear = Number(value);
  if (isSegmented(arch) && arch.segmentRoles && toLinear) {
    const cs = regValue(arch, regs, arch.segmentRoles.code);
    if (cs === undefined) return undefined;
    linear = toLinear(Number(cs), Number(value));
  }
  linear += bias;
  // frame.sp = pointer value right after the call pushed its return address; when SP addresses
  // the next free slot the pushed bytes start one slot above it.
  const start = (f: CallFrame) => (arch.stack.pointsToFree ? f.sp + arch.stack.slotBytes : f.sp);
  return frames.find((f) => start(f) === off && f.returnAddr === linear);
}
