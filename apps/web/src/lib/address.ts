import type { ArchPlugin } from "@webemu/emu-core";

/** Which segment register (if the arch is segmented) qualifies an address. */
export type AddressRole = "code" | "data" | "stack" | "extra";

/** Register values available for picking a segment (snapshot regs or program entry regs). */
export type RegValues = Record<string, bigint> | undefined;

/**
 * Segment value for `role`, or undefined for flat archs / unknown registers.
 */
export function segmentFor(
  arch: ArchPlugin,
  regs: RegValues,
  role: AddressRole,
): number | undefined {
  if (arch.addressing.kind !== "segmented" || !arch.segmentRoles || !regs) return undefined;
  const id = arch.segmentRoles[role] ?? arch.segmentRoles.data;
  const v = regs[id];
  return v === undefined ? undefined : Number(v);
}

/**
 * Format a linear address for display. On segmented archs the address is shown
 * as `SEG:OFF` relative to the role's segment register when it lies inside that
 * segment's 64 KiB window (offset = linear - seg*16 within [0, 0xFFFF]), else linear.
 */
export function formatAddress(
  arch: ArchPlugin,
  linear: number,
  regs?: RegValues,
  role: AddressRole = "data",
): string {
  const seg = segmentFor(arch, regs, role);
  if (seg !== undefined && arch.addressing.toLinear) {
    const base = arch.addressing.toLinear(seg, 0);
    const off = linear - base;
    if (off >= 0 && off <= 0xffff) return arch.addressing.format(linear, { segment: seg });
  }
  return arch.addressing.format(linear);
}
