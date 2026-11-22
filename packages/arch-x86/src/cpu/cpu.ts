// biome-ignore-all lint/style/noNonNullAssertion: hot path reads typed arrays / tables that are always in range
import type { Bus, CpuCore, InstrFlow, StepResult } from "@webemu/emu-core";
import { Decoded, decodeInto, EA_BASE, EA_INDEX, SEG_DS, SEG_NONE } from "../decode/decoder";
import {
  AF,
  ARITH,
  CF,
  DF,
  FLAGS_FIXED,
  FLAGS_WRITABLE,
  IF,
  OF,
  PARITY,
  PF,
  SF,
  TF,
  ZF,
} from "./flags";

const OK: StepResult = Object.freeze({ kind: "ok" }) as StepResult;
const HALT: StepResult = Object.freeze({ kind: "halt" }) as StepResult;

// slot ids used by getReg/setReg
const SLOT: Record<string, number> = {
  AX: 0,
  CX: 1,
  DX: 2,
  BX: 3,
  SP: 4,
  BP: 5,
  SI: 6,
  DI: 7,
  ES: 8,
  CS: 9,
  SS: 10,
  DS: 11,
  IP: 12,
  FLAGS: 13,
  AL: 16,
  CL: 17,
  DL: 18,
  BL: 19,
  AH: 20,
  CH: 21,
  DH: 22,
  BH: 23,
};

/** Size of the blob produced by {@link X86Cpu.saveRegs}. */
export const REGS_BLOB_BYTES = 28;

const LITTLE_ENDIAN = new Uint8Array(Uint16Array.of(1).buffer)[0] === 1;

/**
 * Intel 8086 interpreter. Instructions are decoded by the shared table-driven decoder into a
 * reusable {@link Decoded} (no allocation per step) and executed by a `switch` on the opcode.
 * Flags are computed eagerly. REP string instructions run one iteration per `step()` and keep
 * IP on the instruction (prefixes included) until the repeat finishes.
 */
export class X86Cpu implements CpuCore {
  /** Backing store of `r` followed by `s` (12 contiguous words), for fast register-blob copies. */
  private readonly file = new Uint16Array(12);
  private readonly file32 = new Uint32Array(this.file.buffer);
  /** General registers in hardware encoding order: AX CX DX BX SP BP SI DI. */
  readonly r = this.file.subarray(0, 8);
  /** Segment registers in hardware encoding order: ES CS SS DS. */
  readonly s = this.file.subarray(8, 12);
  /** `saveRegsInto` destination whose aligned 32-bit view is cached in `dst32`. */
  private dstBound: Uint8Array | null = null;
  private dst32: Uint32Array | null = null;
  ip = 0;
  /** FLAGS without the fixed bits. */
  private fl = 0;
  /** True when the last step() left IP on a REP-prefixed string instruction to be continued. */
  repPending = false;
  /** Number of instructions (REP iterations count individually) executed since reset. */
  steps = 0;
  private readonly d = new Decoded();
  private eaBase = 0;
  private eaOff = 0;
  /** `steps` value at the last `lastFlow()` call (consume-once bookkeeping). */
  private flowSeen = 0;

  constructor(private readonly bus: Bus) {
    this.reset();
  }

  // ───────────────────────────── state accessors ─────────────────────────────

  reset(): void {
    this.r.fill(0);
    this.s.fill(0);
    this.s[1] = 0xffff;
    this.ip = 0;
    this.fl = 0;
    this.repPending = false;
    this.steps = 0;
    this.flowSeen = 0;
  }

  /** FLAGS register value (fixed bits included). */
  get flags(): number {
    return (this.fl | FLAGS_FIXED) & 0xffff;
  }

  set flags(v: number) {
    this.fl = v & FLAGS_WRITABLE;
  }

  /** Linear address of CS:IP. */
  pc(): number {
    return ((this.s[1]! << 4) + this.ip) & 0xfffff;
  }

  getSeg(i: number): number {
    return this.s[i]!;
  }

  getReg16(id: string): number {
    const slot = SLOT[id];
    if (slot === undefined || slot >= 16) throw new Error(`unknown 16-bit register ${id}`);
    return this.readSlot(slot);
  }

  setReg16(id: string, v: number): void {
    const slot = SLOT[id];
    if (slot === undefined || slot >= 16) throw new Error(`unknown 16-bit register ${id}`);
    this.writeSlot(slot, v);
  }

  private readSlot(slot: number): number {
    if (slot < 8) return this.r[slot]!;
    if (slot < 12) return this.s[slot - 8]!;
    if (slot === 12) return this.ip;
    if (slot === 13) return this.flags;
    return slot < 20 ? this.r[slot - 16]! & 0xff : this.r[slot - 20]! >> 8;
  }

  private writeSlot(slot: number, v: number): void {
    if (slot < 8) this.r[slot] = v;
    else if (slot < 12) this.s[slot - 8] = v;
    else if (slot === 12) this.ip = v & 0xffff;
    else if (slot === 13) this.flags = v;
    else if (slot < 20) this.r[slot - 16] = (this.r[slot - 16]! & 0xff00) | (v & 0xff);
    else this.r[slot - 20] = (this.r[slot - 20]! & 0xff) | ((v & 0xff) << 8);
  }

  getReg(id: string): bigint {
    const slot = SLOT[id];
    if (slot === undefined) throw new Error(`unknown register ${id}`);
    return BigInt(this.readSlot(slot));
  }

  setReg(id: string, v: bigint): void {
    const slot = SLOT[id];
    if (slot === undefined) throw new Error(`unknown register ${id}`);
    this.writeSlot(slot, Number(BigInt.asUintN(16, v)));
  }

