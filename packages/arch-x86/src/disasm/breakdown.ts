import type {
  BreakdownCtx,
  DecodeCtx,
  DecodedInstr,
  InstrAddress,
  InstrBreakdown,
  InstrPart,
  ReadOnlyBus,
} from "@webemu/emu-core";
import { Decoded, decodeInto, SEG_NONE } from "../decode/decoder";
import { IMM, INFO, K } from "../decode/tables";
import { EA, hexNum, R8, R16, SEGS, splitAddress } from "./common";
import { DESCRIPTIONS, jumpCondition } from "./descriptions";

type Bits = NonNullable<InstrPart["bits"]>;
type DecodeFn = (bus: ReadOnlyBus, addr: number, ctx?: DecodeCtx) => DecodedInstr;

const scratch = new Decoded();
const MAX_PREFIX_RUN = 14;

/** Opcodes whose reg field selects the operation (group opcodes). */
const GROUP_OPS = new Set([
  0x80, 0x81, 0x82, 0x83, 0x8f, 0xc6, 0xc7, 0xd0, 0xd1, 0xd2, 0xd3, 0xf6, 0xf7, 0xfe, 0xff,
]);

const signed = (n: number): string => `${n < 0 ? "-" : "+"}${Math.abs(n)}`;
const s16 = (v: number): number => (v >= 0x8000 ? v - 0x10000 : v);

/** Read-only bus over the instruction bytes. Byte i sits at offset `ip + i` of the segment. */
function bytesBus(bytes: Uint8Array, cs: number, ip: number): ReadOnlyBus {
  const base = cs * 16;
  const read8 = (a: number): number => bytes[(((a - base) & 0xfffff) - ip) & 0xffff] ?? 0;
  return {
    read8,
    read16: (a) => read8(a) | (read8(a + 1) << 8),
    read32: (a) => read8(a) | (read8(a + 1) << 8) | (read8(a + 2) << 16) | (read8(a + 3) * 2 ** 24),
    readBytes: (a, len) => Uint8Array.from({ length: len }, (_, i) => read8(a + i)),
  };
}

/** True when bit 0 of this opcode is the w (8-bit or 16-bit) bit. */
function hasW(op: number, reg: number): boolean {
  if (op < 0x40) return (op & 7) <= 5;
  if (op >= 0x80 && op <= 0x83) return true;
  if (op >= 0x84 && op <= 0x8b) return true;
  if (op >= 0xa0 && op <= 0xa9) return true;
  if (op >= 0xaa && op <= 0xaf) return true;
  if (op === 0xc6 || op === 0xc7) return true;
  if (op >= 0xd0 && op <= 0xd3) return true;
  if (op >= 0xe4 && op <= 0xe7) return true;
  if (op >= 0xec && op <= 0xef) return true;
  if (op === 0xf6 || op === 0xf7) return true;
  if (op === 0xfe || op === 0xff) return reg < 2;
  return false;
}

/** True when bit 1 is the d (direction) bit. */
function hasD(op: number): boolean {
  if (op < 0x3c) return (op & 7) < 4;
  return op >= 0x88 && op <= 0x8b;
}

function opcodeBits(op: number, reg: number): Bits {
  const bits: Bits = [];
  if (op >= 0xb0 && op <= 0xbf) {
    const word = (op & 8) !== 0;
    bits.push({
      hi: 3,
      lo: 3,
      name: "w",
      meaning: word ? "16-bit register and value" : "8-bit register and value",
    });
    bits.push({
      hi: 2,
      lo: 0,
      name: "reg",
      meaning: `register ${(word ? R16 : R8)[op & 7]}`,
    });
    return bits;
  }
  if (op >= 0x60 && op <= 0x7f) {
    const cond = jumpCondition(INFO[(0x70 | (op & 15)) << 3]?.mnemonic ?? "");
    bits.push({ hi: 3, lo: 0, name: "cond", meaning: cond ?? "" });
    return bits;
  }
  const segPushPop = (op & 0xe7) === 0x06 || (op & 0xe7) === 0x07;
  if (segPushPop && op < 0x20) {
    bits.push({ hi: 4, lo: 3, name: "sr", meaning: `segment register ${SEGS[(op >> 3) & 3]}` });
    return bits;
  }
  if ((op >= 0x40 && op <= 0x5f) || (op >= 0x91 && op <= 0x97)) {
    bits.push({ hi: 2, lo: 0, name: "reg", meaning: `register ${R16[op & 7]}` });
    return bits;
  }
  const word = (op & 1) !== 0;
  if (op >= 0x80 && op <= 0x83) {
    bits.push({
      hi: 1,
      lo: 1,
      name: "s",
      meaning:
        op === 0x80 || op === 0x82
          ? "not used in the 8-bit form"
          : (op & 2) !== 0
            ? "8-bit immediate, extended to 16 bits with its sign"
            : "full 16-bit immediate",
    });
  }
  if (hasD(op)) {
    bits.push({
      hi: 1,
      lo: 1,
      name: "d",
      meaning: (op & 2) !== 0 ? "destination is the reg register" : "destination is r/m",
    });
  }
  if (op >= 0xd0 && op <= 0xd3) {
    bits.push({
      hi: 1,
      lo: 1,
      name: "v",
      meaning: (op & 2) !== 0 ? "shift by the count in CL" : "shift by 1",
    });
  }
  if (hasW(op, reg)) {
    bits.push({
      hi: 0,
      lo: 0,
      name: "w",
      meaning: word ? "16-bit operation" : "8-bit operation",
    });
  }
  return bits.sort((a, b) => b.hi - a.hi);
}

