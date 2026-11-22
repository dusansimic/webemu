import type { Bus, CpuCore, InstrFlow, StepResult } from "@webemu/emu-core";
import { maskBits } from "@webemu/emu-core";
import { MN, MODE_INDEX, OP_LEN, OP_MNEMONIC, OP_MODE } from "./opcodes";

export const FLAG_C = 0x01;
export const FLAG_Z = 0x02;
export const FLAG_I = 0x04;
export const FLAG_D = 0x08;
export const FLAG_B = 0x10;
export const FLAG_U = 0x20;
export const FLAG_V = 0x40;
export const FLAG_N = 0x80;

export const VECTOR_NMI = 0xfffa;
export const VECTOR_RESET = 0xfffc;
export const VECTOR_IRQ = 0xfffe;

/** Register blob layout of `saveRegs()`: A X Y SP PCl PCh P pending(bit0 IRQ line, bit1 NMI). */
export const REG_BLOB_BYTES = 8;

export interface Cpu6502Options {
  /**
   * What to do with undocumented opcodes: `"fault"` (default) stops with a fault,
   * `"nop"` runs them as one-byte two-cycle NOPs.
   */
  illegal?: "fault" | "nop";
}

const OK: StepResult = Object.freeze({ kind: "ok" }) as StepResult;

const IMP = MODE_INDEX.imp;
const ACC = MODE_INDEX.acc;
const IMM = MODE_INDEX.imm;
const ZP = MODE_INDEX.zp;
const ZPX = MODE_INDEX.zpx;
const ZPY = MODE_INDEX.zpy;
const ABS = MODE_INDEX.abs;
const ABX = MODE_INDEX.abx;
const ABY = MODE_INDEX.aby;
const IND = MODE_INDEX.ind;
const IZX = MODE_INDEX.izx;
const IZY = MODE_INDEX.izy;
const REL = MODE_INDEX.rel;

// ───────────────────────────── static per-opcode tables ─────────────────────────────

const READS = ["ADC", "AND", "CMP", "EOR", "LDA", "LDX", "LDY", "ORA", "SBC"];
const WRITES = ["STA", "STX", "STY"];
const RMWS = ["ASL", "DEC", "INC", "LSR", "ROL", "ROR"];

/** Base cycle count per opcode (page-crossing and branch extras are added at run time). */
const CYCLES = new Uint8Array(256);
/** 1 when a page crossing costs an extra cycle (read instructions with indexed addressing). */
const PAGE_PENALTY = new Uint8Array(256);
/** Control-flow class per opcode, identical to the disassembler's `flow`. */
const FLOW: InstrFlow[] = new Array<InstrFlow>(256).fill("next");

const MN_NAMES = Object.keys(MN);
for (let op = 0; op < 256; op++) {
  const mi = OP_MNEMONIC[op] as number;
  if (mi < 0) continue;
  const name = MN_NAMES[mi] as string;
  const mode = OP_MODE[op];
  let cyc = 2;
  if (READS.includes(name)) {
    cyc = [0, 0, 2, 3, 4, 4, 4, 4, 4, 0, 6, 5, 0][mode as number] as number;
    if (mode === ABX || mode === ABY || mode === IZY) PAGE_PENALTY[op] = 1;
  } else if (WRITES.includes(name)) {
    cyc = [0, 0, 0, 3, 4, 4, 4, 5, 5, 0, 6, 6, 0][mode as number] as number;
  } else if (RMWS.includes(name)) {
    cyc = mode === ACC ? 2 : ([0, 0, 0, 5, 6, 0, 6, 7, 0, 0, 0, 0, 0][mode as number] as number);
  } else if (name === "BIT" || name === "CPX" || name === "CPY") {
    cyc = [0, 0, 2, 3, 0, 0, 4, 0, 0, 0, 0, 0, 0][mode as number] as number;
  }
  CYCLES[op] = cyc;
  if (name === "BRK") FLOW[op] = "int";
  else if (name === "RTI") FLOW[op] = "iret";
  else if (name === "RTS") FLOW[op] = "ret";
  else if (name === "JSR") FLOW[op] = "call";
  else if (name === "JMP") FLOW[op] = "jump";
  else if (mode === REL) FLOW[op] = "cjump";
}
for (const [name, c] of [
  ["BRK", 7],
  ["JSR", 6],
  ["RTS", 6],
  ["RTI", 6],
  ["PHA", 3],
  ["PHP", 3],
  ["PLA", 4],
  ["PLP", 4],
] as const) {
  for (let op = 0; op < 256; op++) if (OP_MNEMONIC[op] === MN[name]) CYCLES[op] = c;
}
CYCLES[0x4c] = 3; // JMP abs
CYCLES[0x6c] = 5; // JMP (ind)