  /** Raw register file: AX CX DX BX SP BP SI DI ES CS SS DS IP FLAGS as little-endian u16. */
  saveRegs(): Uint8Array {
    const out = new Uint8Array(REGS_BLOB_BYTES);
    const dv = new DataView(out.buffer);
    for (let i = 0; i < 14; i++) dv.setUint16(i * 2, this.readSlot(i), true);
    return out;
  }

  /** Allocation-free {@link saveRegs}: same layout, written at `offset` of `dst`. */
  saveRegsInto(dst: Uint8Array, offset: number): void {
    if (dst !== this.dstBound) {
      this.dstBound = dst;
      const aligned = LITTLE_ENDIAN && (dst.byteOffset & 3) === 0;
      this.dst32 = aligned ? new Uint32Array(dst.buffer, dst.byteOffset, dst.length >> 2) : null;
    }
    const w = this.dst32;
    if (w !== null && (offset & 3) === 0 && offset + REGS_BLOB_BYTES <= dst.length) {
      // Fast path: 7 aligned 32-bit stores (two 16-bit registers each).
      const f = this.file32;
      const i = offset >> 2;
      w[i] = f[0]!;
      w[i + 1] = f[1]!;
      w[i + 2] = f[2]!;
      w[i + 3] = f[3]!;
      w[i + 4] = f[4]!;
      w[i + 5] = f[5]!;
      w[i + 6] = this.ip | (this.flags << 16);
      return;
    }
    dst.set(this.saveRegs(), offset);
  }

  /** Control-flow class of the instruction run by the last `step()` (as the disassembler says); consume-once. */
  lastFlow(): InstrFlow {
    if (this.steps === this.flowSeen) return "next";
    this.flowSeen = this.steps;
    const d = this.d;
    return d.rep !== 0 && d.info.str ? "rep" : d.info.flow;
  }

  /** Length in bytes (prefixes included) of the instruction run by the last `step()`. */
  lastLen(): number {
    return this.d.len;
  }

  loadRegs(b: Uint8Array): void {
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    for (let i = 0; i < 14; i++) this.writeSlot(i, dv.getUint16(i * 2, true));
    this.repPending = false;
  }

  // ─────────────────────────────── bus helpers ───────────────────────────────

  private rd8(base: number, off: number): number {
    return this.bus.read8((base + off) & 0xfffff);
  }

  private rd16(base: number, off: number): number {
    if (off !== 0xffff) return this.bus.read16((base + off) & 0xfffff);
    return this.bus.read8((base + 0xffff) & 0xfffff) | (this.bus.read8(base & 0xfffff) << 8);
  }

  private wr8(base: number, off: number, v: number): void {
    this.bus.write8((base + off) & 0xfffff, v);
  }

  private wr16(base: number, off: number, v: number): void {
    if (off !== 0xffff) {
      this.bus.write16((base + off) & 0xfffff, v);
    } else {
      this.bus.write8((base + 0xffff) & 0xfffff, v);
      this.bus.write8(base & 0xfffff, v >> 8);
    }
  }

  push16(v: number): void {
    const sp = (this.r[4]! - 2) & 0xffff;
    this.r[4] = sp;
    this.wr16(this.s[2]! << 4, sp, v);
  }

  pop16(): number {
    const sp = this.r[4]!;
    const v = this.rd16(this.s[2]! << 4, sp);
    this.r[4] = sp + 2;
    return v;
  }

  /** Pop IP, CS, FLAGS. */
  iret(): void {
    this.ip = this.pop16();
    this.s[1] = this.pop16();
    this.flags = this.pop16();
  }

  /** Dispatch interrupt `vector` through the IVT; the current IP is the return address. */
  interrupt(vector: number): void {
    this.push16(this.flags);
    this.fl &= ~(IF | TF);
    this.push16(this.s[1]!);
    this.push16(this.ip);
    const a = (vector & 0xff) * 4;
    this.ip = this.bus.read16(a);
    this.s[1] = this.bus.read16(a + 2);
  }

  // ───────────────────────────── operand helpers ─────────────────────────────

  private g8(i: number): number {
    return i < 4 ? this.r[i]! & 0xff : this.r[i - 4]! >> 8;
  }

  private s8(i: number, v: number): void {
    if (i < 4) this.r[i] = (this.r[i]! & 0xff00) | v;
    else this.r[i - 4] = (this.r[i - 4]! & 0xff) | (v << 8);
  }

  private computeEa(d: Decoded): void {
    const rm = d.rm;
    let off: number;
    let seg = SEG_DS;
    if (d.mod === 0 && rm === 6) {
      off = d.disp;
    } else {
      off = this.r[EA_BASE[rm]!]! + d.disp;
      const ix = EA_INDEX[rm]!;
      if (ix >= 0) off += this.r[ix]!;
      if (rm === 2 || rm === 3 || rm === 6) seg = 2; // SS
    }
    if (d.seg !== SEG_NONE) seg = d.seg;
    this.eaBase = this.s[seg]! << 4;
    this.eaOff = off & 0xffff;
  }

  private ge8(d: Decoded): number {
    return d.mod === 3 ? this.g8(d.rm) : this.rd8(this.eaBase, this.eaOff);
  }

  private se8(d: Decoded, v: number): void {
    if (d.mod === 3) this.s8(d.rm, v);
    else this.wr8(this.eaBase, this.eaOff, v);
  }

  private ge16(d: Decoded): number {
    return d.mod === 3 ? this.r[d.rm]! : this.rd16(this.eaBase, this.eaOff);
  }

  private se16(d: Decoded, v: number): void {
    if (d.mod === 3) this.r[d.rm] = v;
    else this.wr16(this.eaBase, this.eaOff, v);
  }

  // ─────────────────────────────────── ALU ───────────────────────────────────

