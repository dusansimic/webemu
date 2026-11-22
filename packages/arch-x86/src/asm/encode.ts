/**
 * 8086 instruction encoder. Encodings follow NASM's default optimisation (verified against NASM by
 * the golden corpus): sign-extended imm8 forms, accumulator short forms, direct-address moffs forms,
 * `rm,reg` direction for reg,reg moves, short jumps whenever the target is in range.
 */

import type { SymDef } from "@webemu/asm-kit";
import { AsmError } from "@webemu/asm-kit";
import type { ImmOp, MemOp, Operand, RegOp } from "./operands";
import { SEG_PREFIX_BYTE } from "./registers";

export interface EncodeEnv {
  /** Segment offset of the first byte of the statement (before any REP/LOCK/segment prefix). */
  statementOffset: number;
  /** Bytes emitted before the instruction proper by prefixes on the same statement. */
  prefixLen: number;
  /** Unique key of this statement for monotonic size decisions. */
  site: string;
  floor(key: string, needed: number): number;
  inFarProc: boolean;
  expandJcc: boolean;
  /** Segment value of the code segment being assembled. */
  curSeg: number;
}

interface Span {
  col: number;
  endCol: number;
}

const fail = (msg: string, at: Span): never => {
  throw new AsmError(msg, at.col, at.endCol);
};

const s16 = (v: number | bigint) => Number(BigInt.asIntN(16, BigInt(v)));
const lo = (v: number) => v & 0xff;
const hi = (v: number) => (v >> 8) & 0xff;
const w16 = (v: number) => [lo(v), hi(v)];

export const ALU_OPS = ["ADD", "OR", "ADC", "SBB", "AND", "SUB", "XOR", "CMP"];
export const SHIFT_OPS: Record<string, number> = {
  ROL: 0,
  ROR: 1,
  RCL: 2,
  RCR: 3,
  SHL: 4,
  SAL: 4,
  SHR: 5,
  SAR: 7,
};
export const GROUP3_OPS: Record<string, number> = {
  NOT: 2,
  NEG: 3,
  MUL: 4,
  IMUL: 5,
  DIV: 6,
  IDIV: 7,
};

const CC: Record<string, number> = {
  O: 0,
  NO: 1,
  B: 2,
  C: 2,
  NAE: 2,
  AE: 3,
  NB: 3,
  NC: 3,
  E: 4,
  Z: 4,
  NE: 5,
  NZ: 5,
  BE: 6,
  NA: 6,
  A: 7,
  NBE: 7,
  S: 8,
  NS: 9,
  P: 10,
  PE: 10,
  NP: 11,
  PO: 11,
  L: 12,
  NGE: 12,
  GE: 13,
  NL: 13,
  LE: 14,
  NG: 14,
  G: 15,
  NLE: 15,
};

export const JCC_NAMES = Object.keys(CC).map((k) => `J${k}`);
const LOOPS: Record<string, number> = {
  LOOP: 0xe2,
  LOOPE: 0xe1,
  LOOPZ: 0xe1,
  LOOPNE: 0xe0,
  LOOPNZ: 0xe0,
  JCXZ: 0xe3,
};

const SIMPLE: Record<string, number[]> = {
  NOP: [0x90],
  HLT: [0xf4],
  CLC: [0xf8],
  STC: [0xf9],
  CMC: [0xf5],
  CLD: [0xfc],
  STD: [0xfd],
  CLI: [0xfa],
  STI: [0xfb],
  CBW: [0x98],
  CWD: [0x99],
  WAIT: [0x9b],
  FWAIT: [0x9b],
  LAHF: [0x9f],
  SAHF: [0x9e],
  PUSHF: [0x9c],
  POPF: [0x9d],
  AAA: [0x37],
  AAS: [0x3f],
  DAA: [0x27],
  DAS: [0x2f],
  IRET: [0xcf],
  INTO: [0xce],
  XLATB: [0xd7],
  SALC: [0xd6],
  MOVSB: [0xa4],
  MOVSW: [0xa5],
  CMPSB: [0xa6],
  CMPSW: [0xa7],
  STOSB: [0xaa],
  STOSW: [0xab],
  LODSB: [0xac],
  LODSW: [0xad],
  SCASB: [0xae],
  SCASW: [0xaf],
};