// ───────────────────────────────────── core ─────────────────────────────────────

type Handler = (c: Cpu6502, ea: number) => void;

/** NMOS 6502 core (documented opcodes, NMOS decimal mode, JMP ($xxFF) page-wrap bug). */
export class Cpu6502 implements CpuCore {
  a = 0;
  x = 0;
  y = 0;
  sp = 0xfd;
  pcv = 0;
  /** Status byte; bit 5 is always set, bit 4 (B) is never stored (it only exists on the stack). */
  p = FLAG_U | FLAG_I;
  irqLine = false;
  nmiPending = false;
  cycles = 0;
  private flowOp = -1;
  private flowLen = 0;
  private readonly illegalNop: boolean;

  constructor(
    readonly bus: Bus,
    opts: Cpu6502Options = {},
  ) {
    this.illegalNop = opts.illegal === "nop";
    this.reset();
  }

  reset(): void {
    this.a = 0;
    this.x = 0;
    this.y = 0;
    this.sp = 0xfd;
    this.p = FLAG_U | FLAG_I;
    this.irqLine = false;
    this.nmiPending = false;
    this.cycles = 0;
    this.flowOp = -1;
    this.pcv = this.bus.read16(VECTOR_RESET);
  }

  /** Assert (`true`) or release the level-triggered IRQ line. */
  setIrq(level: boolean): void {
    this.irqLine = level;
  }

  /** Request a non-maskable interrupt (taken before the next instruction). */
  nmi(): void {
    this.nmiPending = true;
  }

  pc(): number {
    return this.pcv;
  }

  // CpuCore -----------------------------------------------------------------

  getReg(id: string): bigint {
    switch (id) {
      case "A":
        return BigInt(this.a);
      case "X":
        return BigInt(this.x);
      case "Y":
        return BigInt(this.y);
      case "SP":
        return BigInt(this.sp);
      case "PC":
        return BigInt(this.pcv);
      case "P":
        return BigInt(this.p);
      default:
        throw new Error(`unknown register ${id}`);
    }
  }

  setReg(id: string, v: bigint): void {
    switch (id) {
      case "A":
        this.a = Number(maskBits(v, 8));
        break;
      case "X":
        this.x = Number(maskBits(v, 8));
        break;
      case "Y":
        this.y = Number(maskBits(v, 8));
        break;
      case "SP":
        this.sp = Number(maskBits(v, 8));
        break;
      case "PC":
        this.pcv = Number(maskBits(v, 16));
        break;
      case "P":
        this.p = (Number(maskBits(v, 8)) & ~FLAG_B) | FLAG_U;
        break;
      default:
        throw new Error(`unknown register ${id}`);
    }
  }

  saveRegs(): Uint8Array {
    const b = new Uint8Array(REG_BLOB_BYTES);
    this.saveRegsInto(b, 0);
    return b;
  }

  saveRegsInto(dst: Uint8Array, o: number): void {
    dst[o] = this.a;
    dst[o + 1] = this.x;
    dst[o + 2] = this.y;
    dst[o + 3] = this.sp;
    dst[o + 4] = this.pcv & 0xff;
    dst[o + 5] = this.pcv >>> 8;
    dst[o + 6] = this.p;
    dst[o + 7] = (this.irqLine ? 1 : 0) | (this.nmiPending ? 2 : 0);
  }

  loadRegs(b: Uint8Array): void {
    this.a = b[0] as number;
    this.x = b[1] as number;
    this.y = b[2] as number;
    this.sp = b[3] as number;
    this.pcv = (b[4] as number) | ((b[5] as number) << 8);
    this.p = ((b[6] as number) & ~FLAG_B) | FLAG_U;
    const pend = b[7] as number;
    this.irqLine = (pend & 1) !== 0;
    this.nmiPending = (pend & 2) !== 0;
  }

  lastFlow(): InstrFlow {
    const op = this.flowOp;
    this.flowOp = -1; // consume-once
    if (op === -1) return "next";
    if (op === -2) {
      this.flowLen = 0;
      return "int"; // hardware interrupt: returns to the interrupted instruction itself
    }
    const f = FLOW[op] as InstrFlow;
    this.flowLen = OP_LEN[op] as number;
    return f;
  }

  lastLen(): number {
    return this.flowLen;
  }

  // helpers -----------------------------------------------------------------

  push(v: number): void {
    this.bus.write8(0x100 + this.sp, v);
    this.sp = (this.sp - 1) & 0xff;
  }

  pull(): number {
    this.sp = (this.sp + 1) & 0xff;
    return this.bus.read8(0x100 + this.sp);
  }