  private add8(a: number, b: number, c: number): number {
    const t = a + b + c;
    const res = t & 0xff;
    this.fl =
      (this.fl & ~ARITH) |
      (t >> 8) |
      PARITY[res]! |
      ((a ^ b ^ res) & 0x10) |
      (res === 0 ? ZF : 0) |
      (res & 0x80) |
      (((a ^ res) & (b ^ res) & 0x80) << 4);
    return res;
  }

  private add16(a: number, b: number, c: number): number {
    const t = a + b + c;
    const res = t & 0xffff;
    this.fl =
      (this.fl & ~ARITH) |
      (t >> 16) |
      PARITY[res & 0xff]! |
      ((a ^ b ^ res) & 0x10) |
      (res === 0 ? ZF : 0) |
      ((res >> 8) & 0x80) |
      (((a ^ res) & (b ^ res) & 0x8000) >> 4);
    return res;
  }

  private sub8(a: number, b: number, c: number): number {
    const t = a - b - c;
    const res = t & 0xff;
    this.fl =
      (this.fl & ~ARITH) |
      (t < 0 ? CF : 0) |
      PARITY[res]! |
      ((a ^ b ^ res) & 0x10) |
      (res === 0 ? ZF : 0) |
      (res & 0x80) |
      (((a ^ b) & (a ^ res) & 0x80) << 4);
    return res;
  }

  private sub16(a: number, b: number, c: number): number {
    const t = a - b - c;
    const res = t & 0xffff;
    this.fl =
      (this.fl & ~ARITH) |
      (t < 0 ? CF : 0) |
      PARITY[res & 0xff]! |
      ((a ^ b ^ res) & 0x10) |
      (res === 0 ? ZF : 0) |
      ((res >> 8) & 0x80) |
      (((a ^ b) & (a ^ res) & 0x8000) >> 4);
    return res;
  }

  private logic8(res: number): number {
    this.fl = (this.fl & ~ARITH) | PARITY[res]! | (res === 0 ? ZF : 0) | (res & 0x80);
    return res;
  }

  private logic16(res: number): number {
    this.fl = (this.fl & ~ARITH) | PARITY[res & 0xff]! | (res === 0 ? ZF : 0) | ((res >> 8) & 0x80);
    return res;
  }

  /** ADD OR ADC SBB AND SUB XOR CMP (CMP returns the discarded difference). */
  private alu8(f: number, a: number, b: number): number {
    switch (f) {
      case 0:
        return this.add8(a, b, 0);
      case 1:
        return this.logic8(a | b);
      case 2:
        return this.add8(a, b, this.fl & CF);
      case 3:
        return this.sub8(a, b, this.fl & CF);
      case 4:
        return this.logic8(a & b);
      case 6:
        return this.logic8(a ^ b);
      default:
        return this.sub8(a, b, 0);
    }
  }

  private alu16(f: number, a: number, b: number): number {
    switch (f) {
      case 0:
        return this.add16(a, b, 0);
      case 1:
        return this.logic16(a | b);
      case 2:
        return this.add16(a, b, this.fl & CF);
      case 3:
        return this.sub16(a, b, this.fl & CF);
      case 4:
        return this.logic16(a & b);
      case 6:
        return this.logic16(a ^ b);
      default:
        return this.sub16(a, b, 0);
    }
  }

  private inc8(a: number): number {
    const res = (a + 1) & 0xff;
    this.fl =
      (this.fl & ~(ARITH & ~CF)) |
      PARITY[res]! |
      ((a ^ 1 ^ res) & 0x10) |
      (res === 0 ? ZF : 0) |
      (res & 0x80) |
      (res === 0x80 ? OF : 0);
    return res;
  }

  private dec8(a: number): number {
    const res = (a - 1) & 0xff;
    this.fl =
      (this.fl & ~(ARITH & ~CF)) |
      PARITY[res]! |
      ((a ^ 1 ^ res) & 0x10) |
      (res === 0 ? ZF : 0) |
      (res & 0x80) |
      (res === 0x7f ? OF : 0);
    return res;
  }

  private inc16(a: number): number {
    const res = (a + 1) & 0xffff;
    this.fl =
      (this.fl & ~(ARITH & ~CF)) |
      PARITY[res & 0xff]! |
      ((a ^ 1 ^ res) & 0x10) |
      (res === 0 ? ZF : 0) |
      ((res >> 8) & 0x80) |
      (res === 0x8000 ? OF : 0);
    return res;
  }

  private dec16(a: number): number {
    const res = (a - 1) & 0xffff;
    this.fl =
      (this.fl & ~(ARITH & ~CF)) |
      PARITY[res & 0xff]! |
      ((a ^ 1 ^ res) & 0x10) |
      (res === 0 ? ZF : 0) |
      ((res >> 8) & 0x80) |
      (res === 0x7fff ? OF : 0);
    return res;
  }