const LATER_CPU = new Set([
  "PUSHA",
  "POPA",
  "PUSHAD",
  "POPAD",
  "BOUND",
  "ENTER",
  "LEAVE",
  "INS",
  "INSB",
  "INSW",
  "OUTS",
  "OUTSB",
  "OUTSW",
  "MOVZX",
  "MOVSX",
  "BSF",
  "BSR",
  "BT",
  "BTS",
  "BTR",
  "BTC",
  "BSWAP",
  "CMPXCHG",
  "XADD",
  "CPUID",
  "RDTSC",
  "SHLD",
  "SHRD",
  "LSL",
  "LAR",
  "ARPL",
  "CWDE",
  "CDQ",
  "PUSHFD",
  "POPFD",
  "SYSCALL",
  "UD2",
  "FXSAVE",
]);

export const MNEMONICS: string[] = [
  ...ALU_OPS,
  ...Object.keys(SHIFT_OPS),
  ...Object.keys(GROUP3_OPS),
  ...JCC_NAMES,
  ...Object.keys(LOOPS),
  ...Object.keys(SIMPLE),
  "MOV",
  "PUSH",
  "POP",
  "INC",
  "DEC",
  "XCHG",
  "TEST",
  "LEA",
  "LDS",
  "LES",
  "JMP",
  "CALL",
  "RET",
  "RETF",
  "RETN",
  "INT",
  "IN",
  "OUT",
  "AAM",
  "AAD",
  "ESC",
  "XLAT",
  "MOVS",
  "CMPS",
  "STOS",
  "LODS",
  "SCAS",
];

export function isMnemonic(u: string): boolean {
  return mnemonicSet.has(u) || LATER_CPU.has(u);
}
const mnemonicSet = new Set(MNEMONICS);

// ───────────────────────────── ModRM helpers ─────────────────────────────

type TagRegOp = RegOp & { readonly __tag?: never };
const isGp = (o: Operand): o is TagRegOp => o.k === "reg" && !o.reg.seg;
const isSeg = (o: Operand): o is TagRegOp => o.k === "reg" && o.reg.seg;
const isRm = (o: Operand): o is RegOp | MemOp => isGp(o) || o.k === "mem";

function segPrefix(m: Operand): number[] {
  return m.k === "mem" && m.seg ? [SEG_PREFIX_BYTE[m.seg.num] as number] : [];
}

function describe(o: Operand): string {
  if (o.k === "reg") return `${o.reg.name} (${o.reg.size}-bit)`;
  if (o.k === "mem")
    return o.varName
      ? `variable ${o.varName} (${o.size === 1 ? "byte" : o.size === 2 ? "word" : `${o.size}-byte`})`
      : `memory operand (${o.size === 1 ? "byte" : o.size === 2 ? "word" : `${o.size}-byte`})`;
  return "operand";
}

function modrm(env: EncodeEnv, reg: number, rm: RegOp | MemOp, key: string): number[] {
  if (rm.k === "reg") return [0xc0 | (reg << 3) | rm.reg.num];
  const m = rm;
  if (!m.base && !m.index) {
    const d = Number(BigInt.asUintN(16, m.disp));
    if (!m.unresolved && (m.disp < -32768n || m.disp > 65535n))
      fail(`address ${m.disp} is out of the 16-bit range`, m);
    return [(reg << 3) | 6, ...w16(d)];
  }
  const b = m.base?.name;
  const i = m.index?.name;
  let rmCode: number;
  if (b === "BX" && i === "SI") rmCode = 0;
  else if (b === "BX" && i === "DI") rmCode = 1;
  else if (b === "BP" && i === "SI") rmCode = 2;
  else if (b === "BP" && i === "DI") rmCode = 3;
  else if (i === "SI") rmCode = 4;
  else if (i === "DI") rmCode = 5;
  else if (b === "BP") rmCode = 6;
  else rmCode = 7;
  if (!m.unresolved && (m.disp < -32768n || m.disp > 65535n))
    fail(`displacement ${m.disp} is out of the 16-bit range`, m);
  const d = s16(m.disp);
  let need: number;
  if (d === 0) need = rmCode === 6 ? 1 : 0;
  else need = d >= -128 && d <= 127 ? 1 : 2;
  const size = env.floor(`${env.site}:d${key}`, need);
  const mod = size === 0 ? 0 : size === 1 ? 1 : 2;
  const out = [(mod << 6) | (reg << 3) | rmCode];
  if (size === 1) out.push(lo(d));
  else if (size === 2) out.push(...w16(d));
  return out;
}

/** Full encoding `[segment prefix] opcode ModRM [disp]`. */
function withRm(
  env: EncodeEnv,
  opcode: number[],
  reg: number,
  rm: RegOp | MemOp,
  key = "0",
): number[] {
  return [...segPrefix(rm), ...opcode, ...modrm(env, reg, rm, key)];
}