  setNZ(v: number): void {
    this.p = (this.p & ~(FLAG_N | FLAG_Z)) | (v & 0x80) | (v === 0 ? FLAG_Z : 0);
  }

  private interrupt(vector: number, brk: boolean): void {
    this.push(this.pcv >>> 8);
    this.push(this.pcv & 0xff);
    this.push(brk ? this.p | FLAG_B : this.p);
    this.p |= FLAG_I;
    this.pcv = this.bus.read16(vector);
    this.cycles += 7;
  }

  step(): StepResult {
    if (this.nmiPending) {
      this.nmiPending = false;
      this.interrupt(VECTOR_NMI, false);
      this.flowOp = -2;
      return OK;
    }
    if (this.irqLine && (this.p & FLAG_I) === 0) {
      this.interrupt(VECTOR_IRQ, false);
      this.flowOp = -2;
      return OK;
    }
    const bus = this.bus;
    const pc = this.pcv;
    const op = bus.read8(pc);
    const mn = OP_MNEMONIC[op] as number;
    if (mn < 0) {
      if (!this.illegalNop) {
        return {
          kind: "fault",
          message: `illegal opcode $${op.toString(16).toUpperCase().padStart(2, "0")} at $${pc
            .toString(16)
            .toUpperCase()
            .padStart(4, "0")}`,
        };
      }
      this.pcv = (pc + 1) & 0xffff;
      this.cycles += 2;
      this.flowOp = -1;
      return OK;
    }
    this.flowOp = op;
    const mode = OP_MODE[op] as number;
    let ea = 0;
    let cyc = CYCLES[op] as number;
    switch (mode) {
      case IMP:
        break;
      case ACC:
        ea = -1;
        break;
      case IMM:
      case REL:
        ea = (pc + 1) & 0xffff;
        break;
      case ZP:
        ea = bus.read8(pc + 1);
        break;
      case ZPX:
        ea = (bus.read8(pc + 1) + this.x) & 0xff;
        break;
      case ZPY:
        ea = (bus.read8(pc + 1) + this.y) & 0xff;
        break;
      case ABS:
        ea = bus.read16(pc + 1);
        break;
      case ABX: {
        const base = bus.read16(pc + 1);
        ea = (base + this.x) & 0xffff;
        if (PAGE_PENALTY[op] && (base & 0xff00) !== (ea & 0xff00)) cyc++;
        break;
      }
      case ABY: {
        const base = bus.read16(pc + 1);
        ea = (base + this.y) & 0xffff;
        if (PAGE_PENALTY[op] && (base & 0xff00) !== (ea & 0xff00)) cyc++;
        break;
      }
      case IND: {
        const ptr = bus.read16(pc + 1);
        // NMOS bug: the high byte is fetched from the start of the same page
        ea = bus.read8(ptr) | (bus.read8((ptr & 0xff00) | ((ptr + 1) & 0xff)) << 8);
        break;
      }
      case IZX: {
        const z = (bus.read8(pc + 1) + this.x) & 0xff;
        ea = bus.read8(z) | (bus.read8((z + 1) & 0xff) << 8);
        break;
      }
      default: {
        // IZY
        const z = bus.read8(pc + 1);
        const base = bus.read8(z) | (bus.read8((z + 1) & 0xff) << 8);
        ea = (base + this.y) & 0xffff;
        if (PAGE_PENALTY[op] && (base & 0xff00) !== (ea & 0xff00)) cyc++;
        break;
      }
    }
    this.pcv = (pc + (OP_LEN[op] as number)) & 0xffff;
    this.cycles += cyc;
    (HANDLERS[mn] as Handler)(this, ea);
    return OK;
  }

  /** Called by branch handlers: take the branch (offset byte at `ea`). */
  branch(ea: number, taken: boolean): void {
    if (!taken) return;
    const off = this.bus.read8(ea);
    const from = this.pcv;
    const to = (from + (off < 0x80 ? off : off - 0x100)) & 0xffff;
    this.cycles += (from & 0xff00) !== (to & 0xff00) ? 2 : 1;
    this.pcv = to;
  }