  /** Rotate/shift group. `op` is ModRM.reg of the D0-D3 group. */
  private shift(op: number, value: number, cnt: number, bits: 8 | 16): number {
    if (cnt === 0) return value;
    const msb = bits === 8 ? 0x80 : 0x8000;
    const mask = bits === 8 ? 0xff : 0xffff;
    const sub = msb >> 1;
    let v = value;
    let cf = this.fl & CF;
    let of = 0;
    let szp = false;
    switch (op) {
      case 0: // ROL
        for (let i = 0; i < cnt; i++) {
          cf = v & msb ? 1 : 0;
          v = ((v << 1) | cf) & mask;
        }
        of = (v & msb ? 1 : 0) ^ cf;
        break;
      case 1: // ROR
        for (let i = 0; i < cnt; i++) {
          cf = v & 1;
          v = (v >> 1) | (cf ? msb : 0);
        }
        of = (v & msb ? 1 : 0) ^ (v & sub ? 1 : 0);
        break;
      case 2: // RCL
        for (let i = 0; i < cnt; i++) {
          const nc = v & msb ? 1 : 0;
          v = ((v << 1) | cf) & mask;
          cf = nc;
        }
        of = (v & msb ? 1 : 0) ^ cf;
        break;
      case 3: // RCR
        for (let i = 0; i < cnt; i++) {
          const nc = v & 1;
          v = (v >> 1) | (cf ? msb : 0);
          cf = nc;
        }
        of = (v & msb ? 1 : 0) ^ (v & sub ? 1 : 0);
        break;
      case 4: // SHL
      case 6: // (SAL alias; SETMO handled by caller)
        for (let i = 0; i < cnt; i++) {
          cf = v & msb ? 1 : 0;
          v = (v << 1) & mask;
        }
        of = (v & msb ? 1 : 0) ^ cf;
        szp = true;
        break;
      case 5: // SHR
        for (let i = 0; i < cnt; i++) {
          cf = v & 1;
          of = v & msb ? 1 : 0;
          v >>= 1;
        }
        szp = true;
        break;
      default: // SAR
        for (let i = 0; i < cnt; i++) {
          cf = v & 1;
          v = (v >> 1) | (v & msb);
        }
        of = 0;
        szp = true;
        break;
    }
    let fl = (this.fl & ~(CF | OF)) | cf | (of ? OF : 0);
    if (szp) {
      fl =
        (fl & ~(PF | ZF | SF | AF)) |
        PARITY[v & 0xff]! |
        (v === 0 ? ZF : 0) |
        (bits === 8 ? v & 0x80 : (v >> 8) & 0x80);
    }
    this.fl = fl;
    return v;
  }

  private cond(c: number): boolean {
    const f = this.fl;
    let r: boolean;
    switch (c >> 1) {
      case 0:
        r = (f & OF) !== 0;
        break;
      case 1:
        r = (f & CF) !== 0;
        break;
      case 2:
        r = (f & ZF) !== 0;
        break;
      case 3:
        r = (f & (CF | ZF)) !== 0;
        break;
      case 4:
        r = (f & SF) !== 0;
        break;
      case 5:
        r = (f & PF) !== 0;
        break;
      case 6:
        r = ((f & SF) !== 0) !== ((f & OF) !== 0);
        break;
      default:
        r = (f & ZF) !== 0 || ((f & SF) !== 0) !== ((f & OF) !== 0);
        break;
    }
    return (c & 1) === 0 ? r : !r;
  }

  // ───────────────────────────── string primitives ───────────────────────────

  /** One iteration of MOVS/CMPS/STOS/LODS/SCAS. `op` is the opcode (A4-A7, AA-AF). */
  private strIter(op: number, srcSeg: number): void {
    const r = this.r;
    const word = (op & 1) !== 0;
    const delta = this.fl & DF ? (word ? -2 : -1) : word ? 2 : 1;
    const esBase = this.s[0]! << 4;
    switch (op & 0xfe) {
      case 0xa4: {
        // MOVS
        const sb = this.s[srcSeg]! << 4;
        if (word) this.wr16(esBase, r[7]!, this.rd16(sb, r[6]!));
        else this.wr8(esBase, r[7]!, this.rd8(sb, r[6]!));
        r[6] = r[6]! + delta;
        r[7] = r[7]! + delta;
        break;
      }
      case 0xa6: {
        // CMPS
        const sb = this.s[srcSeg]! << 4;
        if (word) this.sub16(this.rd16(sb, r[6]!), this.rd16(esBase, r[7]!), 0);
        else this.sub8(this.rd8(sb, r[6]!), this.rd8(esBase, r[7]!), 0);
        r[6] = r[6]! + delta;
        r[7] = r[7]! + delta;
        break;
      }
      case 0xaa: // STOS
        if (word) this.wr16(esBase, r[7]!, r[0]!);
        else this.wr8(esBase, r[7]!, r[0]! & 0xff);
        r[7] = r[7]! + delta;
        break;
      case 0xac: {
        // LODS
        const sb = this.s[srcSeg]! << 4;
        if (word) r[0] = this.rd16(sb, r[6]!);
        else r[0] = (r[0]! & 0xff00) | this.rd8(sb, r[6]!);
        r[6] = r[6]! + delta;
        break;
      }
      default: // SCAS
        if (word) this.sub16(r[0]!, this.rd16(esBase, r[7]!), 0);
        else this.sub8(r[0]! & 0xff, this.rd8(esBase, r[7]!), 0);
        r[7] = r[7]! + delta;
        break;
    }
  }

  // ───────────────────────────────── execution ───────────────────────────────