function immRange(op: ImmOp, bits: 8 | 16): number {
  if (op.unresolved) return 0;
  const l = bits === 8 ? -128n : -32768n;
  const h = bits === 8 ? 255n : 65535n;
  if (op.value < l || op.value > h)
    fail(`value ${op.value} out of range for ${bits}-bit operand (${l}..${h})`, op);
  return Number(BigInt.asUintN(bits, op.value));
}

const NO_SIZE = "operand size unknown, use BYTE PTR or WORD PTR";

function needCount(m: string, ops: Operand[], n: number, at: Span): void {
  if (ops.length !== n)
    fail(
      `${m} takes ${n} operand${n === 1 ? "" : "s"}, ${ops.length} given`,
      ops[0] ? { col: ops[0].col, endCol: (ops[ops.length - 1] as Operand).endCol } : at,
    );
}

function noFar(ops: Operand[]): void {
  for (const o of ops) if (o.k === "far") fail("unexpected segment:offset operand", o);
}

/** Size in bits of a two-operand integer instruction (both operands checked against each other). */
function pairSize(a: Operand, b: Operand): 8 | 16 {
  let size = 0;
  for (const o of [a, b]) {
    const s = o.k === "reg" ? o.reg.size : o.k === "mem" ? o.size * 8 : 0;
    if (s === 0) continue;
    if (size !== 0 && s !== size)
      fail(
        `operand size mismatch: ${describe(a)} vs ${describe(b)}${
          o.k === "mem" && o.varName
            ? ` (use WORD PTR/BYTE PTR, or OFFSET ${o.varName} for its address)`
            : ""
        }`,
        b,
      );
    size = s;
  }
  if (size === 0) fail(NO_SIZE, a.k === "mem" ? a : b);
  if (size !== 8 && size !== 16)
    fail(
      `${size}-bit operands are not supported on the 8086 (use 8 or 16 bits)`,
      a.k === "mem" ? a : b,
    );
  return size as 8 | 16;
}

function singleSize(o: Operand): 8 | 16 {
  if (o.k === "reg") return o.reg.size;
  if (o.k === "mem") {
    if (o.size === 0) fail(NO_SIZE, o);
    if (o.size !== 1 && o.size !== 2)
      fail(`${o.size * 8}-bit operands are not supported here (use BYTE PTR or WORD PTR)`, o);
    return (o.size * 8) as 8 | 16;
  }
  return fail("register or memory operand expected", o);
}

// ───────────────────────────── instruction groups ─────────────────────────────

function aluOp(env: EncodeEnv, m: string, idx: number, ops: Operand[], at: Span): number[] {
  needCount(m, ops, 2, at);
  noFar(ops);
  const [d, s] = ops as [Operand, Operand];
  if (d.k === "imm") fail(`destination of ${m} cannot be an immediate value`, d);
  for (const o of ops)
    if (isSeg(o)) fail(`segment register ${o.reg.name} cannot be used with ${m}`, o);
  if (d.k === "mem" && s.k === "mem")
    fail(`${m} cannot have two memory operands (8086 has no memory-to-memory form)`, s);
  const base = idx * 8;
  if (s.k === "imm") {
    const size = singleSize(d);
    const dst = d as RegOp | MemOp;
    if (size === 8) {
      const v = immRange(s, 8);
      if (dst.k === "reg" && dst.reg.num === 0) return [base + 4, v];
      return withRm(env, [0x80], idx, dst, "0").concat([v]);
    }
    const v = immRange(s, 16);
    const fits8 = s.unresolved || (s16(v) >= -128 && s16(v) <= 127);
    const sz = env.floor(`${env.site}:i`, fits8 ? 1 : 2);
    if (sz === 1) return withRm(env, [0x83], idx, dst, "0").concat([lo(v)]);
    if (dst.k === "reg" && dst.reg.num === 0) return [base + 5, ...w16(v)];
    return withRm(env, [0x81], idx, dst, "0").concat(w16(v));
  }
  const size = pairSize(d, s);
  const w = size === 8 ? 0 : 1;
  if (s.k === "reg") return withRm(env, [base + w], s.reg.num, d as RegOp | MemOp);
  // s is memory, d must be a register
  return withRm(env, [base + 2 + w], (d as RegOp).reg.num, s as MemOp);
}

