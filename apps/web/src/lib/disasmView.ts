import type { AsmSymbol, DecodedInstr, SourceMapEntry } from "@webemu/emu-core";
import type { SourceMapIndex } from "./sourcemap";

export type LiveRow =
  | { kind: "label"; key: string; name: string; addr: number }
  | { kind: "instr"; key: string; instr: DecodedInstr };

/** Interleave `label:` rows (symbols at an instruction's address) with decoded instructions. */
export function buildLiveRows(
  instrs: readonly DecodedInstr[],
  symbols: readonly AsmSymbol[] | undefined,
): LiveRow[] {
  const byAddr = new Map<number, string[]>();
  for (const s of symbols ?? []) {
    if (s.addr === undefined || !(s.kind === "label" || s.kind === "proc" || s.kind === "var")) {
      continue;
    }
    const list = byAddr.get(s.addr) ?? [];
    list.push(s.name);
    byAddr.set(s.addr, list);
  }
  const rows: LiveRow[] = [];
  for (const instr of instrs) {
    for (const name of byAddr.get(instr.addr) ?? []) {
      rows.push({ kind: "label", key: `l:${instr.addr}:${name}`, name, addr: instr.addr });
    }
    rows.push({ kind: "instr", key: `i:${instr.addr}`, instr });
  }
  return rows;
}

/** Sorted, de-duplicated start addresses of source map entries that emitted bytes. */
export function codeAddresses(entries: readonly SourceMapEntry[] | undefined): number[] {
  const set = new Set<number>();
  for (const e of entries ?? []) if (e.len > 0) set.add(e.addr);
  return [...set].sort((a, b) => a - b);
}

/**
 * Start address for a live window that shows `pc`. x86 cannot be disassembled backwards, so
 * start `back` known instruction boundaries before pc (from the source map); else at `pc`.
 */
export function windowStart(pc: number, addrs: readonly number[], back = 16): number {
  let lo = 0;
  let hi = addrs.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if ((addrs[mid] as number) <= pc) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (found < 0 || addrs[found] !== pc) return pc; // pc is not a known boundary
  return addrs[Math.max(0, found - back)] as number;
}

/** Whether the byte(s) of an instruction differ from the loaded program image. */
export function changedByteMask(
  addr: number,
  bytes: Uint8Array,
  chunks: readonly { loadAddr: number; bytes: Uint8Array }[] | undefined,
): boolean[] {
  return Array.from(bytes, (b, i) => {
    const a = addr + i;
    for (const c of chunks ?? []) {
      if (a >= c.loadAddr && a < c.loadAddr + c.bytes.length) return c.bytes[a - c.loadAddr] !== b;
    }
    return false;
  });
}

/** Breakpoint line for an address: only the first address of a source line is breakable. */
export function breakableLine(
  index: SourceMapIndex,
  addr: number,
): { file: string; line: number } | undefined {
  const e = index.lookupAddr(addr);
  if (!e) return undefined;
  return index.lookupLine(e.file, e.line)?.addr === addr
    ? { file: e.file, line: e.line }
    : undefined;
}
