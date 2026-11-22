/**
 * "toy8": a tiny 8-bit test architecture used to exercise emu-core (debugger, journal,
 * bus) and to mock the emulator in UI tests. Not part of the production contracts.
 */

import { flatAddressModel } from "../address";
import { BasicBus } from "../bus";
import { maskBits, parseValue } from "../format";
import { FlatMemory } from "../memory";
import type {
  ArchPlugin,
  AsmSymbol,
  AssembledProgram,
  AssembleInput,
  AssemblerDialect,
  Bus,
  CpuCore,
  DecodeCtx,
  DecodedInstr,
  Device,
  Diagnostic,
  Disassembler,
  InstrFlow,
  KeyInput,
  ListingLine,
  Machine,
  MachineProfile,
  ReadOnlyBus,
  SourceMapEntry,
  StepResult,
} from "../types";

export const TOY8_ARCH_ID = "toy8";
export const TOY8_MACHINE_ID = "toy8-bare";
/** Port of the output device; INT 10h writes there too. */
export const TOY8_OUT_PORT = 0x10;
/** HLE `INT` counter byte location. */
export const TOY8_INT_COUNTER_ADDR = 0xff00;

/** Opcode table. `len` is the full instruction length in bytes. */
export const TOY8_OPS = {
  NOP: { op: 0x00, len: 1, operand: "none" },
  LDA: { op: 0x01, len: 2, operand: "imm" },
  ADD: { op: 0x02, len: 2, operand: "imm" },
  JMP: { op: 0x03, len: 3, operand: "addr" },
  JZ: { op: 0x04, len: 3, operand: "addr" },
  CALL: { op: 0x05, len: 3, operand: "addr" },
  RET: { op: 0x06, len: 1, operand: "none" },
  HLT: { op: 0x07, len: 1, operand: "none" },
  OUT: { op: 0x08, len: 2, operand: "imm" },
  STA: { op: 0x09, len: 3, operand: "addr" },
  INT: { op: 0x0a, len: 2, operand: "imm" },
  GETKEY: { op: 0x0b, len: 1, operand: "none" },
} as const;

type Mnemonic = keyof typeof TOY8_OPS;
const MNEMONICS = Object.keys(TOY8_OPS) as Mnemonic[];
const TOY8_LEN: number[] = [];
for (const m of MNEMONICS) TOY8_LEN[TOY8_OPS[m].op] = TOY8_OPS[m].len;

const R_A = 0;
const R_B = 1;
const R_PC = 2;
const R_SP = 4;
const R_F = 6;
const REG_BYTES = 7;
const FLAG_Z = 1;
const FLAG_C = 2;

// ───────────────────────────────────── cpu ──────────────────────────────────

const TOY8_OK: StepResult = Object.freeze({ kind: "ok" }) as StepResult;
const TOY8_HALT: StepResult = Object.freeze({ kind: "halt" }) as StepResult;

class Toy8Cpu implements CpuCore {
  readonly regs = new Uint8Array(REG_BYTES);
  cycles = 0;
  private lastOp = -1;
  private lastLenOp = 0;

  constructor(private readonly bus: Bus) {
    this.reset();
  }

  private get16(i: number): number {
    return (this.regs[i] ?? 0) | ((this.regs[i + 1] ?? 0) << 8);
  }

  private set16(i: number, v: number): void {
    this.regs[i] = v & 0xff;
    this.regs[i + 1] = (v >>> 8) & 0xff;
  }

  reset(): void {
    this.regs.fill(0);
    this.set16(R_SP, 0xfffe);
    this.cycles = 0;
  }

  pc(): number {
    return this.get16(R_PC);
  }

  getReg(id: string): bigint {
    switch (id) {
      case "A":
        return BigInt(this.regs[R_A] ?? 0);
      case "B":
        return BigInt(this.regs[R_B] ?? 0);
      case "PC":
        return BigInt(this.get16(R_PC));
      case "SP":
        return BigInt(this.get16(R_SP));
      case "F":
        return BigInt(this.regs[R_F] ?? 0);
      default:
        throw new Error(`unknown register ${id}`);
    }
  }