function prefixPart(
  byte: number,
  index: number,
  lastSeg: number,
  d: Decoded,
  strInstr: boolean,
): InstrPart {
  let meaning: string;
  switch (byte) {
    case 0x26:
    case 0x2e:
    case 0x36:
    case 0x3e: {
      const name = SEGS[(byte >> 3) & 3];
      meaning =
        index === lastSeg
          ? `Use ${name} in place of the default segment for memory access.`
          : `Segment override ${name}. A later segment prefix replaces it.`;
      break;
    }
    case 0xf0:
    case 0xf1:
      meaning = "LOCK: keep the bus for the next instruction.";
      break;
    default: {
      const ne = byte === 0xf2;
      if (d.info.cmp)
        meaning = ne
          ? "REPNE: repeat while CX is not 0 and ZF = 0."
          : "REPE: repeat while CX is not 0 and ZF = 1.";
      else meaning = `${ne ? "REPNE" : "REP"}: repeat while CX is not 0.`;
      if (!strInstr) meaning += " It has no effect on this instruction.";
    }
  }
  return { kind: "prefix", start: index, len: 1, title: "Prefix", meaning };
}

function modrmPart(d: Decoded, start: number): InstrPart {
  const { info, op, mod, reg, rm } = d;
  const ops = info.ops;
  const direct = mod === 0 && rm === 6;
  const modMeaning =
    mod === 3
      ? "register"
      : mod === 1
        ? "memory + 8-bit displacement"
        : mod === 2
          ? "memory + 16-bit displacement"
          : direct
            ? "memory, direct address (16-bit offset follows)"
            : "memory, no displacement";
  let regMeaning = "not used";
  if (ops.includes(K.Gb)) regMeaning = `register ${R8[reg]}`;
  else if (ops.includes(K.Gv)) regMeaning = `register ${R16[reg]}`;
  else if (ops.includes(K.Sw)) regMeaning = `segment register ${SEGS[reg & 3]}`;
  else if (GROUP_OPS.has(op)) regMeaning = `selects ${info.mnemonic}`;
  else if (ops.includes(K.Esc)) regMeaning = "part of the coprocessor opcode";
  let rmMeaning: string;
  if (mod === 3) {
    const byteReg = ops.includes(K.Eb);
    rmMeaning = `register ${(byteReg ? R8 : R16)[rm]}`;
  } else if (direct) rmMeaning = "direct address";
  else {
    const extra = mod === 1 || mod === 2 ? " + displacement" : "";
    rmMeaning = `memory [${(EA[rm] as string).replace("+", " + ")}${extra}]`;
  }
  return {
    kind: "modrm",
    start,
    len: 1,
    title: "ModRM",
    meaning: "Says which registers or memory the instruction uses.",
    bits: [
      { hi: 7, lo: 6, name: "mod", meaning: modMeaning },
      { hi: 5, lo: 3, name: "reg", meaning: regMeaning },
      { hi: 2, lo: 0, name: "r/m", meaning: rmMeaning },
    ],
  };
}

