import { parseNumberWord } from "./format";
import type { AddressFormatCtx, AddressModel, ParseError } from "./types";

type ResolveReg = (id: string) => bigint | undefined;

const err = (error: string): ParseError => ({ ok: false, error });

function hexDigits(bits: number): number {
  return Math.ceil(bits / 4);
}

function hex(v: number, digits: number): string {
  return v.toString(16).toUpperCase().padStart(digits, "0");
}

/** Parse one atom: register, `0x..`, `$..`, `..h`, or bare hex digits. */
function parseAtom(text: string, resolve: ResolveReg): number | ParseError {
  const t = text.trim();
  if (t === "") return err("empty address");
  const r = resolve(t) ?? resolve(t.toUpperCase());
  if (r !== undefined) return Number(r);
  if (/^[0-9a-fA-F]+$/.test(t)) return Number.parseInt(t, 16);
  if (/^\$[0-9a-fA-F]+$/.test(t)) return Number.parseInt(t.slice(1), 16);
  const n = parseNumberWord(t);
  if (n !== undefined) return Number(n);
  return err(`invalid address "${t}"`);
}

/** Parse `atom (+|- atom)*` into a (non-wrapped) number. */
function parseSum(text: string, resolve: ResolveReg): number | ParseError {
  const parts = text.trim().split(/([+-])/);
  let total = 0;
  let sign = 1;
  let expectAtom = true;
  for (const part of parts) {
    if (!expectAtom) {
      sign = part === "-" ? -1 : 1;
      expectAtom = true;
      continue;
    }
    const v = parseAtom(part, resolve);
    if (typeof v !== "number") return v;
    total += sign * v;
    expectAtom = false;
  }
  return total;
}

/** Flat address space of `bits` address bits. */
export function flatAddressModel(bits: number): AddressModel {
  const space = 2 ** bits;
  return {
    kind: "flat",
    format: (linear) => hex(linear, hexDigits(bits)),
    parse(text, resolve) {
      const v = parseSum(text, resolve);
      if (typeof v !== "number") return v;
      return v >= 0 && v < space ? v : err("address out of range");
    },
  };
}

export interface SegmentedAddressOptions {
  /** Segment is shifted left by this many bits to form the base. */
  shift: number;
  segBits: number;
  offBits: number;
  addressBits: number;
}

/** Register-free segment:offset model (linear = seg << shift + off, wrapped to addressBits). */
export function segmentedAddressModel(o: SegmentedAddressOptions): AddressModel {
  const space = 2 ** o.addressBits;
  const segSpace = 2 ** o.segBits;
  const offSpace = 2 ** o.offBits;
  const segDigits = hexDigits(o.segBits);
  const offDigits = hexDigits(o.offBits);
  const wrap = (v: number) => ((v % space) + space) % space;
  const toLinear = (seg: number, off: number) => wrap(seg * 2 ** o.shift + off);
  return {
    kind: "segmented",
    toLinear,
    format(linear: number, ctx?: AddressFormatCtx) {
      if (ctx?.segment !== undefined) {
        const off = wrap(linear - ctx.segment * 2 ** o.shift);
        return `${hex(ctx.segment, segDigits)}:${hex(off % offSpace, offDigits)}`;
      }
      return hex(linear, hexDigits(o.addressBits));
    },
    formatLogical: (seg, off) => `${hex(seg, segDigits)}:${hex(off, offDigits)}`,
    parse(text, resolve) {
      const colon = text.indexOf(":");
      if (colon < 0) {
        const v = parseSum(text, resolve);
        if (typeof v !== "number") return v;
        if (v < 0 || v >= space) return err(`address out of range (max ${hex(space - 1, 1)})`);
        return v;
      }
      const seg = parseSum(text.slice(0, colon), resolve);
      if (typeof seg !== "number") return seg;
      const off = parseSum(text.slice(colon + 1), resolve);
      if (typeof off !== "number") return off;
      if (seg < 0 || seg >= segSpace) return err("segment out of range");
      return toLinear(seg, ((off % offSpace) + offSpace) % offSpace);
    },
  };
}