  setReg(id: string, v: bigint): void {
    switch (id) {
      case "A":
        this.regs[R_A] = Number(maskBits(v, 8));
        break;
      case "B":
        this.regs[R_B] = Number(maskBits(v, 8));
        break;
      case "PC":
        this.set16(R_PC, Number(maskBits(v, 16)));
        break;
      case "SP":
        this.set16(R_SP, Number(maskBits(v, 16)));
        break;
      case "F":
        this.regs[R_F] = Number(maskBits(v, 8)) & (FLAG_Z | FLAG_C);
        break;
      default:
        throw new Error(`unknown register ${id}`);
    }
  }

  saveRegs(): Uint8Array {
    return this.regs.slice();
  }

  saveRegsInto(dst: Uint8Array, offset: number): void {
    const r = this.regs;
    dst[offset] = r[0] as number;
    dst[offset + 1] = r[1] as number;
    dst[offset + 2] = r[2] as number;
    dst[offset + 3] = r[3] as number;
    dst[offset + 4] = r[4] as number;
    dst[offset + 5] = r[5] as number;
    dst[offset + 6] = r[6] as number;
  }

  loadRegs(b: Uint8Array): void {
    this.regs.set(b.subarray(0, REG_BYTES));
  }

  lastFlow(): InstrFlow {
    const op = this.lastOp;
    this.lastOp = -1; // consume-once
    this.lastLenOp = op;
    switch (op) {
      case TOY8_OPS.JMP.op:
        return "jump";
      case TOY8_OPS.JZ.op:
        return "cjump";
      case TOY8_OPS.CALL.op:
        return "call";
      case TOY8_OPS.RET.op:
        return "ret";
      case TOY8_OPS.INT.op:
        return "int";
      case TOY8_OPS.HLT.op:
        return "halt";
      default:
        return "next";
    }
  }

  lastLen(): number {
    return TOY8_LEN[this.lastLenOp] ?? 1;
  }

  step(): StepResult {
    const bus = this.bus;
    const pc = this.pc();
    const op = bus.read8(pc);
    this.lastOp = op;
    this.cycles++;
    switch (op) {
      case TOY8_OPS.NOP.op:
        this.set16(R_PC, pc + 1);
        return TOY8_OK;
      case TOY8_OPS.LDA.op:
        this.regs[R_A] = bus.read8(pc + 1);
        this.set16(R_PC, pc + 2);
        return TOY8_OK;
      case TOY8_OPS.ADD.op: {
        const sum = (this.regs[R_A] ?? 0) + bus.read8(pc + 1);
        const res = sum & 0xff;
        this.regs[R_A] = res;
        this.regs[R_F] = (res === 0 ? FLAG_Z : 0) | (sum > 0xff ? FLAG_C : 0);
        this.set16(R_PC, pc + 2);
        return TOY8_OK;
      }
      case TOY8_OPS.JMP.op:
        this.set16(R_PC, bus.read16(pc + 1));
        return TOY8_OK;
      case TOY8_OPS.JZ.op:
        this.set16(R_PC, (this.regs[R_F] ?? 0) & FLAG_Z ? bus.read16(pc + 1) : pc + 3);
        return TOY8_OK;
      case TOY8_OPS.CALL.op: {
        const sp = (this.get16(R_SP) - 2) & 0xffff;
        bus.write16(sp, pc + 3);
        this.set16(R_SP, sp);
        this.set16(R_PC, bus.read16(pc + 1));
        return TOY8_OK;
      }
      case TOY8_OPS.RET.op: {
        const sp = this.get16(R_SP);
        this.set16(R_PC, bus.read16(sp));
        this.set16(R_SP, sp + 2);
        return TOY8_OK;
      }
      case TOY8_OPS.HLT.op:
        return TOY8_HALT;
      case TOY8_OPS.OUT.op:
        bus.ioOut(bus.read8(pc + 1), 8, this.regs[R_A] ?? 0);
        this.set16(R_PC, pc + 2);
        return TOY8_OK;
      case TOY8_OPS.STA.op:
        bus.write8(bus.read16(pc + 1), this.regs[R_A] ?? 0);
        this.set16(R_PC, pc + 3);
        return TOY8_OK;
      case TOY8_OPS.INT.op:
        this.set16(R_PC, pc + 2);
        return { kind: "trap", vector: bus.read8(pc + 1) };
      case TOY8_OPS.GETKEY.op:
        return { kind: "hle", service: 1 }; // machine completes it (pc not advanced yet)
      default:
        return { kind: "fault", message: `illegal opcode ${op.toString(16).padStart(2, "0")}` };
    }
  }
}

