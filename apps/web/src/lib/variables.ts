import { type AsmSymbol, type Endianness, formatValue, parseValue } from "@webemu/emu-core";
import { bytesToWord, wordToBytes } from "./inspector";

export type VarFormat = "hex" | "bin" | "oct" | "sdec" | "udec" | "ascii";

export const VAR_FORMATS: { value: VarFormat; label: string }[] = [
  { value: "hex", label: "HEX" },
  { value: "bin", label: "BIN" },
  { value: "oct", label: "OCT" },
  { value: "sdec", label: "SIGNED" },
  { value: "udec", label: "UNSIGNED" },
  { value: "ascii", label: "CHAR" },
];

export const DEFAULT_VAR_FORMAT: VarFormat = "hex";
export const MAX_ELEMENTS = 4096;
const DEFAULT_ARRAY_ELEMENTS = 16;

/** emu8086 default: arrays show up to 16 elements, scalars one. */
export function defaultElements(sym: AsmSymbol): number {
  return sym.count > 1 ? Math.min(sym.count, DEFAULT_ARRAY_ELEMENTS) : 1;
}

export function clampElements(n: number): number {
  return Math.max(1, Math.min(MAX_ELEMENTS, Math.floor(n)));
}

export function varTypeName(elemBytes: number): string {
  switch (elemBytes) {
    case 1:
      return "byte";
    case 2:
      return "word";
    case 4:
      return "dword";
    case 8:
      return "qword";
    default:
      return `${elemBytes} bytes`;
  }
}

/** Escaped, quoted rendering of characters (printable ASCII stays literal). */
export function escapeChars(codes: number[]): string {
  let out = "";
  for (const c of codes) {
    if (c === 0x22) out += '\\"';
    else if (c === 0x5c) out += "\\\\";
    else if (c >= 0x20 && c < 0x7f) out += String.fromCharCode(c);
    else if (c === 0x0a) out += "\\n";
    else if (c === 0x0d) out += "\\r";
    else if (c === 0x09) out += "\\t";
    else if (c === 0) out += "\\0";
    else out += `\\x${c.toString(16).toUpperCase().padStart(2, "0")}`;
  }
  return `"${out}"`;
}

export interface VarValueSource {
  /** Bytes of `elements * elemBytes` in memory order (shorter when not read yet). */
  bytes: Uint8Array | undefined;
  elemBytes: number;
  elements: number;
  endianness: Endianness;
}

/** Text for the value cell: elements comma-separated, or one escaped string for CHAR. */
export function formatElements(src: VarValueSource, format: VarFormat): string {
  const { bytes, elemBytes, elements, endianness } = src;
  const total = elemBytes * elements;
  if (!bytes || bytes.length < total) return "··";
  if (format === "ascii") return escapeChars(Array.from(bytes.subarray(0, total)));
  const bits = elemBytes * 8;
  const parts: string[] = [];
  for (let i = 0; i < elements; i++) {
    const v = bytesToWord(bytes.subarray(i * elemBytes, (i + 1) * elemBytes), endianness);
    parts.push(
      formatValue(v, bits, format, format === "bin" ? { groupBin: elemBytes > 1 } : undefined),
    );
  }
  return parts.join(", ");
}

/** Dialog prefill: re-parseable by `parseVarInput` in the chosen format. */
export function editText(src: VarValueSource, format: VarFormat): string {
  const { bytes, elemBytes, elements, endianness } = src;
  const total = elemBytes * elements;
  if (!bytes || bytes.length < total) return "";
  if (format === "ascii") {
    const codes = Array.from(bytes.subarray(0, total));
    if (elemBytes === 1 && codes.every((c) => c >= 0x20 && c < 0x7f && c !== 0x27)) {
      return `'${String.fromCharCode(...codes)}'`;
    }
  }
  const bits = elemBytes * 8;
  const out: string[] = [];
  for (let i = 0; i < elements; i++) {
    const v = bytesToWord(bytes.subarray(i * elemBytes, (i + 1) * elemBytes), endianness);
    switch (format) {
      case "hex":
        out.push(formatValue(v, bits, "hex", { prefix: true }));
        break;
      case "bin":
        out.push(formatValue(v, bits, "bin", { prefix: true }));
        break;
      case "oct":
        out.push(`${formatValue(v, bits, "oct")}o`);
        break;
      case "sdec":
        out.push(formatValue(v, bits, "sdec"));
        break;
      default:
        out.push(formatValue(v, bits, "udec"));
    }
  }
  return out.join(", ");
}