  step(): StepResult {
    const d = this.d;
    const r = this.r;
    const s = this.s;
    const startIp = this.ip;
    decodeInto(d, this.bus, s[1]! << 4, startIp);
    const next = (startIp + d.len) & 0xffff;
    const tf0 = this.fl & TF;
    this.ip = next;
    this.repPending = false;
    this.steps++;
    const op = d.op;
    if (d.hasModrm && d.mod !== 3 && op !== 0x8f) this.computeEa(d);

    if (op < 0x40 && (op & 7) < 6) {
      const f = op >> 3;
      switch (op & 7) {
        case 0: {
          const v = this.alu8(f, this.ge8(d), this.g8(d.reg));
          if (f !== 7) this.se8(d, v);
          break;
        }
        case 1: {
          const v = this.alu16(f, this.ge16(d), r[d.reg]!);
          if (f !== 7) this.se16(d, v);
          break;
        }
        case 2: {
          const v = this.alu8(f, this.g8(d.reg), this.ge8(d));
          if (f !== 7) this.s8(d.reg, v);
          break;
        }
        case 3: {
          const v = this.alu16(f, r[d.reg]!, this.ge16(d));
          if (f !== 7) r[d.reg] = v;
          break;
        }
        case 4: {
          const v = this.alu8(f, r[0]! & 0xff, d.imm);
          if (f !== 7) r[0] = (r[0]! & 0xff00) | v;
          break;
        }
        default: {
          const v = this.alu16(f, r[0]!, d.imm);
          if (f !== 7) r[0] = v;
          break;
        }
      }
    } else {
      switch (op) {
        case 0x06:
        case 0x0e:
        case 0x16:
        case 0x1e:
          this.push16(s[(op >> 3) & 3]!);
          break;
        case 0x07:
        case 0x0f:
        case 0x17:
        case 0x1f:
          s[(op >> 3) & 3] = this.pop16();
          break;
        case 0x27: {
          // DAA
          const oldAl = r[0]! & 0xff;
          const oldCf = this.fl & CF;
          let al = oldAl;
          let cf = 0;
          let af = 0;
          if ((al & 0x0f) > 9 || this.fl & AF) {
            al += 6;
            af = AF;
            al &= 0xff;
          }
          if (oldCf || oldAl > (this.fl & AF ? 0x9f : 0x99)) {
            al = (al + 0x60) & 0xff;
            cf = 1;
          }
          this.fl = (this.fl & ~ARITH) | cf | af | PARITY[al]! | (al === 0 ? ZF : 0) | (al & 0x80);
          r[0] = (r[0]! & 0xff00) | al;
          break;
        }
        case 0x2f: {
          // DAS
          const oldAl = r[0]! & 0xff;
          const oldCf = this.fl & CF;
          let al = oldAl;
          let cf = 0;
          let af = 0;
          if ((al & 0x0f) > 9 || this.fl & AF) {
            al -= 6;
            af = AF;
            al &= 0xff;
          }
          if (oldCf || oldAl > (this.fl & AF ? 0x9f : 0x99)) {
            al = (al - 0x60) & 0xff;
            cf = 1;
          }
          this.fl = (this.fl & ~ARITH) | cf | af | PARITY[al]! | (al === 0 ? ZF : 0) | (al & 0x80);
          r[0] = (r[0]! & 0xff00) | al;
          break;
        }
        case 0x37: {
          // AAA
          if ((r[0]! & 0x0f) > 9 || this.fl & AF) {
            r[0] = ((((r[0]! >> 8) + 1) & 0xff) << 8) | (((r[0]! & 0xff) + 6) & 0x0f);
            this.fl |= AF | CF;
          } else {
            r[0] = r[0]! & 0xff0f;
            this.fl &= ~(AF | CF);
          }
          break;
        }
        case 0x3f: {
          // AAS
          if ((r[0]! & 0x0f) > 9 || this.fl & AF) {
            r[0] = ((((r[0]! >> 8) - 1) & 0xff) << 8) | (((r[0]! & 0xff) - 6) & 0x0f);
            this.fl |= AF | CF;
          } else {
            r[0] = r[0]! & 0xff0f;
            this.fl &= ~(AF | CF);
          }
          break;
        }
        case 0x40:
        case 0x41:
        case 0x42:
        case 0x43:
        case 0x44:
        case 0x45:
        case 0x46:
        case 0x47:
          r[op & 7] = this.inc16(r[op & 7]!);
          break;
        case 0x48:
        case 0x49:
        case 0x4a:
        case 0x4b:
        case 0x4c:
        case 0x4d:
        case 0x4e:
        case 0x4f:
          r[op & 7] = this.dec16(r[op & 7]!);
          break;
        case 0x54: // PUSH SP pushes the already decremented value on the 8086
          this.push16((r[4]! - 2) & 0xffff);
          break;
        case 0x50:
        case 0x51:
        case 0x52:
        case 0x53:
        case 0x55:
        case 0x56:
        case 0x57:
          this.push16(r[op & 7]!);
          break;
        case 0x58:
        case 0x59:
        case 0x5a:
        case 0x5b:
        case 0x5c:
        case 0x5d:
        case 0x5e:
        case 0x5f:
          r[op & 7] = this.pop16();
          break;
        case 0x60:
        case 0x61:
        case 0x62:
        case 0x63:
        case 0x64:
        case 0x65:
        case 0x66:
        case 0x67:
        case 0x68:
        case 0x69:
        case 0x6a:
        case 0x6b:
        case 0x6c:
        case 0x6d:
        case 0x6e:
        case 0x6f:
        case 0x70:
        case 0x71:
        case 0x72:
        case 0x73:
        case 0x74:
        case 0x75:
        case 0x76:
        case 0x77:
        case 0x78:
        case 0x79:
        case 0x7a:
        case 0x7b:
        case 0x7c:
        case 0x7d:
        case 0x7e:
        case 0x7f:
          if (this.cond(op & 0xf)) this.ip = (next + d.imm) & 0xffff;
          break;
        case 0x80:
        case 0x82: {
          const v = this.alu8(d.reg, this.ge8(d), d.imm);
          if (d.reg !== 7) this.se8(d, v);
          break;
        }
        case 0x81:
        case 0x83: {
          const v = this.alu16(d.reg, this.ge16(d), d.imm);
          if (d.reg !== 7) this.se16(d, v);
          break;
        }
        case 0x84:
          this.logic8(this.ge8(d) & this.g8(d.reg));
          break;
        case 0x85:
          this.logic16(this.ge16(d) & r[d.reg]!);
          break;
        case 0x86: {
          const a = this.ge8(d);
          const b = this.g8(d.reg);
          this.se8(d, b);
          this.s8(d.reg, a);
          break;
        }
        case 0x87: {
          const a = this.ge16(d);
          const b = r[d.reg]!;
          this.se16(d, b);
          r[d.reg] = a;
          break;
        }
        case 0x88:
          this.se8(d, this.g8(d.reg));
          break;
        case 0x89:
          this.se16(d, r[d.reg]!);
          break;
        case 0x8a:
          this.s8(d.reg, this.ge8(d));
          break;
        case 0x8b:
          r[d.reg] = this.ge16(d);
          break;
        case 0x8c:
          this.se16(d, s[d.reg & 3]!);
          break;
        case 0x8d:
          r[d.reg] = this.eaOff;
          break;
        case 0x8e:
          s[d.reg & 3] = this.ge16(d);
          break;
        case 0x8f: {
          const v = this.pop16();
          if (d.mod !== 3) this.computeEa(d);
          this.se16(d, v);
          break;
        }
        case 0x90:
          break;
        case 0x91:
        case 0x92:
        case 0x93:
        case 0x94:
        case 0x95:
        case 0x96:
        case 0x97: {
          const t = r[0]!;
          r[0] = r[op & 7]!;
          r[op & 7] = t;
          break;
        }
        case 0x98:
          r[0] = (((r[0]! & 0xff) << 24) >> 24) & 0xffff;
          break;
        case 0x99:
          r[2] = r[0]! & 0x8000 ? 0xffff : 0;
          break;
        case 0x9a: {
          this.push16(s[1]!);
          this.push16(next);
          this.ip = d.imm;
          s[1] = d.imm2;
          break;
        }
        case 0x9b: // WAIT
          break;
        case 0x9c:
          this.push16(this.flags);
          break;
        case 0x9d:
          this.flags = this.pop16();
          break;
        case 0x9e:
          this.fl = (this.fl & ~0xd5) | ((r[0]! >> 8) & 0xd5);
          break;
        case 0x9f:
          r[0] = (r[0]! & 0xff) | (((this.fl & 0xd5) | 2) << 8);
          break;
        case 0xa0:
        case 0xa1:
        case 0xa2:
        case 0xa3: {
          const base = s[d.seg === SEG_NONE ? SEG_DS : d.seg]! << 4;
          switch (op) {
            case 0xa0:
              r[0] = (r[0]! & 0xff00) | this.rd8(base, d.imm);
              break;
            case 0xa1:
              r[0] = this.rd16(base, d.imm);
              break;
            case 0xa2:
              this.wr8(base, d.imm, r[0]! & 0xff);
              break;
            default:
              this.wr16(base, d.imm, r[0]!);
              break;
          }
          break;
        }
        case 0xa4:
        case 0xa5:
        case 0xa6:
        case 0xa7:
        case 0xaa:
        case 0xab:
        case 0xac:
        case 0xad:
        case 0xae:
        case 0xaf: {
          const srcSeg = d.seg === SEG_NONE ? SEG_DS : d.seg;
          if (d.rep === 0) {
            this.strIter(op, srcSeg);
          } else if (r[1] !== 0) {
            this.strIter(op, srcSeg);
            r[1] = r[1]! - 1;
            let again = r[1] !== 0;
            if (again && (op & 0xf6) === 0xa6) {
              const zf = (this.fl & ZF) !== 0;
              again = d.rep === 0xf3 ? zf : !zf;
            }
            if (again) {
              this.ip = startIp;
              this.repPending = true;
            }
          }
          break;
        }
        case 0xa8:
          this.logic8(r[0]! & 0xff & d.imm);
          break;
        case 0xa9:
          this.logic16(r[0]! & d.imm);
          break;
        case 0xb0:
        case 0xb1:
        case 0xb2:
        case 0xb3:
        case 0xb4:
        case 0xb5:
        case 0xb6:
        case 0xb7:
          this.s8(op & 7, d.imm);
          break;
        case 0xb8:
        case 0xb9:
        case 0xba:
        case 0xbb:
        case 0xbc:
        case 0xbd:
        case 0xbe:
        case 0xbf:
          r[op & 7] = d.imm;
          break;
        case 0xc0:
        case 0xc2:
          this.ip = this.pop16();
          r[4] = r[4]! + d.imm;
          break;
        case 0xc1:
        case 0xc3:
          this.ip = this.pop16();
          break;
        case 0xc4:
        case 0xc5:
          if (d.mod !== 3) {
            const off = this.rd16(this.eaBase, this.eaOff);
            const seg = this.rd16(this.eaBase, (this.eaOff + 2) & 0xffff);
            r[d.reg] = off;
            s[op === 0xc4 ? 0 : 3] = seg;
          }
          break;
        case 0xc6:
          this.se8(d, d.imm);
          break;
        case 0xc7:
          this.se16(d, d.imm);
          break;
        case 0xc8:
        case 0xca:
          this.ip = this.pop16();
          s[1] = this.pop16();
          r[4] = r[4]! + d.imm;
          break;
        case 0xc9:
        case 0xcb:
          this.ip = this.pop16();
          s[1] = this.pop16();
          break;
        case 0xcc:
          this.interrupt(3);
          break;
        case 0xcd:
          this.interrupt(d.imm);
          break;
        case 0xce:
          if (this.fl & OF) this.interrupt(4);
          break;
        case 0xcf:
          this.iret();
          break;
        case 0xd0:
        case 0xd1:
        case 0xd2:
        case 0xd3: {
          const cnt = op < 0xd2 ? 1 : r[1]! & 0xff;
          if (op & 1) {
            const v = this.ge16(d);
            if (d.reg === 6) {
              if (cnt !== 0) {
                this.setmo();
                this.se16(d, 0xffff);
              }
            } else this.se16(d, this.shift(d.reg, v, cnt, 16));
          } else {
            const v = this.ge8(d);
            if (d.reg === 6) {
              if (cnt !== 0) {
                this.setmo();
                this.se8(d, 0xff);
              }
            } else this.se8(d, this.shift(d.reg, v, cnt, 8));
          }
          break;
        }
        case 0xd4: {
          const al = r[0]! & 0xff;
          if (d.imm === 0) {
            this.logic8(0); // flags of the (zero) result are visible in the pushed FLAGS
            this.interrupt(0);
            break;
          }
          const q = (al / d.imm) | 0;
          const rem = al % d.imm;
          r[0] = (q << 8) | rem;
          this.logic8(rem);
          break;
        }
        case 0xd5: {
          const al = (r[0]! & 0xff) + ((r[0]! >> 8) & 0xff) * d.imm;
          const res = al & 0xff;
          r[0] = res;
          this.logic8(res);
          break;
        }
        case 0xd6:
          r[0] = (r[0]! & 0xff00) | (this.fl & CF ? 0xff : 0);
          break;
        case 0xd7: {
          const base = s[d.seg === SEG_NONE ? SEG_DS : d.seg]! << 4;
          r[0] = (r[0]! & 0xff00) | this.rd8(base, (r[3]! + (r[0]! & 0xff)) & 0xffff);
          break;
        }
        case 0xd8:
        case 0xd9:
        case 0xda:
        case 0xdb:
        case 0xdc:
        case 0xdd:
        case 0xde:
        case 0xdf:
          break; // coprocessor escape: ModRM consumed, no effect
        case 0xe0:
        case 0xe1:
        case 0xe2: {
          const cx = (r[1]! - 1) & 0xffff;
          r[1] = cx;
          let take = cx !== 0;
          if (op === 0xe0) take = take && (this.fl & ZF) === 0;
          else if (op === 0xe1) take = take && (this.fl & ZF) !== 0;
          if (take) this.ip = (next + d.imm) & 0xffff;
          break;
        }
        case 0xe3:
          if (r[1] === 0) this.ip = (next + d.imm) & 0xffff;
          break;
        case 0xe4:
          r[0] = (r[0]! & 0xff00) | (this.bus.ioIn(d.imm, 8) & 0xff);
          break;
        case 0xe5:
          r[0] = this.bus.ioIn(d.imm, 16) & 0xffff;
          break;
        case 0xe6:
          this.bus.ioOut(d.imm, 8, r[0]! & 0xff);
          break;
        case 0xe7:
          this.bus.ioOut(d.imm, 16, r[0]!);
          break;
        case 0xe8:
          this.push16(next);
          this.ip = (next + d.imm) & 0xffff;
          break;
        case 0xe9:
        case 0xeb:
          this.ip = (next + d.imm) & 0xffff;
          break;
        case 0xea:
          this.ip = d.imm;
          s[1] = d.imm2;
          break;
        case 0xec:
          r[0] = (r[0]! & 0xff00) | (this.bus.ioIn(r[2]!, 8) & 0xff);
          break;
        case 0xed:
          r[0] = this.bus.ioIn(r[2]!, 16) & 0xffff;
          break;
        case 0xee:
          this.bus.ioOut(r[2]!, 8, r[0]! & 0xff);
          break;
        case 0xef:
          this.bus.ioOut(r[2]!, 16, r[0]!);
          break;
        case 0xf0: // LOCK / REP prefixes are folded into the decoded instruction;
        case 0xf1: // reaching here means only a bare-prefix overflow run
        case 0xf2:
        case 0xf3:
        case 0x26:
        case 0x2e:
        case 0x36:
        case 0x3e:
          break;
        case 0xf4:
          this.ip = startIp;
          this.steps--;
          this.flowSeen = -1; // keep lastFlow() fresh for this (uncounted) step
          return HALT;
        case 0xf5:
          this.fl ^= CF;
          break;
        case 0xf6:
          this.group3b(d);
          break;
        case 0xf7:
          this.group3w(d);
          break;
        case 0xf8:
          this.fl &= ~CF;
          break;
        case 0xf9:
          this.fl |= CF;
          break;
        case 0xfa:
          this.fl &= ~IF;
          break;
        case 0xfb:
          this.fl |= IF;
          break;
        case 0xfc:
          this.fl &= ~DF;
          break;
        case 0xfd:
          this.fl |= DF;
          break;
        case 0xfe:
          if (d.reg === 0) this.se8(d, this.inc8(this.ge8(d)));
          else if (d.reg === 1) this.se8(d, this.dec8(this.ge8(d)));
          else this.group5(d, next);
          break;
        default: // 0xff
          this.group5(d, next);
          break;
      }
    }
    if (tf0 && this.fl & TF) this.interrupt(1);
    return OK;
  }