// ─────────────────────────────────── disassembler ────────────────────────────

const OP_BY_CODE = new Map<number, Mnemonic>(MNEMONICS.map((m) => [TOY8_OPS[m].op, m]));

const hex2 = (v: number) => v.toString(16).toUpperCase().padStart(2, "0");
const hex4 = (v: number) => v.toString(16).toUpperCase().padStart(4, "0");

export const toy8Disassembler: Disassembler = {
  maxInstrBytes: 3,
  decode(bus: ReadOnlyBus, addr: number, ctx?: DecodeCtx): DecodedInstr {
    const code = bus.read8(addr);
    const m = OP_BY_CODE.get(code);
    if (!m) {
      return {
        addr,
        len: 1,
        bytes: Uint8Array.of(code),
        mnemonic: "DB",
        operands: hex2(code),
        text: `DB ${hex2(code)}`,
        flow: "next",
      };
    }
    const def = TOY8_OPS[m];
    const bytes = bus.readBytes(addr, def.len);
    let operands = "";
    let target: number | undefined;
    if (def.operand === "imm") operands = hex2(bytes[1] ?? 0);
    else if (def.operand === "addr") {
      const a = (bytes[1] ?? 0) | ((bytes[2] ?? 0) << 8);
      operands = m === "STA" ? hex4(a) : (ctx?.symbolFor?.(a) ?? hex4(a));
      if (m !== "STA") target = a;
    }
    const flow: DecodedInstr["flow"] =
      m === "JMP"
        ? "jump"
        : m === "JZ"
          ? "cjump"
          : m === "CALL"
            ? "call"
            : m === "RET"
              ? "ret"
              : m === "INT"
                ? "int"
                : m === "HLT"
                  ? "halt"
                  : "next";
    const instr: DecodedInstr = {
      addr,
      len: def.len,
      bytes,
      mnemonic: m,
      operands,
      text: operands ? `${m} ${operands}` : m,
      flow,
    };
    if (target !== undefined) instr.target = target;
    return instr;
  },
};

// ──────────────────────────────────── assembler ──────────────────────────────

interface Item {
  line: number;
  text: string;
  label?: string;
  labelCol: number;
  kind: "none" | "instr" | "db" | "org";
  mnem: string;
  operand: string;
  mnemCol: number;
  operandCol: number;
  endCol: number;
  addr: number;
  size: number;
}

const TOY8_SYNTAX = {
  mnemonics: MNEMONICS as string[],
  registers: [] as string[],
  directives: ["ORG", "DB"],
  keywords: [] as string[],
  operators: [] as string[],
  lineComment: [";"],
  caseInsensitive: true,
  numberPatterns: ["0[xX][0-9a-fA-F]+", "[0-9][0-9a-fA-F]*[hH]", "[0-9]+"],
  stringDelimiters: ["'"],
};