function testOp(env: EncodeEnv, ops: Operand[], at: Span): number[] {
  needCount("TEST", ops, 2, at);
  noFar(ops);
  const [d, s] = ops as [Operand, Operand];
  for (const o of ops)
    if (isSeg(o)) fail(`segment register ${o.reg.name} cannot be used with TEST`, o);
  if (d.k === "imm") fail("destination of TEST cannot be an immediate value", d);
  if (d.k === "mem" && s.k === "mem") fail("TEST cannot have two memory operands", s);
  if (s.k === "imm") {
    const size = singleSize(d);
    const dst = d as RegOp | MemOp;
    const v = immRange(s, size);
    if (dst.k === "reg" && dst.reg.num === 0) return size === 8 ? [0xa8, v] : [0xa9, ...w16(v)];
    return withRm(env, [size === 8 ? 0xf6 : 0xf7], 0, dst).concat(size === 8 ? [v] : w16(v));
  }
  const size = pairSize(d, s);
  const w = size === 8 ? 0x84 : 0x85;
  if (s.k === "reg") return withRm(env, [w], s.reg.num, d as RegOp | MemOp);
  return withRm(env, [w], (d as RegOp).reg.num, s as MemOp);
}

function movOp(env: EncodeEnv, ops: Operand[], at: Span): number[] {
  needCount("MOV", ops, 2, at);
  noFar(ops);
  const [d, s] = ops as [Operand, Operand];
  if (d.k === "imm") fail("destination of MOV cannot be an immediate value", d);
  if (isSeg(d)) {
    if (d.reg.name === "CS") fail("MOV to CS is not allowed (use a far JMP/CALL to change CS)", d);
    if (s.k === "imm")
      fail(
        `segment register ${d.reg.name} cannot be loaded with an immediate; load a general register first (MOV AX, value / MOV ${d.reg.name}, AX)`,
        s,
      );
    if (isSeg(s)) fail("cannot move between segment registers; go through a general register", s);
    if (s.k === "reg" && s.reg.size !== 16)
      fail(`${s.reg.name} is 8-bit; segment registers need a 16-bit source`, s);
    if (s.k === "mem") {
      if (s.size !== 0 && s.size !== 2)
        fail(`segment registers are 16-bit but ${describe(s)} is not a word`, s);
      return withRm(env, [0x8e], d.reg.num, s);
    }
    return withRm(env, [0x8e], d.reg.num, s as RegOp);
  }
  if (isSeg(s)) {
    if (d.k === "reg") {
      if (d.reg.size !== 16)
        fail(
          `${d.reg.name} is 8-bit; segment registers can only be stored in 16-bit destinations`,
          d,
        );
      return withRm(env, [0x8c], s.reg.num, d);
    }
    if (d.k === "mem") {
      if (d.size !== 0 && d.size !== 2)
        fail(`segment registers are 16-bit but ${describe(d)} is not a word`, d);
      return withRm(env, [0x8c], s.reg.num, d);
    }
  }
  if (d.k === "mem" && s.k === "mem")
    fail(
      "MOV cannot have two memory operands (8086 has no memory-to-memory MOV; use a register or MOVSB/MOVSW)",
      s,
    );
  if (s.k === "imm") {
    const size = singleSize(d);
    const v = immRange(s, size);
    if (d.k === "reg") return size === 8 ? [0xb0 + d.reg.num, v] : [0xb8 + d.reg.num, ...w16(v)];
    return withRm(env, [size === 8 ? 0xc6 : 0xc7], 0, d as MemOp).concat(size === 8 ? [v] : w16(v));
  }
  const size = pairSize(d, s);
  const w = size === 8 ? 0 : 1;
  const direct = (m: MemOp) => !m.base && !m.index;
  if (d.k === "reg" && s.k === "mem") {
    if (d.reg.num === 0 && direct(s))
      return [...segPrefix(s), 0xa0 + w, ...w16(Number(BigInt.asUintN(16, s.disp)))];
    return withRm(env, [0x8a + w], d.reg.num, s);
  }
  if (d.k === "mem" && s.k === "reg") {
    if (s.reg.num === 0 && direct(d))
      return [...segPrefix(d), 0xa2 + w, ...w16(Number(BigInt.asUintN(16, d.disp)))];
    return withRm(env, [0x88 + w], s.reg.num, d);
  }
  // reg, reg
  return withRm(env, [0x88 + w], (s as RegOp).reg.num, d as RegOp);
}