  adc(v: number): void {
    const a = this.a;
    const cin = this.p & FLAG_C;
    let p = this.p & ~(FLAG_N | FLAG_V | FLAG_Z | FLAG_C);
    if (this.p & FLAG_D) {
      // NMOS decimal mode (Z from the binary sum, N/V from the intermediate result)
      let lo = (a & 0x0f) + (v & 0x0f) + cin;
      if (lo >= 0x0a) lo = ((lo + 0x06) & 0x0f) + 0x10;
      let sum = (a & 0xf0) + (v & 0xf0) + lo;
      if (((a + v + cin) & 0xff) === 0) p |= FLAG_Z;
      p |= sum & 0x80;
      if ((a ^ sum) & ~(a ^ v) & 0x80) p |= FLAG_V;
      if (sum >= 0xa0) sum += 0x60;
      if (sum >= 0x100) p |= FLAG_C;
      this.a = sum & 0xff;
    } else {
      const sum = a + v + cin;
      const r = sum & 0xff;
      if (sum > 0xff) p |= FLAG_C;
      if (~(a ^ v) & (a ^ r) & 0x80) p |= FLAG_V;
      p |= (r & 0x80) | (r === 0 ? FLAG_Z : 0);
      this.a = r;
    }
    this.p = p;
  }

  sbc(v: number): void {
    const a = this.a;
    const cin = this.p & FLAG_C;
    const diff = a - v - (1 - cin);
    const r = diff & 0xff;
    let p = this.p & ~(FLAG_N | FLAG_V | FLAG_Z | FLAG_C);
    if (diff >= 0) p |= FLAG_C;
    if ((a ^ v) & (a ^ r) & 0x80) p |= FLAG_V;
    p |= (r & 0x80) | (r === 0 ? FLAG_Z : 0);
    if (this.p & FLAG_D) {
      let lo = (a & 0x0f) - (v & 0x0f) - (1 - cin);
      if (lo < 0) lo = ((lo - 6) & 0x0f) - 0x10;
      let res = (a & 0xf0) - (v & 0xf0) + lo;
      if (res < 0) res -= 0x60;
      this.a = res & 0xff;
    } else {
      this.a = r;
    }
    this.p = p;
  }

  compare(reg: number, v: number): void {
    const d = (reg - v) & 0xff;
    this.p = (this.p & ~(FLAG_N | FLAG_Z | FLAG_C)) | (d & 0x80) | (d === 0 ? FLAG_Z : 0);
    if (reg >= v) this.p |= FLAG_C;
  }
}

function rmw(c: Cpu6502, ea: number, f: (c: Cpu6502, v: number) => number): void {
  if (ea < 0) c.a = f(c, c.a);
  else c.bus.write8(ea, f(c, c.bus.read8(ea)));
}

const asl = (c: Cpu6502, v: number): number => {
  c.p = (c.p & ~FLAG_C) | (v >>> 7);
  const r = (v << 1) & 0xff;
  c.setNZ(r);
  return r;
};
const lsr = (c: Cpu6502, v: number): number => {
  c.p = (c.p & ~FLAG_C) | (v & 1);
  const r = v >>> 1;
  c.setNZ(r);
  return r;
};
const rol = (c: Cpu6502, v: number): number => {
  const cin = c.p & FLAG_C;
  c.p = (c.p & ~FLAG_C) | (v >>> 7);
  const r = ((v << 1) | cin) & 0xff;
  c.setNZ(r);
  return r;
};
const ror = (c: Cpu6502, v: number): number => {
  const cin = c.p & FLAG_C;
  c.p = (c.p & ~FLAG_C) | (v & 1);
  const r = (v >>> 1) | (cin << 7);
  c.setNZ(r);
  return r;
};

const HANDLERS: Handler[] = [];
const def = (name: string, h: Handler): void => {
  HANDLERS[MN[name] as number] = h;
};