function parseLine(raw: string, line: number): Item {
  const semi = raw.indexOf(";");
  const code = semi >= 0 ? raw.slice(0, semi) : raw;
  const item: Item = {
    line,
    text: raw,
    labelCol: 0,
    kind: "none",
    mnem: "",
    operand: "",
    mnemCol: 0,
    operandCol: 0,
    endCol: 0,
    addr: 0,
    size: 0,
  };
  let rest = code;
  let offset = 0;
  const lm = /^\s*([A-Za-z_]\w*):/.exec(rest);
  if (lm) {
    item.label = lm[1];
    item.labelCol = lm[0].indexOf(lm[1] ?? "");
    rest = rest.slice(lm[0].length);
    offset = lm[0].length;
  }
  const im = /^(\s*)([A-Za-z_]\w*)(?:(\s+)(.*?))?\s*$/.exec(rest);
  if (im) {
    item.mnem = (im[2] ?? "").toUpperCase();
    item.mnemCol = offset + (im[1]?.length ?? 0);
    item.operand = im[4] ?? "";
    item.operandCol = item.mnemCol + (im[2]?.length ?? 0) + (im[3]?.length ?? 0);
    item.endCol = offset + rest.trimEnd().length;
    item.kind = item.mnem === "ORG" ? "org" : item.mnem === "DB" ? "db" : "instr";
  }
  return item;
}

function evalOperand(text: string, bits: number, symbols: Map<string, number>): bigint | string {
  const t = text.trim();
  if (/^[A-Za-z_]\w*$/.test(t)) {
    const a = symbols.get(t.toLowerCase());
    return a === undefined ? `unknown label "${t}"` : BigInt(a);
  }
  const r = parseValue(t, bits);
  return r.ok ? r.value : r.error;
}

/** Assemble toy8 source (single file; one instruction per line, `label:`, `ORG`, `DB`). */
export function assembleToy8(input: AssembleInput): AssembledProgram {
  const file = input.entry;
  const source = input.files[file] ?? "";
  const diagnostics: Diagnostic[] = [];
  const items = source.split(/\r?\n/).map((l, i) => parseLine(l, i + 1));
  const symbols = new Map<string, number>();
  const symList: AsmSymbol[] = [];
  const err = (it: Item, col: number, endCol: number, message: string) =>
    diagnostics.push({ severity: "error", file, line: it.line, col, endCol, message });

  // pass 1: layout
  let addr = 0;
  for (const it of items) {
    if (it.label) {
      const key = it.label.toLowerCase();
      if (symbols.has(key))
        err(it, it.labelCol, it.labelCol + it.label.length, `duplicate label "${it.label}"`);
      symbols.set(key, addr);
      symList.push({
        name: it.label,
        kind: "label",
        addr,
        elemBytes: 1,
        count: 1,
        file,
        line: it.line,
      });
    }
    it.addr = addr;
    if (it.kind === "instr") {
      const def = (TOY8_OPS as Record<string, { len: number }>)[it.mnem];
      if (!def) {
        err(it, it.mnemCol, it.mnemCol + it.mnem.length, `unknown mnemonic "${it.mnem}"`);
        continue;
      }
      it.size = def.len;
    } else if (it.kind === "db") {
      it.size = it.operand.split(",").filter((s) => s.trim() !== "").length;
      if (it.label) {
        const s = symList.find((x) => x.name === it.label);
        if (s) {
          s.kind = "var";
          s.count = it.size;
        }
      }
    } else if (it.kind === "org") {
      const v = evalOperand(it.operand, 16, new Map());
      if (typeof v === "string") err(it, it.operandCol, it.endCol, v);
      else {
        addr = Number(v);
        it.addr = addr;
      }
      continue;
    }
    addr += it.size;
  }

  // pass 2: emit
  const chunks: { loadAddr: number; bytes: Uint8Array }[] = [];
  let cur: { loadAddr: number; bytes: number[] } | null = null;
  const flush = () => {
    if (cur && cur.bytes.length > 0)
      chunks.push({ loadAddr: cur.loadAddr, bytes: Uint8Array.from(cur.bytes) });
    cur = null;
  };
  const sourceMap: SourceMapEntry[] = [];
  const listing: ListingLine[] = [];
  for (const it of items) {
    let bytes: number[] = [];
    if (it.kind === "org") {
      flush();
    } else if (it.kind === "instr" && it.size > 0) {
      const def = TOY8_OPS[it.mnem as Mnemonic];
      bytes = [def.op];
      if (def.operand !== "none") {
        const v = evalOperand(it.operand, def.operand === "addr" ? 16 : 8, symbols);
        if (typeof v === "string") {
          err(it, it.operandCol, Math.max(it.endCol, it.operandCol + 1), v);
        }
        const n = typeof v === "bigint" ? Number(v) : 0;
        bytes.push(n & 0xff);
        if (def.operand === "addr") bytes.push((n >>> 8) & 0xff);
      }
    } else if (it.kind === "db") {
      for (const part of it.operand.split(",").filter((s) => s.trim() !== "")) {
        const v = evalOperand(part, 8, symbols);
        if (typeof v === "string") err(it, it.operandCol, it.endCol, v);
        bytes.push(typeof v === "bigint" ? Number(v) : 0);
      }
    }
    if (bytes.length > 0) {
      if (!cur) cur = { loadAddr: it.addr, bytes: [] };
      cur.bytes.push(...bytes);
      sourceMap.push({
        addr: it.addr,
        len: bytes.length,
        file,
        line: it.line,
        colFrom: it.mnemCol,
        colTo: it.endCol,
      });
    }
    listing.push({
      addr: bytes.length > 0 || it.label ? it.addr : undefined,
      bytes: Uint8Array.from(bytes),
      file,
      line: it.line,
      text: it.text,
    });
  }
  flush();

  const start = symbols.get("start");
  return {
    arch: TOY8_ARCH_ID,
    dialect: "toy8-asm",
    format: "raw",
    chunks,
    entry: { pc: start ?? chunks[0]?.loadAddr ?? 0 },
    sourceMap,
    symbols: symList,
    listing,
    diagnostics,
  };
}