function pushPop(env: EncodeEnv, m: "PUSH" | "POP", ops: Operand[], at: Span): number[] {
  needCount(m, ops, 1, at);
  const o = ops[0] as Operand;
  const push = m === "PUSH";
  if (o.k === "reg") {
    if (o.reg.seg) {
      if (!push && o.reg.name === "CS")
        fail("POP CS is not available (use a far JMP to change CS)", o);
      const base = [0x06, 0x0e, 0x16, 0x1e][o.reg.num] as number;
      return [push ? base : base + 1];
    }
    if (o.reg.size !== 16) fail(`${m} needs a 16-bit operand, ${o.reg.name} is 8-bit`, o);
    return [(push ? 0x50 : 0x58) + o.reg.num];
  }
  if (o.k === "mem") {
    if (o.size !== 0 && o.size !== 2) fail(`${m} works on words; ${describe(o)} is not a word`, o);
    return withRm(env, [push ? 0xff : 0x8f], push ? 6 : 0, o);
  }
  if (o.k === "imm")
    return fail(
      push
        ? "PUSH with an immediate operand needs an 80186+; on the 8086 load it into a register first"
        : "POP needs a register or memory destination",
      o,
    );
  return fail("invalid operand", o);
}

function incDec(env: EncodeEnv, m: "INC" | "DEC", ops: Operand[], at: Span): number[] {
  needCount(m, ops, 1, at);
  const o = ops[0] as Operand;
  const n = m === "INC" ? 0 : 1;
  if (o.k === "imm" || o.k === "far") return fail(`${m} needs a register or memory operand`, o);
  if (isSeg(o)) return fail(`${m} cannot be applied to a segment register`, o);
  const size = singleSize(o);
  const rm = o as RegOp | MemOp;
  if (rm.k === "reg" && size === 16) return [(n === 0 ? 0x40 : 0x48) + rm.reg.num];
  return withRm(env, [size === 8 ? 0xfe : 0xff], n, rm);
}

function group3(env: EncodeEnv, m: string, ops: Operand[], at: Span): number[] {
  needCount(m, ops, 1, at);
  const o = ops[0] as Operand;
  if (o.k === "imm" || o.k === "far") return fail(`${m} needs a register or memory operand`, o);
  if (isSeg(o)) return fail(`${m} cannot be applied to a segment register`, o);
  const size = singleSize(o);
  return withRm(env, [size === 8 ? 0xf6 : 0xf7], GROUP3_OPS[m] as number, o as RegOp | MemOp);
}

function shiftOp(env: EncodeEnv, m: string, ops: Operand[], at: Span): number[] {
  needCount(m, ops, 2, at);
  const [d, c] = ops as [Operand, Operand];
  if (d.k === "imm" || d.k === "far") return fail(`${m} needs a register or memory destination`, d);
  if (isSeg(d)) return fail(`${m} cannot be applied to a segment register`, d);
  const size = singleSize(d);
  const rm = d as RegOp | MemOp;
  const n = SHIFT_OPS[m] as number;
  const w = size === 8 ? 0 : 1;
  if (c.k === "reg" && c.reg.name === "CL") return withRm(env, [0xd2 + w], n, rm);
  if (c.k === "imm") {
    if (c.unresolved || c.value === 1n) return withRm(env, [0xd0 + w], n, rm);
    return fail(
      `the 8086 can only ${m} by 1 or by CL (a count of ${c.value} needs an 80186+; use "MOV CL, ${c.value}" and "${m} ..., CL")`,
      c,
    );
  }
  return fail(`${m} count must be 1 or CL`, c);
}

function xchgOp(env: EncodeEnv, ops: Operand[], at: Span): number[] {
  needCount("XCHG", ops, 2, at);
  noFar(ops);
  const [a, b] = ops as [Operand, Operand];
  for (const o of ops) {
    if (o.k === "imm") fail("XCHG operands cannot be immediates", o);
    if (isSeg(o)) fail("XCHG cannot use segment registers", o);
  }
  if (a.k === "mem" && b.k === "mem") fail("XCHG cannot have two memory operands", b);
  const size = pairSize(a, b);
  if (size === 16 && a.k === "reg" && b.k === "reg") {
    if (a.reg.num === 0) return [0x90 + b.reg.num];
    if (b.reg.num === 0) return [0x90 + a.reg.num];
  }
  const w = size === 8 ? 0x86 : 0x87;
  // NASM: rm = first operand when it is a register, reg = second; memory always rm
  if (a.k === "mem") return withRm(env, [w], (b as RegOp).reg.num, a);
  if (b.k === "mem") return withRm(env, [w], (a as RegOp).reg.num, b);
  return withRm(env, [w], (b as RegOp).reg.num, a as RegOp);
}

function leaLdsLes(env: EncodeEnv, m: string, ops: Operand[], at: Span): number[] {
  needCount(m, ops, 2, at);
  const [r, mem] = ops as [Operand, Operand];
  if (!isGp(r) || r.reg.size !== 16) return fail(`${m} destination must be a 16-bit register`, r);
  if (mem.k !== "mem") return fail(`${m} needs a memory operand as source`, mem);
  const op = m === "LEA" ? 0x8d : m === "LDS" ? 0xc5 : 0xc4;
  if (m !== "LEA" && mem.size !== 0 && mem.size !== 4)
    fail(`${m} loads a far pointer: the memory operand must be DWORD (is ${describe(mem)})`, mem);
  return withRm(env, [op], r.reg.num, mem);
}