function immediatePart(d: Decoded, start: number): InstrPart | undefined {
  const mn = d.info.mnemonic;
  const imm = d.imm;
  switch (d.info.imm) {
    case IMM.B: {
      const meaning =
        mn === "INT"
          ? `Interrupt number: ${hexNum(imm, 2)}.`
          : mn === "IN" || mn === "OUT"
            ? `Port number: ${hexNum(imm, 2)}.`
            : mn === "AAM" || mn === "AAD"
              ? `Number base: ${imm}.`
              : `8-bit value: ${hexNum(imm, 2)}.`;
      return { kind: "immediate", start, len: 1, title: "Immediate", meaning };
    }
    case IMM.BS: {
      const sv = imm >= 0x8000 ? imm - 0x10000 : imm;
      return {
        kind: "immediate",
        start,
        len: 1,
        title: "Immediate",
        meaning: `8-bit signed value: ${sv}. The CPU extends it to 16 bits: ${hexNum(imm, 4)}.`,
      };
    }
    case IMM.W: {
      const meaning =
        mn === "RET" || mn === "RETF"
          ? `Number of bytes to remove from the stack: ${imm}. The low byte is first in memory.`
          : `16-bit value: ${hexNum(imm, 4)}. The low byte is first in memory.`;
      return { kind: "immediate", start, len: 2, title: "Immediate", meaning };
    }
    case IMM.RelB:
      return {
        kind: "distance",
        start,
        len: 1,
        title: "Distance",
        meaning: `8-bit signed distance from the next instruction: ${signed(imm)} byte${Math.abs(imm) === 1 ? "" : "s"}.`,
      };
    case IMM.RelW:
      return {
        kind: "distance",
        start,
        len: 2,
        title: "Distance",
        meaning: `16-bit signed distance from the next instruction: ${signed(imm)} byte${Math.abs(imm) === 1 ? "" : "s"}. The low byte is first in memory.`,
      };
    case IMM.Moffs:
      return {
        kind: "address",
        start,
        len: 2,
        title: "Address",
        meaning: `Offset of the memory operand: ${hexNum(imm, 4)}. The low byte is first in memory.`,
      };
    case IMM.Far:
      return {
        kind: "address",
        start,
        len: 4,
        title: "Far address",
        meaning: `Offset ${hexNum(imm, 4)} and segment ${hexNum(d.imm2, 4)}. The low byte of each is first in memory.`,
      };
    default:
      return undefined;
  }
}

function sum(terms: { value: number }[]): number {
  return terms.reduce((n, t) => n + t.value, 0);
}

function addresses(
  d: Decoded,
  cs: number,
  ip: number,
  regs: Record<string, bigint> | undefined,
): InstrAddress[] {
  const { info } = d;
  const out: InstrAddress[] = [];
  const mn = info.mnemonic;
  const regVal = (name: string): number | undefined => {
    const v = regs?.[name];
    return v === undefined ? undefined : Number(v & 0xffffn);
  };

  // Branch target (short, near, far).
  if (info.ops.includes(K.Jb) || info.ops.includes(K.Jw)) {
    const next = (ip + d.len) & 0xffff;
    const terms = [
      { label: "Next IP", value: next },
      { label: "Distance", value: d.imm },
    ];
    const offset = sum(terms) & 0xffff;
    out.push({
      role: "target",
      terms,
      offset,
      segment: cs,
      segmentName: "CS",
      linear: (cs * 16 + offset) & 0xfffff,
      size: 1,
      usesRegisters: false,
    });
    return out;
  }
  if (info.ops.includes(K.Ap)) {
    out.push({
      role: "target",
      terms: [{ label: "Offset in the instruction", value: d.imm }],
      offset: d.imm,
      segment: d.imm2,
      linear: (d.imm2 * 16 + d.imm) & 0xfffff,
      size: 1,
      usesRegisters: false,
    });
    return out;
  }

  // Interrupt vectors.
  if (mn === "INT" || mn === "INT3" || mn === "INTO") {
    const n = mn === "INT" ? d.imm : mn === "INT3" ? 3 : 4;
    out.push({
      role: "vector",
      terms: [{ label: `Interrupt number ${hexNum(n, 2)} × 4`, value: n * 4 }],
      offset: n * 4,
      segment: 0,
      linear: n * 4,
      size: 4,
      usesRegisters: false,
    });
    return out;
  }

  // Memory operands.
  const memKind = info.ops.find(
    (k) => k === K.Eb || k === K.Ev || k === K.Ed || k === K.M || k === K.Esc,
  );
  const moffs = info.ops.find((k) => k === K.Ob || k === K.Ov);
  let size: number;
  let baseTerms: { label: string; value: number }[] = [];
  let regNames: string[] = [];
  let bpBased = false;
  if (moffs !== undefined) {
    size = moffs === K.Ob ? 1 : 2;
    baseTerms = [{ label: "Address in the instruction", value: d.imm }];
  } else if (memKind !== undefined && d.mod !== 3) {
    if (memKind === K.M) {
      if (mn === "LEA") return out;
      size = 4;
    } else size = memKind === K.Eb ? 1 : memKind === K.Ed ? 4 : 2;
    if (d.mod === 0 && d.rm === 6) {
      baseTerms = [{ label: "Address in the instruction", value: d.disp }];
    } else {
      regNames = (EA[d.rm] as string).split("+");
      bpBased = regNames[0] === "BP";
      if (d.mod === 1) baseTerms = [{ label: "Displacement", value: d.disp }];
      else if (d.mod === 2) baseTerms = [{ label: "Displacement", value: s16(d.disp) }];
    }
  } else return out;

  const known: { label: string; value: number }[] = [];
  let allKnown = true;
  for (const r of regNames) {
    const v = regVal(r);
    if (v === undefined) allKnown = false;
    else known.push({ label: r, value: v });
  }
  const terms = [...known, ...baseTerms];
  const offset = sum(terms) & 0xffff;
  const segIdx = d.seg !== SEG_NONE ? d.seg : bpBased ? 2 : 3;
  const segmentName = SEGS[segIdx] as string;
  // When the instruction runs, CS is its own segment, which can differ from the current CS.
  const segVal = segIdx === 1 ? cs : regVal(segmentName);
  const pointer = (info.flow === "jump" || info.flow === "call") && memKind !== undefined;
  const addr: InstrAddress = {
    role: pointer ? "pointer" : "operand",
    terms,
    offset,
    segmentName,
    size,
    usesRegisters: true,
  };
  if (segVal !== undefined) addr.segment = segVal;
  if (segVal !== undefined && allKnown) addr.linear = (segVal * 16 + offset) & 0xfffff;
  out.push(addr);
  return out;
}

