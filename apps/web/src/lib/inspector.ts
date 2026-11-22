import { type ParseResult, parseValue, type ValueFormat } from "@webemu/emu-core";

export type InspectorField = Exclude<ValueFormat, "ascii">;

export const INSPECTOR_FIELDS: { fmt: InspectorField; label: string }[] = [
  { fmt: "hex", label: "Hex" },
  { fmt: "udec", label: "Unsigned" },
  { fmt: "sdec", label: "Signed" },
  { fmt: "oct", label: "Octal" },
  { fmt: "bin", label: "Binary" },
];

/**
 * Parse text typed into one inspector field. Bare digits are interpreted in the
 * field's radix (hex field: `ff` = 0xFF); everything else goes through `parseValue`
 * (`1Ah`, `0x1A`, `'A'`, `-5`, expressions...).
 */
export function parseField(fmt: InspectorField, text: string, bits: number): ParseResult {
  const t = text.trim();
  if (fmt === "hex" && /^[0-9a-f]+$/i.test(t)) return parseValue(`0x${t}`, bits);
  if (fmt === "bin" && /^[01][01 _]*$/.test(t)) {
    return parseValue(`0b${t.replace(/[ _]/g, "")}`, bits);
  }
  if (fmt === "oct" && /^[0-7]+$/.test(t)) return parseValue(`${t}o`, bits);
  return parseValue(t, bits);
}

/** Bytes (in memory order) of `value` for a `bits`-wide memory word. */
export function wordToBytes(value: bigint, bits: number, endianness: "little" | "big"): Uint8Array {
  const n = Math.ceil(bits / 8);
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const b = Number((value >> BigInt(i * 8)) & 0xffn);
    out[endianness === "little" ? i : n - 1 - i] = b;
  }
  return out;
}

export function bytesToWord(bytes: Uint8Array, endianness: "little" | "big"): bigint {
  let v = 0n;
  const n = bytes.length;
  for (let i = 0; i < n; i++) {
    const b = BigInt(bytes[endianness === "little" ? n - 1 - i : i] ?? 0);
    v = (v << 8n) | b;
  }
  return v;
}