function inOut(m: "IN" | "OUT", ops: Operand[], at: Span): number[] {
  needCount(m, ops, 2, at);
  const acc = (m === "IN" ? ops[0] : ops[1]) as Operand;
  const port = (m === "IN" ? ops[1] : ops[0]) as Operand;
  if (acc.k !== "reg" || acc.reg.seg || acc.reg.num !== 0)
    return fail(`${m} ${m === "IN" ? "destination" : "source"} must be AL or AX`, acc);
  const w = acc.reg.size === 8 ? 0 : 1;
  if (port.k === "reg" && port.reg.name === "DX") return [(m === "IN" ? 0xec : 0xee) + w];
  if (port.k === "imm") {
    if (!port.unresolved && (port.value < 0n || port.value > 255n))
      fail(`port ${port.value} out of range (0..255); use DX for ports above 255`, port);
    return [(m === "IN" ? 0xe4 : 0xe6) + w, Number(port.value & 0xffn)];
  }
  return fail("port must be an immediate 0..255 or DX", port);
}

// ───────────────────────────── control flow ─────────────────────────────

function rel(target: bigint, end: number): number {
  return s16(target - BigInt(end));
}

function nearTarget(env: EncodeEnv, o: ImmOp): void {
  const seg = o.sym?.extra?.seg;
  if (typeof seg === "number" && seg !== env.curSeg && !o.unresolved)
    fail(
      `target "${o.sym?.name}" is in a different segment; use a FAR jump/call (JMP FAR PTR ${o.sym?.name})`,
      o,
    );
}

function isFarSym(s: SymDef | undefined): boolean {
  return !!s?.extra?.far;
}

function farTarget(o: ImmOp): { seg: number; off: number } {
  if (o.unresolved) return { seg: 0, off: 0 };
  const s = o.sym;
  if (!s || (s.kind !== "label" && s.kind !== "proc"))
    return fail('FAR PTR needs a label (or use the "segment:offset" form)', o);
  return { seg: Number(s.extra?.seg ?? 0), off: Number(BigInt.asUintN(16, s.value)) };
}

function jmpCall(env: EncodeEnv, m: "JMP" | "CALL", ops: Operand[], at: Span): number[] {
  needCount(m, ops, 1, at);
  const o = ops[0] as Operand;
  const jmp = m === "JMP";
  const startAfterPrefix = env.statementOffset + env.prefixLen;
  if (o.k === "far") {
    const seg = Number(BigInt.asUintN(16, o.seg));
    const off = Number(BigInt.asUintN(16, o.off));
    return [jmp ? 0xea : 0x9a, ...w16(off), ...w16(seg)];
  }
  if (o.k === "reg") {
    if (o.reg.seg || o.reg.size !== 16)
      return fail(`${m} register operand must be a 16-bit general register`, o);
    return [0xff, 0xc0 | ((jmp ? 4 : 2) << 3) | o.reg.num];
  }
  if (o.k === "mem") {
    const far = o.modifier === "far" || o.size === 4;
    if (o.modifier === "near" && o.size === 4)
      fail("NEAR with a DWORD operand is contradictory", o);
    if (!far && o.size !== 0 && o.size !== 2)
      fail(`${m} through memory needs a WORD (near) or DWORD (far) operand`, o);
    return withRm(env, [0xff], jmp ? (far ? 5 : 4) : far ? 3 : 2, o);
  }
  // immediate target
  if (o.modifier === "far" || (o.modifier === undefined && isFarSym(o.sym))) {
    const t = farTarget(o);
    return [jmp ? 0xea : 0x9a, ...w16(t.off), ...w16(t.seg)];
  }
  nearTarget(env, o);
  const target = o.unresolved ? BigInt(startAfterPrefix) : o.value;
  if (!jmp) {
    if (o.modifier === "short") fail("CALL cannot be SHORT", o);
    return [0xe8, ...w16(rel(target, startAfterPrefix + 3))];
  }
  if (o.modifier === "near") return [0xe9, ...w16(rel(target, startAfterPrefix + 3))];
  const d8 = rel(target, startAfterPrefix + 2);
  const fits = o.unresolved || (d8 >= -128 && d8 <= 127);
  if (o.modifier === "short") {
    if (!fits)
      fail(`target out of range for SHORT jump (distance ${d8}, short jumps reach -128..127)`, o);
    return [0xeb, lo(d8)];
  }
  const size = env.floor(`${env.site}:j`, fits ? 2 : 3);
  if (size === 2) return [0xeb, lo(d8)];
  return [0xe9, ...w16(rel(target, startAfterPrefix + 3))];
}