/**
 * Explain one x86 instruction. Uses the table-driven decoder (`decodeInto`) and builds the
 * result from its fields, so the explanation always matches what the CPU executes.
 */
export function breakdownInstr(
  decode: DecodeFn,
  bytes: Uint8Array,
  addr: number,
  ctx?: BreakdownCtx,
): InstrBreakdown {
  const { cs, ip } = splitAddress(addr, ctx?.segment);
  const bus = bytesBus(bytes, cs, ip);
  const instr = decode(bus, addr, ctx);
  const d = decodeInto(scratch, bus, cs * 16, ip, MAX_PREFIX_RUN);

  if (d.overflow) {
    return {
      instr,
      summary: "Too many prefix bytes in a row",
      parts: [
        {
          kind: "prefix",
          start: 0,
          len: instr.len,
          title: "Not an instruction",
          meaning:
            "Too many prefix bytes in a row. The CPU does not treat this as one instruction.",
        },
      ],
      addresses: [],
    };
  }

  const info = d.info;
  const parts: InstrPart[] = [];
  let lastSeg = -1;
  for (let i = 0; i < d.prefixLen; i++) {
    const b = bytes[i] ?? 0;
    if (b === 0x26 || b === 0x2e || b === 0x36 || b === 0x3e) lastSeg = i;
  }
  for (let i = 0; i < d.prefixLen; i++)
    parts.push(prefixPart(bytes[i] ?? 0, i, lastSeg, d, info.str));

  let pos = d.prefixLen;
  const desc = DESCRIPTIONS[info.mnemonic] ?? info.mnemonic;
  const opPart: InstrPart = {
    kind: "opcode",
    start: pos,
    len: 1,
    title: "Opcode",
    meaning: `${info.mnemonic}: ${desc}.`,
  };
  const bits = opcodeBits(d.op, d.reg);
  if (bits.length > 0) opPart.bits = bits;
  parts.push(opPart);
  pos++;

  if (d.hasModrm) {
    parts.push(modrmPart(d, pos));
    pos++;
    if (d.mod === 1) {
      parts.push({
        kind: "displacement",
        start: pos,
        len: 1,
        title: "Displacement",
        meaning: `8-bit signed number added to the address: ${signed(d.disp)}.`,
      });
      pos += 1;
    } else if (d.mod === 2) {
      parts.push({
        kind: "displacement",
        start: pos,
        len: 2,
        title: "Displacement",
        meaning: `16-bit signed number added to the address: ${signed(s16(d.disp))}. The low byte is first in memory.`,
      });
      pos += 2;
    } else if (d.mod === 0 && d.rm === 6) {
      parts.push({
        kind: "address",
        start: pos,
        len: 2,
        title: "Address",
        meaning: `Offset of the memory operand: ${hexNum(d.disp, 4)}. The low byte is first in memory.`,
      });
      pos += 2;
    }
  }
  const imm = immediatePart(d, pos);
  if (imm) parts.push(imm);

  let summary = desc;
  if (d.rep !== 0 && info.str) {
    summary +=
      d.rep === 0xf2
        ? info.cmp
          ? ", repeated while CX is not 0 and ZF = 0"
          : ", repeated while CX is not 0"
        : info.cmp
          ? ", repeated while CX is not 0 and ZF = 1"
          : ", repeated while CX is not 0";
  }

  return { instr, summary, parts, addresses: addresses(d, cs, ip, ctx?.regs) };
}
