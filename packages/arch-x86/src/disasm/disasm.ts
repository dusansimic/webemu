import type {
  DecodeCtx,
  DecodedInstr,
  Disassembler,
  InstrFlow,
  ReadOnlyBus,
} from "@webemu/emu-core";
import { Decoded, decodeInto, SEG_NONE } from "../decode/decoder";
import { K, type Kind } from "../decode/tables";

const R8 = ["AL", "CL", "DL", "BL", "AH", "CH", "DH", "BH"] as const;
const R16 = ["AX", "CX", "DX", "BX", "SP", "BP", "SI", "DI"] as const;
const SEGS = ["ES", "CS", "SS", "DS"] as const;
const EA = ["BX+SI", "BX+DI", "BP+SI", "BP+DI", "SI", "DI", "BP", "BX"] as const;

/** Prefix bytes beyond this are reported as a stray `DB` byte instead of an instruction. */
const MAX_PREFIX_RUN = 14;

/** `0105h`-style number: upper-case hex, zero-padded, leading `0` if it would start with a letter. */
export function hexNum(v: number, digits: number): string {
  const s = (v >>> 0).toString(16).toUpperCase().padStart(digits, "0");
  return `${/^[A-F]/.test(s) ? "0" : ""}${s}h`;
}

const SIZE_DEFINING = new Set<Kind>([K.Gb, K.Gv, K.Sw, K.AL, K.AX, K.Rb, K.Rv, K.Rs]);

const scratch = new Decoded();

function signedDisp(v: number, digits: number): string {
  return `${v < 0 ? "-" : "+"}${hexNum(Math.abs(v), digits)}`;
}

function memText(d: Decoded, seg: boolean): string {
  const pre = seg && d.seg !== SEG_NONE ? `${SEGS[d.seg]}:` : "";
  if (d.mod === 0 && d.rm === 6) return `${pre}[${hexNum(d.disp, 4)}]`;
  let body = EA[d.rm] as string;
  if (d.mod === 1) body += signedDisp(d.disp, 2);
  else if (d.mod === 2) body += signedDisp(d.disp >= 0x8000 ? d.disp - 0x10000 : d.disp, 4);
  return `${pre}[${body}]`;
}

/**
 * Intel/emu8086-style disassembler for the 8086 (including the undocumented forms the CPU
 * executes). Uses the same table-driven decoder as the CPU.
 */
export const x86Disassembler: Disassembler = {
  maxInstrBytes: 6,
  decode(bus: ReadOnlyBus, addr: number, ctx?: DecodeCtx): DecodedInstr {
    const modeCs = ctx?.mode?.cs;
    let cs: number;
    let ip: number;
    if (typeof modeCs === "number") {
      cs = modeCs & 0xffff;
      ip = (addr - cs * 16) & 0xffff;
    } else {
      ip = addr & 0xffff;
      cs = ((addr - ip) >>> 4) & 0xffff;
    }
    const base = cs * 16;
    const d = decodeInto(scratch, bus, base, ip, MAX_PREFIX_RUN);

    if (d.overflow) {
      const b = bus.read8((base + ip) & 0xfffff);
      const operands = hexNum(b, 2);
      return {
        addr,
        len: 1,
        bytes: Uint8Array.of(b),
        mnemonic: "DB",
        operands,
        text: `DB ${operands}`,
        flow: "next",
      };
    }

    const bytes = new Uint8Array(d.len);
    for (let i = 0; i < d.len; i++) bytes[i] = bus.read8((base + ((ip + i) & 0xffff)) & 0xfffff);

    const info = d.info;
    const op = d.op;
    const next = (ip + d.len) & 0xffff;
    const sizeKnown = info.ops.some((k) => SIZE_DEFINING.has(k));
    let target: number | undefined;
    let segUsed = false;

    const rm = (k: Kind): string => {
      if (d.mod === 3) {
        if (k === K.Eb) return R8[d.rm] as string;
        return R16[d.rm] as string;
      }
      segUsed = true;
      const mem = memText(d, true);
      if (k === K.M || sizeKnown) return mem;
      return `${k === K.Eb ? "BYTE" : k === K.Ed ? "DWORD" : "WORD"} PTR ${mem}`;
    };

    const parts: string[] = [];
    for (const k of info.ops) {
      switch (k) {
        case K.Eb:
        case K.Ev:
        case K.Ed:
        case K.M:
          parts.push(rm(k));
          break;
        case K.Gb:
          parts.push(R8[d.reg] as string);
          break;
        case K.Gv:
          parts.push(R16[d.reg] as string);
          break;
        case K.Sw:
          parts.push(SEGS[d.reg & 3] as string);
          break;
        case K.Ib:
          parts.push(hexNum(d.imm, 2));
          break;
        case K.Ibs:
        case K.Iw:
          parts.push(hexNum(d.imm, 4));
          break;
        case K.Jb:
        case K.Jw: {
          const off = (next + d.imm) & 0xffff;
          target = (base + off) & 0xfffff;
          // E9 whose target a 2-byte short jump could reach: keep the long form on reassembly.
          let near = "";
          if (op === 0xe9) {
            const rel = (((off - (ip + 2)) & 0xffff) ^ 0x8000) - 0x8000;
            if (rel >= -128 && rel <= 127) near = "NEAR ";
          }
          parts.push(near + (ctx?.symbolFor?.(target) ?? hexNum(off, 4)));
          break;
        }
        case K.Ap: {
          target = (d.imm2 * 16 + d.imm) & 0xfffff;
          parts.push(ctx?.symbolFor?.(target) ?? `${hexNum(d.imm2, 4)}:${hexNum(d.imm, 4)}`);
          break;
        }
        case K.Ob:
        case K.Ov: {
          segUsed = true;
          const pre = d.seg !== SEG_NONE ? `${SEGS[d.seg]}:` : "";
          parts.push(`${pre}[${hexNum(d.imm, 4)}]`);
          break;
        }
        case K.Rb:
          parts.push(R8[op & 7] as string);
          break;
        case K.Rv:
          parts.push(R16[op & 7] as string);
          break;
        case K.Rs:
          parts.push(SEGS[(op >> 3) & 3] as string);
          break;
        case K.AL:
          parts.push("AL");
          break;
        case K.AX:
          parts.push("AX");
          break;
        case K.CL:
          parts.push("CL");
          break;
        case K.DX:
          parts.push("DX");
          break;
        case K.One:
          parts.push("1");
          break;
        case K.Esc: {
          parts.push(hexNum(((op & 7) << 3) | d.reg, 2));
          if (d.mod === 3) parts.push(R16[d.rm] as string);
          else {
            segUsed = true;
            parts.push(memText(d, true));
          }
          break;
        }
      }
    }

    // prefixes
    let mnemonic = info.mnemonic;
    const pre: string[] = [];
    if (d.lock) pre.push("LOCK");
    let flow: InstrFlow = info.flow;
    if (d.rep !== 0) {
      pre.push(d.rep === 0xf2 ? "REPNE" : info.cmp ? "REPE" : "REP");
      if (info.str) flow = "rep";
    }
    if (d.seg !== SEG_NONE && !segUsed) pre.push(`${SEGS[d.seg]}:`);
    if (pre.length > 0) mnemonic = `${pre.join(" ")} ${mnemonic}`;

    const operands = parts.join(", ");
    const out: DecodedInstr = {
      addr,
      len: d.len,
      bytes,
      mnemonic,
      operands,
      text: operands ? `${mnemonic} ${operands}` : mnemonic,
      flow,
    };
    if (target !== undefined && info.branch) out.target = target;
    return out;
  },
};