function relShort(
  env: EncodeEnv,
  m: string,
  opcode: number,
  ops: Operand[],
  at: Span,
  invert?: number,
): number[] {
  needCount(m, ops, 1, at);
  const o = ops[0] as Operand;
  if (o.k !== "imm") return fail(`${m} needs a label or address as target`, o);
  nearTarget(env, o);
  const afterPrefix = env.statementOffset + env.prefixLen;
  const target = o.unresolved ? BigInt(afterPrefix + 2) : o.value;
  const d = rel(target, afterPrefix + 2);
  const fits = o.unresolved || (d >= -128 && d <= 127);
  const need = fits ? 2 : invert !== undefined && env.expandJcc ? 5 : 2;
  const size = env.floor(`${env.site}:j`, need);
  if (size === 2) {
    if (!fits)
      fail(
        invert !== undefined
          ? `conditional jump out of range (distance ${d}; ${m} reaches -128..127 on the 8086). Invert the condition and use JMP, e.g. "J<not cc> skip / JMP target / skip:", or enable the expandJcc option`
          : `${m} target out of range (distance ${d}; ${m} reaches -128..127)`,
        o,
      );
    return [opcode, lo(d)];
  }
  // expanded: inverted short jump over a near JMP
  return [invert as number, 0x03, 0xe9, ...w16(rel(target, afterPrefix + 5))];
}

function retOp(env: EncodeEnv, m: string, ops: Operand[], at: Span): number[] {
  const far = m === "RETF" || (m === "RET" && env.inFarProc);
  if (ops.length === 0) return [far ? 0xcb : 0xc3];
  needCount(m, ops, 1, at);
  const o = ops[0] as Operand;
  if (o.k !== "imm") return fail(`${m} operand must be an immediate byte count`, o);
  const v = immRange(o, 16);
  if (!o.unresolved && o.value < 0n) fail("RET byte count cannot be negative", o);
  return [far ? 0xca : 0xc2, ...w16(v)];
}

// ───────────────────────────── string / misc ─────────────────────────────

function strOp(env: EncodeEnv, m: string, ops: Operand[], at: Span): number[] {
  const base = { MOVS: 0xa4, CMPS: 0xa6, STOS: 0xaa, LODS: 0xac, SCAS: 0xae }[m] as number;
  const want = m === "MOVS" || m === "CMPS" ? 2 : 1;
  needCount(m, ops, want, at);
  const mems = ops.map((o) => {
    if (o.k !== "mem") return fail(`${m} operands must be memory operands`, o);
    return o;
  });
  let size = 0;
  for (const mo of mems) {
    if (mo.size === 0) continue;
    if (size !== 0 && mo.size !== size) fail(`${m} operand sizes differ`, mo);
    size = mo.size;
  }
  if (size === 0) fail(NO_SIZE, mems[0] as MemOp);
  if (size !== 1 && size !== 2) fail(`${m} works on bytes or words`, mems[0] as MemOp);
  const usesRegs = (mo: MemOp) => !!mo.base || !!mo.index;
  for (const mo of mems) {
    if (
      usesRegs(mo) &&
      (mo.base || mo.hasDisp || !(mo.index?.name === "SI" || mo.index?.name === "DI"))
    )
      fail(`${m} uses implicit DS:SI / ES:DI; the operand must be plain [SI] or [DI]`, mo);
  }
  // identify destination (ES:DI) and source (DS:SI)
  let dst: MemOp | undefined;
  let src: MemOp | undefined;
  if (m === "STOS" || m === "SCAS") dst = mems[0];
  else if (m === "LODS") src = mems[0];
  else {
    const [a, b] = mems as [MemOp, MemOp];
    const aDi = a.index?.name === "DI";
    const bDi = b.index?.name === "DI";
    if (aDi && bDi) fail(`${m} needs one [SI] and one [DI] operand`, b);
    if (m === "MOVS") {
      [dst, src] = bDi && !aDi ? [b, a] : [a, b];
    } else {
      // CMPS: first operand is DS:SI, second ES:DI
      [src, dst] = aDi && !bDi ? [b, a] : [a, b];
    }
  }
  if (dst?.index?.name === "SI") fail(`${m} destination must use [DI] (ES:DI)`, dst);
  if (src?.index?.name === "DI") fail(`${m} source must use [SI] (DS:SI)`, src);
  if (dst?.seg && dst.seg.name !== "ES")
    fail(`${m} destination is always ES:DI; the segment cannot be overridden`, dst);
  void env;
  // DS is the default source segment, so an explicit `DS:` needs no prefix byte
  return [...(src && src.seg?.name !== "DS" ? segPrefix(src) : []), base + (size === 2 ? 1 : 0)];
}