  /** SETMO (D0-D3 /6): result is all ones; flags are those of an all-ones result (SF, PF). */
  private setmo(): void {
    this.fl = (this.fl & ~(CF | OF | AF | ZF | SF | PF)) | SF | PF;
  }

  /**
   * Flags left behind when DIV/IDIV raise INT 0 (observable in the FLAGS image pushed on the
   * stack). They are the flags of the last compare of the microcode's shift-subtract loop:
   * `hi - divisor` for the initial overflow check, or (IDIV, quotient out of signed range) the
   * last shifted partial remainder minus the divisor. CF always ends up clear.
   */
  private divError(
    hi: number,
    lo: number,
    divisor: number,
    bits: 8 | 16,
    loop: boolean,
  ): undefined {
    let cmp = hi;
    if (loop && hi < divisor) {
      const m = bits === 8 ? 0xff : 0xffff;
      const msb = bits === 8 ? 0x80 : 0x8000;
      let a = hi;
      let c = lo;
      for (let i = 0; i < bits; i++) {
        const carry = a & msb;
        a = ((a << 1) | ((c >> (bits - 1)) & 1)) & m;
        c = (c << 1) & m;
        cmp = a;
        if (carry || a >= divisor) a = (a - divisor) & m;
      }
    }
    if (bits === 8) this.sub8(cmp, divisor, 0);
    else this.sub16(cmp, divisor, 0);
    this.fl &= ~CF;
    this.interrupt(0);
  }