def("ADC", (c, ea) => c.adc(c.bus.read8(ea)));
def("SBC", (c, ea) => c.sbc(c.bus.read8(ea)));
def("AND", (c, ea) => {
  c.a &= c.bus.read8(ea);
  c.setNZ(c.a);
});
def("ORA", (c, ea) => {
  c.a |= c.bus.read8(ea);
  c.setNZ(c.a);
});
def("EOR", (c, ea) => {
  c.a ^= c.bus.read8(ea);
  c.setNZ(c.a);
});
def("ASL", (c, ea) => rmw(c, ea, asl));
def("LSR", (c, ea) => rmw(c, ea, lsr));
def("ROL", (c, ea) => rmw(c, ea, rol));
def("ROR", (c, ea) => rmw(c, ea, ror));
def("INC", (c, ea) =>
  rmw(c, ea, (cpu, v) => {
    const r = (v + 1) & 0xff;
    cpu.setNZ(r);
    return r;
  }),
);
def("DEC", (c, ea) =>
  rmw(c, ea, (cpu, v) => {
    const r = (v - 1) & 0xff;
    cpu.setNZ(r);
    return r;
  }),
);
def("INX", (c) => {
  c.x = (c.x + 1) & 0xff;
  c.setNZ(c.x);
});
def("INY", (c) => {
  c.y = (c.y + 1) & 0xff;
  c.setNZ(c.y);
});
def("DEX", (c) => {
  c.x = (c.x - 1) & 0xff;
  c.setNZ(c.x);
});
def("DEY", (c) => {
  c.y = (c.y - 1) & 0xff;
  c.setNZ(c.y);
});
def("LDA", (c, ea) => {
  c.a = c.bus.read8(ea);
  c.setNZ(c.a);
});
def("LDX", (c, ea) => {
  c.x = c.bus.read8(ea);
  c.setNZ(c.x);
});
def("LDY", (c, ea) => {
  c.y = c.bus.read8(ea);
  c.setNZ(c.y);
});
def("STA", (c, ea) => c.bus.write8(ea, c.a));
def("STX", (c, ea) => c.bus.write8(ea, c.x));
def("STY", (c, ea) => c.bus.write8(ea, c.y));
def("CMP", (c, ea) => c.compare(c.a, c.bus.read8(ea)));
def("CPX", (c, ea) => c.compare(c.x, c.bus.read8(ea)));
def("CPY", (c, ea) => c.compare(c.y, c.bus.read8(ea)));
def("BIT", (c, ea) => {
  const v = c.bus.read8(ea);
  c.p =
    (c.p & ~(FLAG_N | FLAG_V | FLAG_Z)) | (v & (FLAG_N | FLAG_V)) | ((c.a & v) === 0 ? FLAG_Z : 0);
});
def("BCC", (c, ea) => c.branch(ea, (c.p & FLAG_C) === 0));
def("BCS", (c, ea) => c.branch(ea, (c.p & FLAG_C) !== 0));
def("BEQ", (c, ea) => c.branch(ea, (c.p & FLAG_Z) !== 0));
def("BNE", (c, ea) => c.branch(ea, (c.p & FLAG_Z) === 0));
def("BMI", (c, ea) => c.branch(ea, (c.p & FLAG_N) !== 0));
def("BPL", (c, ea) => c.branch(ea, (c.p & FLAG_N) === 0));
def("BVS", (c, ea) => c.branch(ea, (c.p & FLAG_V) !== 0));
def("BVC", (c, ea) => c.branch(ea, (c.p & FLAG_V) === 0));
def("CLC", (c) => {
  c.p &= ~FLAG_C;
});
def("SEC", (c) => {
  c.p |= FLAG_C;
});
def("CLI", (c) => {
  c.p &= ~FLAG_I;
});
def("SEI", (c) => {
  c.p |= FLAG_I;
});
def("CLD", (c) => {
  c.p &= ~FLAG_D;
});
def("SED", (c) => {
  c.p |= FLAG_D;
});
def("CLV", (c) => {
  c.p &= ~FLAG_V;
});
def("JMP", (c, ea) => {
  c.pcv = ea;
});
def("JSR", (c, ea) => {
  const ret = (c.pcv - 1) & 0xffff;
  c.push(ret >>> 8);
  c.push(ret & 0xff);
  c.pcv = ea;
});
def("RTS", (c) => {
  const lo = c.pull();
  const hi = c.pull();
  c.pcv = (((hi << 8) | lo) + 1) & 0xffff;
});
def("RTI", (c) => {
  c.p = (c.pull() & ~FLAG_B) | FLAG_U;
  const lo = c.pull();
  const hi = c.pull();
  c.pcv = (hi << 8) | lo;
});
def("BRK", (c) => {
  // pc already points past the padding byte (opcode + 1)
  c.push(c.pcv >>> 8);
  c.push(c.pcv & 0xff);
  c.push(c.p | FLAG_B);
  c.p |= FLAG_I;
  c.pcv = c.bus.read16(VECTOR_IRQ);
});
def("NOP", () => {});
def("PHA", (c) => c.push(c.a));
def("PHP", (c) => c.push(c.p | FLAG_B));
def("PLA", (c) => {
  c.a = c.pull();
  c.setNZ(c.a);
});
def("PLP", (c) => {
  c.p = (c.pull() & ~FLAG_B) | FLAG_U;
});
def("TAX", (c) => {
  c.x = c.a;
  c.setNZ(c.x);
});
def("TAY", (c) => {
  c.y = c.a;
  c.setNZ(c.y);
});
def("TXA", (c) => {
  c.a = c.x;
  c.setNZ(c.a);
});
def("TYA", (c) => {
  c.a = c.y;
  c.setNZ(c.a);
});
def("TSX", (c) => {
  c.x = c.sp;
  c.setNZ(c.x);
});
def("TXS", (c) => {
  c.sp = c.x;
});