function escOp(env: EncodeEnv, ops: Operand[], at: Span): number[] {
  needCount("ESC", ops, 2, at);
  const [n, o] = ops as [Operand, Operand];
  if (n.k !== "imm") return fail("ESC needs an immediate opcode 0..63 as first operand", n);
  if (!n.unresolved && (n.value < 0n || n.value > 63n)) fail("ESC opcode must be 0..63", n);
  const v = Number(n.value & 63n);
  if (!isRm(o)) return fail("ESC needs a register or memory operand", o);
  return withRm(env, [0xd8 + (v >> 3)], v & 7, o);
}

export interface EncodeSpan {
  col: number;
  endCol: number;
}

/** Encode one instruction (without REP/LOCK prefixes). Throws `AsmError` on invalid forms. */
export function encodeInstruction(
  env: EncodeEnv,
  mn: string,
  ops: Operand[],
  at: EncodeSpan,
): number[] {
  const alu = ALU_OPS.indexOf(mn);
  if (alu >= 0) return aluOp(env, mn, alu, ops, at);
  if (mn in SHIFT_OPS) return shiftOp(env, mn, ops, at);
  if (mn in GROUP3_OPS) return group3(env, mn, ops, at);
  if (mn in LOOPS) return relShort(env, mn, LOOPS[mn] as number, ops, at);
  if (mn.startsWith("J") && mn !== "JMP" && mn in CCJ) {
    const cc = CC[mn.slice(1)] as number;
    return relShort(env, mn, 0x70 + cc, ops, at, 0x70 + (cc ^ 1));
  }
  switch (mn) {
    case "MOV":
      return movOp(env, ops, at);
    case "TEST":
      return testOp(env, ops, at);
    case "PUSH":
    case "POP":
      return pushPop(env, mn, ops, at);
    case "INC":
    case "DEC":
      return incDec(env, mn, ops, at);
    case "XCHG":
      return xchgOp(env, ops, at);
    case "LEA":
    case "LDS":
    case "LES":
      return leaLdsLes(env, mn, ops, at);
    case "IN":
    case "OUT":
      return inOut(mn, ops, at);
    case "JMP":
    case "CALL":
      return jmpCall(env, mn, ops, at);
    case "RET":
    case "RETF":
    case "RETN":
      return retOp(env, mn, ops, at);
    case "INT": {
      needCount("INT", ops, 1, at);
      const o = ops[0] as Operand;
      if (o.k !== "imm") return fail("INT needs an immediate interrupt number", o);
      const v = immRange(o, 8);
      if (!o.unresolved && o.value < 0n) fail("interrupt number cannot be negative", o);
      return v === 3 ? [0xcc] : [0xcd, v];
    }
    case "AAM":
    case "AAD": {
      const op = mn === "AAM" ? 0xd4 : 0xd5;
      if (ops.length === 0) return [op, 0x0a];
      needCount(mn, ops, 1, at);
      const o = ops[0] as Operand;
      if (o.k !== "imm") return fail(`${mn} operand must be an immediate base`, o);
      return [op, immRange(o, 8)];
    }
    case "ESC":
      return escOp(env, ops, at);
    case "XLAT": {
      if (ops.length > 1) needCount("XLAT", ops, 1, at);
      const o = ops[0];
      if (o && o.k !== "mem") return fail("XLAT operand must be a table in memory", o);
      return [...(o ? segPrefix(o) : []), 0xd7];
    }
    case "MOVS":
    case "CMPS":
    case "STOS":
    case "LODS":
    case "SCAS":
      return strOp(env, mn, ops, at);
    default:
  }
  const simple = SIMPLE[mn];
  if (simple) {
    if (ops.length > 0)
      fail(`${mn} takes no operands`, {
        col: (ops[0] as Operand).col,
        endCol: (ops[ops.length - 1] as Operand).endCol,
      });
    return simple;
  }
  if (LATER_CPU.has(mn))
    return fail(`"${mn}" is not an 8086 instruction (needs an 80186/80386 or later)`, at);
  return fail(`unknown instruction "${mn}"`, at);
}

const CCJ: Record<string, true> = Object.fromEntries(JCC_NAMES.map((n) => [n, true]));