  private group5(d: Decoded, next: number): void {
    const r = this.r;
    switch (d.reg) {
      case 0:
        this.se16(d, this.inc16(this.ge16(d)));
        break;
      case 1:
        this.se16(d, this.dec16(this.ge16(d)));
        break;
      case 2: {
        const t = this.ge16(d);
        this.push16(next);
        this.ip = t;
        break;
      }
      case 3: {
        if (d.mod === 3) break; // register form is undefined on real hardware
        const off = this.rd16(this.eaBase, this.eaOff);
        const seg = this.rd16(this.eaBase, (this.eaOff + 2) & 0xffff);
        this.push16(this.s[1]!);
        this.push16(next);
        this.ip = off;
        this.s[1] = seg;
        break;
      }
      case 4:
        this.ip = this.ge16(d);
        break;
      case 5: {
        if (d.mod === 3) break;
        const off = this.rd16(this.eaBase, this.eaOff);
        const seg = this.rd16(this.eaBase, (this.eaOff + 2) & 0xffff);
        this.ip = off;
        this.s[1] = seg;
        break;
      }
      default: {
        const v = this.ge16(d);
        this.push16(d.mod === 3 && d.rm === 4 ? (r[4]! - 2) & 0xffff : v);
        break;
      }
    }
  }

  private group3b(d: Decoded): undefined {
    const r = this.r;
    const v = this.ge8(d);
    switch (d.reg) {
      case 0:
      case 1:
        this.logic8(v & d.imm);
        break;
      case 2:
        this.se8(d, ~v & 0xff);
        break;
      case 3:
        this.se8(d, this.sub8(0, v, 0));
        break;
      case 4: {
        let p = (r[0]! & 0xff) * v;
        const ovf = p > 0xff;
        if (d.rep) p = -p;
        r[0] = p;
        this.fl = (this.fl & ~(CF | OF)) | (ovf ? CF | OF : 0);
        break;
      }
      case 5: {
        let p = (((r[0]! & 0xff) << 24) >> 24) * ((v << 24) >> 24);
        const ovf = p !== (p << 24) >> 24;
        if (d.rep) p = -p;
        r[0] = p & 0xffff;
        this.fl = (this.fl & ~(CF | OF)) | (ovf ? CF | OF : 0);
        break;
      }
      case 6: {
        const n = r[0]!;
        const q = v === 0 ? 0x100 : Math.floor(n / v);
        if (q > 0xff) return this.divError(n >> 8, n & 0xff, v, 8, false);
        r[0] = (((n % v) & 0xff) << 8) | q;
        break;
      }
      default: {
        const n = (r[0]! << 16) >> 16;
        const dv = (v << 24) >> 24;
        const an = Math.abs(n);
        const av = Math.abs(dv);
        let q = dv === 0 ? 0x100 : Math.trunc(n / dv);
        const rem = n - q * dv;
        if (d.rep) q = -q;
        if (dv === 0 || q > 0x7f || q < -0x7f)
          return this.divError(an >> 8, an & 0xff, av, 8, true);
        r[0] = ((rem & 0xff) << 8) | (q & 0xff);
        break;
      }
    }
  }

