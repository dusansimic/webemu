import type { AsmSymbol, InstrBreakdown, InstrPart } from "@webemu/emu-core";
import type { InstructionRequest } from "@/stores/instructionStore";

/** Longest instruction we read past the end of a row (so a lone prefix explains its instruction). */
export const READ_AHEAD = 16;
/** The dialog stops after this many instructions in one row (ALIGN can emit very many NOPs). */
export const MAX_SECTIONS = 64;

/** Bytes at `addr` from the program image. Shorter than `len` where no chunk has data. */
export function gatherBytes(
  chunks: readonly { loadAddr: number; bytes: Uint8Array }[],
  addr: number,
  len: number,
): Uint8Array {
  const out: number[] = [];
  for (let a = addr; a < addr + len; a++) {
    const c = chunks.find((k) => a >= k.loadAddr && a < k.loadAddr + k.bytes.length);
    if (!c) break;
    out.push(c.bytes[a - c.loadAddr] as number);
  }
  return Uint8Array.from(out);
}

export interface Section {
  /** Byte offset of this instruction in the request bytes. */
  offset: number;
  addr: number;
  bytes: Uint8Array;
  breakdown: InstrBreakdown;
}

export interface Sections {
  list: Section[];
  /** Bytes of the row that are not explained because of {@link MAX_SECTIONS}. */
  skipped: number;
}

type BreakdownFn = (
  bytes: Uint8Array,
  addr: number,
  ctx?: { segment?: number; regs?: Record<string, bigint> },
) => InstrBreakdown;

/** Decode one instruction after another, from the start of the request until its bytes are covered. */
export function buildSections(req: InstructionRequest, breakdown: BreakdownFn): Sections {
  const list: Section[] = [];
  let offset = 0;
  while (offset < req.coverLen && list.length < MAX_SECTIONS) {
    const ctx: { segment?: number; regs?: Record<string, bigint> } = {};
    if (req.segment !== undefined) ctx.segment = req.segment;
    if (req.regs) ctx.regs = req.regs;
    const rest = req.bytes.subarray(offset);
    const b = breakdown(rest, req.addr + offset, ctx);
    const len = Math.max(1, b.instr.len);
    list.push({ offset, addr: req.addr + offset, bytes: rest.subarray(0, len), breakdown: b });
    offset += len;
  }
  return { list, skipped: Math.max(0, req.coverLen - offset) };
}

/** Section and part that hold byte number `byte` of the request. */
export function locateByte(
  sections: readonly Section[],
  byte: number,
): { section: number; part: number } | undefined {
  const section = sections.findIndex((s) => byte >= s.offset && byte < s.offset + s.bytes.length);
  if (section < 0) return undefined;
  const s = sections[section] as Section;
  const rel = byte - s.offset;
  const part = s.breakdown.parts.findIndex((p) => rel >= p.start && rel < p.start + p.len);
  return part < 0 ? undefined : { section, part };
}

/** Label, procedure or variable that starts exactly at `linear`. */
export function symbolAt(symbols: readonly AsmSymbol[] | undefined, linear: number) {
  return (symbols ?? []).find(
    (s) => s.addr === linear && (s.kind === "label" || s.kind === "proc" || s.kind === "var"),
  )?.name;
}

/** Hex like the disassembly: `0102h`, `01h`, `0FFh`. */
export function hexH(n: number, min: number): string {
  const s = n.toString(16).toUpperCase().padStart(min, "0");
  return `${/^[A-F]/.test(s) ? "0" : ""}${s}h`;
}

/** Bits `hi`..`lo` of a byte as binary digits: `bitsText(0x45, 7, 6)` is `01`. */
export function bitsText(byte: number, hi: number, lo: number): string {
  const width = hi - lo + 1;
  return ((byte >> lo) & (2 ** width - 1)).toString(2).padStart(width, "0");
}

/**
 * One value of an address calculation. The first value is padded to 4 digits; later values are
 * signed (`+ 01h`, `- 02h`) and use 2 digits when they fit.
 */
export function formatTerm(value: number, index: number): string {
  const abs = Math.abs(value);
  const text = hexH(abs, index === 0 || abs > 0xff ? 4 : 2);
  if (index === 0) return `${value < 0 ? "-" : ""}${text}`;
  return `${value < 0 ? "-" : "+"} ${text}`;
}

export const PART_COLORS: Record<InstrPart["kind"], string> = {
  prefix:
    "border-violet-600/50 bg-violet-500/15 text-violet-800 dark:border-violet-400/50 dark:text-violet-200",
  opcode: "border-sky-600/50 bg-sky-500/15 text-sky-800 dark:border-sky-400/50 dark:text-sky-200",
  modrm:
    "border-amber-600/50 bg-amber-500/15 text-amber-800 dark:border-amber-400/50 dark:text-amber-200",
  displacement:
    "border-emerald-600/50 bg-emerald-500/15 text-emerald-800 dark:border-emerald-400/50 dark:text-emerald-200",
  immediate:
    "border-rose-600/50 bg-rose-500/15 text-rose-800 dark:border-rose-400/50 dark:text-rose-200",
  distance:
    "border-teal-600/50 bg-teal-500/15 text-teal-800 dark:border-teal-400/50 dark:text-teal-200",
  address:
    "border-fuchsia-600/50 bg-fuchsia-500/15 text-fuchsia-800 dark:border-fuchsia-400/50 dark:text-fuchsia-200",
};