export const toy8Dialect: AssemblerDialect = {
  id: "toy8-asm",
  name: "Toy8 assembly",
  fileExtension: "t8",
  syntax: TOY8_SYNTAX,
  templates: [
    {
      id: "hello",
      name: "Hello",
      source: "start:\n  lda 0x48\n  out 0x10\n  hlt\n",
    },
  ],
  assemble: assembleToy8,
};

// ───────────────────────────────────── arch ──────────────────────────────────

export const toy8Arch: ArchPlugin = {
  id: TOY8_ARCH_ID,
  name: "Toy 8-bit",
  wordBits: 8,
  addressBits: 16,
  endianness: "little",
  registers: [
    { id: "A", name: "A", bits: 8, group: "gp", editable: true, description: "Accumulator" },
    { id: "B", name: "B", bits: 8, group: "gp", editable: true },
    { id: "PC", name: "PC", bits: 16, group: "ip", editable: true },
    { id: "SP", name: "SP", bits: 16, group: "pointer", editable: true },
    { id: "F", name: "F", bits: 8, group: "flags", editable: true },
  ],
  flags: [
    { id: "Z", name: "Zero", bit: 0, register: "F", description: "Last ADD result was zero" },
    { id: "C", name: "Carry", bit: 1, register: "F", description: "Last ADD carried out" },
  ],
  registerLayout: [
    { title: "General", rows: [["A", "B"]] },
    { title: "Control", rows: [["PC", "SP"], ["F"]] },
  ],
  addressing: flatAddressModel(16),
  stack: { sp: "SP", slotBytes: 2, growsDown: true },
  pcRegister: "PC",
  dialects: [toy8Dialect],
  disassembler: toy8Disassembler,
  createCpu: (bus) => new Toy8Cpu(bus),
  machines: [TOY8_MACHINE_ID],
};