/** Split on commas that are not inside quotes. */
export function splitList(text: string): string[] {
  const parts: string[] = [];
  let cur = "";
  let quote: string | null = null;
  for (const ch of text) {
    if (quote) {
      cur += ch;
      if (ch === quote) quote = null;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      cur += ch;
    } else if (ch === ",") {
      parts.push(cur);
      cur = "";
    } else cur += ch;
  }
  parts.push(cur);
  return parts.map((p) => p.trim());
}

export type ParsedVarInput = { ok: true; bytes: Uint8Array; elements: number } | ParseFailure;
interface ParseFailure {
  ok: false;
  error: string;
}

/**
 * Parse a number (any radix), expression (`5 + 2`), comma list (`1, 2, 3`) or string
 * (`'hello', 0`) into memory bytes of `elemBytes`-wide elements.
 */
export function parseVarInput(
  text: string,
  elemBytes: number,
  endianness: Endianness,
): ParsedVarInput {
  const bits = elemBytes * 8;
  if (text.trim() === "") return { ok: false, error: "empty input" };
  const values: bigint[] = [];
  for (const part of splitList(text)) {
    if (part === "") return { ok: false, error: "empty list item" };
    const q = part.charAt(0);
    if ((q === "'" || q === '"') && part.length >= 4 && part.endsWith(q)) {
      // string literal with 2+ characters: one element per character
      for (const ch of part.slice(1, -1)) {
        const code = ch.codePointAt(0) ?? 0;
        if (code > 0xff) return { ok: false, error: `character "${ch}" is outside 8-bit range` };
        values.push(BigInt(code));
      }
      continue;
    }
    // range check on a wide parse so overflow is reported instead of wrapped
    const wide = parseValue(part, 128);
    if (!wide.ok) return wide;
    const v = BigInt.asIntN(128, wide.value);
    const min = -(1n << BigInt(bits - 1));
    const max = (1n << BigInt(bits)) - 1n;
    if (v < min || v > max) return { ok: false, error: `value out of range for ${bits} bits` };
    values.push(BigInt.asUintN(bits, v));
  }
  if (values.length > MAX_ELEMENTS) return { ok: false, error: `at most ${MAX_ELEMENTS} elements` };
  const bytes = new Uint8Array(values.length * elemBytes);
  values.forEach((v, i) => {
    bytes.set(wordToBytes(v, bits, endianness), i * elemBytes);
  });
  return { ok: true, bytes, elements: values.length };
}

export interface WatchPlan {
  id: string;
  addr: number;
  len: number;
}

export interface VarSpan {
  name: string;
  addr: number;
  len: number;
}

const MERGE_GAP = 64;

/** Cluster variable spans into few watch windows (gaps below 64 bytes are merged). */
export function planWatches(spans: VarSpan[], prefix = "variables:"): WatchPlan[] {
  const sorted = [...spans].sort((a, b) => a.addr - b.addr);
  const out: WatchPlan[] = [];
  for (const s of sorted) {
    const last = out[out.length - 1];
    if (last && s.addr <= last.addr + last.len + MERGE_GAP) {
      last.len = Math.max(last.len, s.addr + s.len - last.addr);
    } else {
      out.push({ id: `${prefix}${out.length}`, addr: s.addr, len: s.len });
    }
  }
  return out;
}
