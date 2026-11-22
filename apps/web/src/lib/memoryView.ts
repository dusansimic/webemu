import type { ArchPlugin, AsmSymbol } from "@webemu/emu-core";
import { segmentFor } from "./address";
import { regDesc, regValue } from "./registers";

export const BYTES_PER_ROW = 16;

export type RegMap = Record<string, bigint> | undefined;

export function hexByte(b: number): string {
  return b.toString(16).toUpperCase().padStart(2, "0");
}

/** Printable ASCII as is, everything else as a middle dot. */
export function asciiChar(b: number): string {
  return b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : "·";
}

/** Number of rows needed to cover an address space of `addressBits` bits. */
export function rowCount(addressBits: number): number {
  return Math.ceil(2 ** addressBits / BYTES_PER_ROW);
}

/** Symbols that name an address (labels, procs, variables). */
export function addressSymbols(symbols: readonly AsmSymbol[] | undefined): AsmSymbol[] {
  return (symbols ?? []).filter(
    (s) => s.addr !== undefined && (s.kind === "label" || s.kind === "proc" || s.kind === "var"),
  );
}

export interface SymbolRange {
  name: string;
  start: number;
  /** Exclusive. */
  end: number;
}

/** Address ranges of variables (`elemBytes * count`), sorted by start. */
export function symbolRanges(symbols: readonly AsmSymbol[] | undefined): SymbolRange[] {
  const out: SymbolRange[] = [];
  for (const s of symbols ?? []) {
    if (s.kind !== "var" || s.addr === undefined) continue;
    out.push({ name: s.name, start: s.addr, end: s.addr + Math.max(1, s.elemBytes * s.count) });
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Linear address the stack pointer designates (SS:SP on segmented archs, plus `stack.base`). */
export function stackPointerLinear(arch: ArchPlugin, regs: RegMap): number | undefined {
  const sp = regValue(arch, regs, arch.stack.sp);
  if (sp === undefined) return undefined;
  const seg = segmentFor(arch, regs, "stack");
  const base = arch.stack.base ?? 0;
  if (seg !== undefined && arch.addressing.toLinear)
    return arch.addressing.toLinear(seg, Number(sp) + base);
  return Number(sp) + base;
}

export type GotoResult = { ok: true; addr: number } | { ok: false; error: string };

const IDENT = /[A-Za-z_.@$?][\w.@$?]*/g;

/**
 * Resolve user text ("1234h", "0700:0100", "DS:SI", "start", "label+4") to a linear address.
 * Register ids come from `regs`; symbol names from `symbols`. On segmented archs a symbol
 * after the `:` is taken as an offset inside the code segment (symbols hold linear addresses).
 */
export function resolveAddress(
  arch: ArchPlugin,
  text: string,
  regs: RegMap,
  symbols: readonly AsmSymbol[] | undefined,
): GotoResult {
  const trimmed = text.trim();
  if (trimmed === "") return { ok: false, error: "enter an address" };
  const named = addressSymbols(symbols);
  const findSymbol = (id: string) => {
    const lower = id.toLowerCase();
    return named.find((s) => s.name === id) ?? named.find((s) => s.name.toLowerCase() === lower);
  };
  const resolveReg = (id: string): bigint | undefined => {
    const desc = arch.registers.find((r) => r.id === id || r.id.toLowerCase() === id.toLowerCase());
    if (desc && regDesc(arch, desc.id)) {
      const v = regValue(arch, regs, desc.id);
      if (v !== undefined) return v;
    }
    const sym = findSymbol(id);
    return sym?.addr === undefined ? undefined : BigInt(sym.addr);
  };
  let source = trimmed;
  const colon = trimmed.indexOf(":");
  if (arch.addressing.kind === "segmented" && colon >= 0) {
    const codeSeg = segmentFor(arch, regs, "code") ?? 0;
    const base = arch.addressing.toLinear ? arch.addressing.toLinear(codeSeg, 0) : 0;
    const right = trimmed.slice(colon + 1).replace(IDENT, (word) => {
      const isReg = arch.registers.some((r) => r.id.toLowerCase() === word.toLowerCase());
      const sym = isReg ? undefined : findSymbol(word);
      if (sym?.addr === undefined) return word;
      const off = (((sym.addr - base) % 0x10000) + 0x10000) % 0x10000;
      return `0x${off.toString(16)}`;
    });
    source = `${trimmed.slice(0, colon)}:${right}`;
  }
  const res = arch.addressing.parse(source, resolveReg);
  return typeof res === "number" ? { ok: true, addr: res } : { ok: false, error: res.error };
}

/** Addresses whose byte differs between two windows (only the overlapping part is compared). */
export function diffWindows(
  prev: { addr: number; bytes: Uint8Array } | undefined,
  next: { addr: number; bytes: Uint8Array },
): number[] {
  if (!prev) return [];
  const from = Math.max(prev.addr, next.addr);
  const to = Math.min(prev.addr + prev.bytes.length, next.addr + next.bytes.length);
  const out: number[] = [];
  for (let a = from; a < to; a++) {
    if (prev.bytes[a - prev.addr] !== next.bytes[a - next.addr]) out.push(a);
  }
  return out;
}