  private group3w(d: Decoded): undefined {
    const r = this.r;
    const v = this.ge16(d);
    switch (d.reg) {
      case 0:
      case 1:
        this.logic16(v & d.imm);
        break;
      case 2:
        this.se16(d, ~v & 0xffff);
        break;
      case 3:
        this.se16(d, this.sub16(0, v, 0));
        break;
      case 4: {
        let p = r[0]! * v;
        const ovf = p > 0xffff;
        if (d.rep) p = -p;
        r[0] = p & 0xffff;
        r[2] = Math.floor(p / 65536) & 0xffff;
        this.fl = (this.fl & ~(CF | OF)) | (ovf ? CF | OF : 0);
        break;
      }
      case 5: {
        let p = ((r[0]! << 16) >> 16) * ((v << 16) >> 16);
        const ovf = p < -0x8000 || p > 0x7fff;
        if (d.rep) p = -p;
        r[0] = p & 0xffff;
        r[2] = Math.floor(p / 65536) & 0xffff;
        this.fl = (this.fl & ~(CF | OF)) | (ovf ? CF | OF : 0);
        break;
      }
      case 6: {
        const n = r[2]! * 65536 + r[0]!;
        const q = v === 0 ? 0x10000 : Math.floor(n / v);
        if (q > 0xffff) return this.divError(r[2]!, r[0]!, v, 16, false);
        r[0] = q;
        r[2] = n % v;
        break;
      }
      default: {
        const n = (r[2]! << 16) | r[0]!;
        const dv = (v << 16) >> 16;
        const an = Math.abs(n);
        const av = Math.abs(dv);
        let q = dv === 0 ? 0x10000 : Math.trunc(n / dv);
        const rem = n - q * dv;
        if (d.rep) q = -q;
        if (dv === 0 || q > 0x7fff || q < -0x7fff) {
          return this.divError(Math.floor(an / 65536), an % 65536, av, 16, true);
        }
        r[0] = q & 0xffff;
        r[2] = rem & 0xffff;
        break;
      }
    }
  }
}
