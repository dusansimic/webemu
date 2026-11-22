import type { ArchPlugin, RegisterDesc, Snapshot } from "@webemu/emu-core";
import { maskBits } from "@webemu/emu-core";

export function regDesc(arch: ArchPlugin, id: string): RegisterDesc | undefined {
  return arch.registers.find((r) => r.id === id);
}

/** Registers that are sub-views of `id`, ordered high bits first. */
export function aliasesOf(arch: ArchPlugin, id: string): RegisterDesc[] {
  return arch.registers
    .filter((r) => r.aliasOf?.parent === id)
    .sort((a, b) => (b.aliasOf?.shift ?? 0) - (a.aliasOf?.shift ?? 0));
}

/** `[high, low]` 8-bit aliases (shift 8 and 0) of a register, when both exist. */
export function byteSplit(arch: ArchPlugin, id: string): [RegisterDesc, RegisterDesc] | undefined {
  const list = aliasesOf(arch, id);
  const hi = list.find((r) => r.bits === 8 && r.aliasOf?.shift === 8);
  const lo = list.find((r) => r.bits === 8 && r.aliasOf?.shift === 0);
  return hi && lo ? [hi, lo] : undefined;
}

/** Value of register `id` in a regs record, deriving aliases from their parent when absent. */
export function regValue(
  arch: ArchPlugin,
  regs: Record<string, bigint> | undefined,
  id: string,
): bigint | undefined {
  if (!regs) return undefined;
  const direct = regs[id];
  if (direct !== undefined) return direct;
  const desc = regDesc(arch, id);
  if (!desc?.aliasOf) return undefined;
  const parent = regs[desc.aliasOf.parent];
  if (parent === undefined) return undefined;
  return maskBits(parent >> BigInt(desc.aliasOf.shift), desc.bits);
}

/**
 * Resolve a write to `id` into a write on a real (non-alias) register:
 * aliases are merged into the parent's current value.
 */
export function resolveWrite(
  arch: ArchPlugin,
  snapshot: Snapshot | null,
  id: string,
  value: bigint,
): { id: string; value: bigint } | undefined {
  const desc = regDesc(arch, id);
  if (!desc) return undefined;
  if (!desc.aliasOf) return { id, value: maskBits(value, desc.bits) };
  const parentDesc = regDesc(arch, desc.aliasOf.parent);
  const parent = snapshot?.regs[desc.aliasOf.parent];
  if (!parentDesc || parent === undefined) return undefined;
  const shift = BigInt(desc.aliasOf.shift);
  const mask = maskBits(-1n, desc.bits) << shift;
  const merged = (parent & ~mask) | ((maskBits(value, desc.bits) << shift) & mask);
  return { id: parentDesc.id, value: maskBits(merged, parentDesc.bits) };
}

/** True when `id` or any of its aliases changed in the last step. */
export function isChanged(arch: ArchPlugin, snapshot: Snapshot | null, id: string): boolean {
  if (!snapshot) return false;
  const changed = snapshot.changedRegs;
  if (changed.includes(id)) return true;
  const desc = regDesc(arch, id);
  if (desc?.aliasOf && changed.includes(desc.aliasOf.parent)) return true;
  return aliasesOf(arch, id).some((a) => changed.includes(a.id));
}