// ─────────────────────────────────── machine ─────────────────────────────────

/** Output device on port 0x10: collects written characters. */
export class Toy8OutDevice implements Device {
  id = "out";
  name = "Output port";
  kind = "text-out";
  text = "";
  reset(): void {
    this.text = "";
  }
  ioOut(_port: number, _bits: number, v: number): void {
    this.text += String.fromCharCode(v & 0xff);
  }
  getView(): unknown {
    return { text: this.text };
  }
  saveState(): unknown {
    return this.text;
  }
  restoreState(s: unknown): void {
    this.text = String(s);
  }
}

class Toy8Machine implements Machine {
  readonly bus: BasicBus;
  readonly cpu: CpuCore;
  readonly memory: FlatMemory;
  readonly devices: Device[];
  private readonly out = new Toy8OutDevice();
  private keys: number[] = [];
  /** Cached `saveExtraState` result; reused until the key queue or output text changes. */
  private extraCache: { keys: number[]; out: string } | null = null;

  constructor(readonly arch: ArchPlugin) {
    this.memory = new FlatMemory(0x10000);
    this.bus = new BasicBus(this.memory, {
      endianness: arch.endianness,
      addressBits: arch.addressBits,
    });
    this.bus.mapIo(this.out, TOY8_OUT_PORT);
    this.devices = [this.out];
    this.cpu = arch.createCpu(this.bus);
  }

  reset(): void {
    this.memory.data.fill(0);
    this.cpu.reset();
    this.keys = [];
    this.extraCache = null;
    for (const d of this.devices) d.reset();
  }

  load(p: AssembledProgram): void {
    this.reset();
    for (const c of p.chunks) this.memory.writeRange(c.loadAddr, c.bytes);
    this.cpu.setReg("PC", BigInt(p.entry.pc));
    for (const [id, v] of Object.entries(p.entry.regs ?? {})) this.cpu.setReg(id, v);
  }

  step(): StepResult {
    const r = this.cpu.step();
    if (r.kind === "trap") {
      if (r.vector === 0x10) {
        this.out.ioOut(TOY8_OUT_PORT, 8, Number(this.cpu.getReg("A")));
        this.bus.write8(TOY8_INT_COUNTER_ADDR, this.bus.read8(TOY8_INT_COUNTER_ADDR) + 1); // HLE-side write
      }
      return { kind: "ok" };
    }
    if (r.kind === "hle") {
      const key = this.keys.shift();
      if (key === undefined) return { kind: "wait-input" };
      this.extraCache = null;
      this.cpu.setReg("A", BigInt(key));
      this.cpu.setReg("PC", this.cpu.getReg("PC") + 1n);
      return { kind: "ok" };
    }
    return r;
  }

  input(ev: KeyInput): void {
    this.keys.push(ev.ascii & 0xff);
    this.extraCache = null;
  }

  getViews(): Record<string, unknown> {
    return { out: this.out.getView() };
  }

  saveExtraState(): unknown {
    const out = this.out.text;
    const c = this.extraCache;
    if (c && c.out === out) return c;
    const fresh = { keys: this.keys.slice(), out };
    this.extraCache = fresh;
    return fresh;
  }

  restoreExtraState(s: unknown): void {
    const st = s as { keys: number[]; out: string };
    this.keys = st.keys.slice();
    this.extraCache = null;
    this.out.restoreState(st.out);
  }
}

export const toy8MachineProfile: MachineProfile = {
  id: TOY8_MACHINE_ID,
  name: "Toy bare machine",
  archIds: [TOY8_ARCH_ID],
  description: "64 KiB flat RAM and one output port at 0x10.",
  create: (arch) => new Toy8Machine(arch),
};

/** Build a ready toy8 machine. */
export function createToy8Machine(): Machine {
  return toy8MachineProfile.create(toy8Arch);
}
