/**
 * Core contracts of webemu. Everything the UI, debugger and workers know about a CPU
 * comes through these types. Nothing here may mention concrete CPU registers.
 */

/** Failure shape shared by parsers (`parseValue`, `AddressModel.parse`). */
export interface ParseError {
  ok: false;
  error: string;
}

// ───────────────────────────── registers & flags ─────────────────────────────

export type RegisterGroupKind = "gp" | "segment" | "pointer" | "index" | "ip" | "flags" | "other";

/** Description of one (possibly aliased) register. */
export interface RegisterDesc {
  id: string;
  name: string;
  bits: number;
  group: RegisterGroupKind;
  /** Sub-register view of `parent`, `bits` wide starting at bit `shift`. */
  aliasOf?: { parent: string; shift: number };
  editable: boolean;
  description?: string;
}

/** One bit of a status register. */
export interface FlagDesc {
  id: string;
  name: string;
  bit: number;
  /** Id of the register this flag lives in. */
  register: string;
  description: string;
}

/** Block of the "all registers" grid; each row lists register ids left to right. */
export interface RegisterGroup {
  title: string;
  rows: string[][];
}

// ───────────────────────────────── addressing ────────────────────────────────

export interface AddressFormatCtx {
  /** Segment value to render the address relative to (segmented models only). */
  segment?: number;
}

/** How an architecture shows and parses addresses (flat or segment:offset). */
export interface AddressModel {
  kind: "flat" | "segmented";
  /** Format a linear address, optionally relative to a segment. */
  format(linear: number, ctx?: AddressFormatCtx): string;
  /** Format a logical (segment, offset) pair. Segmented models only. */
  formatLogical?(seg: number, off: number): string;
  /**
   * Parse user text into a linear address. Accepts `seg:off`, register names
   * (resolved through `resolveReg`), `1234h`, `0x1234`, `$1234`, bare hex, and `+`/`-` of those.
   */
  parse(text: string, resolveReg: (id: string) => bigint | undefined): number | ParseError;
  /** Segment + offset to linear address. Segmented models only. */
  toLinear?(seg: number, off: number): number;
}

// ─────────────────────────────── assembler side ──────────────────────────────

export interface Diagnostic {
  severity: "error" | "warning" | "info";
  file: string;
  /** 1-based. */
  line: number;
  /** 0-based. */
  col: number;
  endCol?: number;
  message: string;
}

export interface SourceMapEntry {
  addr: number;
  len: number;
  file: string;
  /** 1-based. */
  line: number;
  /** 0-based, inclusive. */
  colFrom: number;
  /** 0-based, exclusive. */
  colTo: number;
  /** Macro call sites, innermost first. */
  macroStack?: { file: string; line: number }[];
}

export interface AsmSymbol {
  name: string;
  kind: "label" | "var" | "const" | "proc" | "segment" | "macro";
  addr?: number;
  value?: bigint;
  /** Element size in bytes (for `var`). */
  elemBytes: number;
  /** Element count (for `var`). */
  count: number;
  file: string;
  line: number;
}

export interface ListingLine {
  addr?: number;
  bytes: Uint8Array;
  file: string;
  line: number;
  text: string;
  /** Present only when the row contains instructions. `segment` is the segment of that row. */
  code?: { segment?: number };
}

export interface AssembledProgram {
  arch: string;
  dialect: string;
  /** "com" | "bin" | "boot" | "exe" | "raw" … */
  format: string;
  chunks: { loadAddr: number; bytes: Uint8Array }[];
  entry: { pc: number; regs?: Record<string, bigint> };
  sourceMap: SourceMapEntry[];
  symbols: AsmSymbol[];
  listing: ListingLine[];
  diagnostics: Diagnostic[];
  metadata?: Record<string, unknown>;
}

export interface AssembleInput {
  files: Record<string, string>;
  entry: string;
  options?: Record<string, unknown>;
}

/** Pure-data description of a dialect's lexical structure (for editor highlighting). */
export interface SyntaxDescriptor {
  mnemonics: string[];
  registers: string[];
  directives: string[];
  keywords: string[];
  operators: string[];
  lineComment: string[];
  caseInsensitive: boolean;
  /** Regex sources (no flags, no delimiters) matching numeric literals. */
  numberPatterns: string[];
  stringDelimiters?: string[];
}

export interface BinaryArtifact {
  /** Extension without dot, e.g. "com", "exe", "bin", "prg". Caller builds the full name. */
  ext: string;
  /** Short menu label, e.g. "COM executable", "Commodore PRG". */
  label: string;
  /** "application/octet-stream" unless a better one exists. */
  mime: string;
  bytes: Uint8Array;
}

export interface AssemblerDialect {
  id: string;
  name: string;
  fileExtension: string;
  syntax: SyntaxDescriptor;
  templates: { id: string; name: string; source: string }[];
  assemble(input: AssembleInput): AssembledProgram;
  /** Downloadable images for a successfully assembled program. Omit = no binary download. */
  exportBinary?(program: AssembledProgram): BinaryArtifact[];
}

// ─────────────────────────────── disassembler ───────────────────────────────

export type InstrFlow =
  | "next"
  | "jump"
  | "cjump"
  | "call"
  | "ret"
  | "int"
  | "iret"
  | "halt"
  | "rep";

export interface DecodeCtx {
  /** Architecture-specific mode info (operand size, …). */
  mode?: Record<string, unknown>;
  /**
   * Code segment value of the address being decoded (segmented architectures). The
   * disassembler uses it when `addr - segment * 16` is a valid offset in the segment.
   */
  segment?: number;
  /** Symbol lookup for pretty-printing targets. */
  symbolFor?(addr: number): string | undefined;
}

export interface DecodedInstr {
  addr: number;
  len: number;
  bytes: Uint8Array;
  mnemonic: string;
  operands: string;
  text: string;
  flow: InstrFlow;
  /** Linear target address for direct jumps/calls. */
  target?: number;
}

export interface Disassembler {
  decode(bus: ReadOnlyBus, addr: number, ctx?: DecodeCtx): DecodedInstr;
  maxInstrBytes: number;
  /** Explain one instruction. Absent: the UI shows no explain button. */
  breakdown?(bytes: Uint8Array, addr: number, ctx?: BreakdownCtx): InstrBreakdown;
}

/** Context for {@link Disassembler.breakdown}: decode context plus known register values. */
export interface BreakdownCtx extends DecodeCtx {
  regs?: Record<string, bigint>;
}

/** Explanation of one instruction, made by the architecture plugin. */
export interface InstrBreakdown {
  instr: DecodedInstr;
  /** One short sentence, for example "Jump if ZF = 1". */
  summary: string;
  /** In byte order; together they cover all bytes. */
  parts: InstrPart[];
  addresses: InstrAddress[];
}

export interface InstrPart {
  kind: "prefix" | "opcode" | "modrm" | "displacement" | "immediate" | "distance" | "address";
  /** Byte range in the instruction. */
  start: number;
  len: number;
  title: string;
  meaning: string;
  bits?: { hi: number; lo: number; name: string; meaning: string }[];
}

export interface InstrAddress {
  role: "target" | "operand" | "pointer" | "vector";
  /** The calculation, in order. Values can be negative. */
  terms: { label: string; value: number }[];
  offset: number;
  segment?: number;
  segmentName?: string;
  /** Absent: no link (register values unknown). */
  linear?: number;
  /** Bytes to select. */
  size: number;
  usesRegisters: boolean;
}

// ───────────────────────────────── bus & memory ──────────────────────────────

export type Endianness = "little" | "big";
export type IoBits = 8 | 16 | 32;

export interface ReadOnlyBus {
  read8(addr: number): number;
  read16(addr: number): number;
  read32(addr: number): number;
  /** Read `len` bytes starting at `addr`. */
  readBytes(addr: number, len: number): Uint8Array;
  /**
   * Side-effect-free read of `len` bytes (MMIO devices answer via `mmioPeek`, or 0xFF).
   * Used by every non-CPU reader (memory views, disassembly).
   */
  peekBytes?(addr: number, len: number): Uint8Array;
}

export type WriteObserver = (addr: number, oldByte: number) => void;

export interface Bus extends ReadOnlyBus {
  write8(addr: number, v: number): void;
  write16(addr: number, v: number): void;
  write32(addr: number, v: number): void;
  writeBytes(addr: number, bytes: Uint8Array): void;
  ioIn(port: number, bits: IoBits): number;
  ioOut(port: number, bits: IoBits, v: number): void;
  /**
   * Observer called once per written memory byte (before the write) with the
   * old byte value; multi-byte writes fire once per byte. Used by the journal.
   */
  setWriteObserver(fn: WriteObserver | null): void;
}

export interface Memory {
  /** Size in bytes. */
  readonly size: number;
  read8(addr: number): number;
  write8(addr: number, v: number): void;
  readRange(addr: number, len: number): Uint8Array;
  writeRange(addr: number, bytes: Uint8Array): void;
}

// ───────────────────────────────────── cpu ───────────────────────────────────

export type StepResult =
  | {
      kind: "ok";
      /**
       * Progress was made, but the PC did not advance: the same instruction must run again
       * (for example a DOS line input that has used the keys typed so far).
       */
      incomplete?: boolean;
    }
  | { kind: "halt" }
  | { kind: "trap"; vector: number }
  | { kind: "hle"; service: number }
  | { kind: "fault"; message: string }
  | { kind: "wait-input" };

export interface CpuCore {
  reset(): void;
  /** Execute exactly one instruction (or one REP iteration). */
  step(): StepResult;
  getReg(id: string): bigint;
  setReg(id: string, v: bigint): void;
  /** Raw register file blob, used by the journal. */
  saveRegs(): Uint8Array;
  loadRegs(b: Uint8Array): void;
  /** Linear address of the next instruction. */
  pc(): number;
  cycles?: number;
  /**
   * Optional fast path: write the register blob (same bytes as `saveRegs()`) into
   * `dst` starting at `offset` without allocating. The debugger journal uses it when present.
   */
  saveRegsInto?(dst: Uint8Array, offset: number): void;
  /**
   * Optional fast path: control-flow class of the instruction executed by the most recent
   * `step()` (identical to what the arch disassembler reports for it, including `"rep"`).
   * Lets the debugger track the call stack without decoding every instruction.
   * Consume-once: the debugger calls it once after each machine step; it returns `"next"`
   * when `step()` did not run since the previous call, so machines that complete a step
   * without calling `cpu.step()` (HLE services) never see a stale flow.
   * Must be implemented together with `lastLen`.
   */
  lastFlow?(): InstrFlow;
  /**
   * Optional fast path: byte length (prefixes included) of the instruction behind the last
   * non-`"next"` `lastFlow()`; only meaningful in that case.
   */
  lastLen?(): number;
}

export interface ArchPlugin {
  id: string;
  name: string;
  wordBits: 8 | 16 | 32 | 64;
  addressBits: number;
  endianness: Endianness;
  registers: RegisterDesc[];
  flags: FlagDesc[];
  registerLayout: RegisterGroup[];
  addressing: AddressModel;
  stack: {
    sp: string;
    bp?: string;
    slotBytes: number;
    growsDown: boolean;
    /** Linear address added to SP on flat archs (6502: 0x0100). Default 0. */
    base?: number;
    /**
     * How a CALL pushes its return address: `bytes` wide (little/big per `endianness`, spread
     * over `bytes / slotBytes` slots), holding `returnAddr - bias`. 6502: `{ bytes: 2, bias: 1 }`.
     * Default `{ bytes: slotBytes, bias: 0 }`.
     */
    returnAddress?: { bytes: number; bias: number };
    /** SP addresses the next free slot instead of the last pushed one (6502). Default false. */
    pointsToFree?: boolean;
  };
  /** Id of the program counter register. */
  pcRegister: string;
  /**
   * Segmented archs only: which segment register qualifies code, data and stack
   * addresses, so UIs can show `CS:IP`-style logical addresses (e.g. `0700:0103`).
   */
  segmentRoles?: { code: string; data: string; stack: string; extra?: string };
  dialects: AssemblerDialect[];
  disassembler: Disassembler;
  createCpu(bus: Bus): CpuCore;
  /** Ids of machine profiles this arch can run in. */
  machines: string[];
}

// ─────────────────────────────── devices & machines ──────────────────────────

export interface Device {
  id: string;
  name: string;
  kind: string;
  reset(): void;
  ioIn?(port: number, bits: IoBits): number;
  ioOut?(port: number, bits: IoBits, v: number): void;
  mmioRead?(offset: number): number;
  /** Side-effect-free variant of `mmioRead` for debugger/UI reads. */
  mmioPeek?(offset: number): number;
  mmioWrite?(offset: number, v: number): void;
  /** Serializable UI state. */
  getView?(): unknown;
  saveState?(): unknown;
  restoreState?(state: unknown): void;
}

export interface KeyInput {
  key: string;
  code: string;
  ascii: number;
  scan: number;
  shift: boolean;
  ctrl: boolean;
  alt: boolean;
}

export interface Machine {
  arch: ArchPlugin;
  bus: Bus;
  cpu: CpuCore;
  memory: Memory;
  devices: Device[];
  /** Reset the machine, then place the program (chunks, entry registers). */
  load(p: AssembledProgram): void;
  reset(): void;
  /**
   * Run one instruction, handling HLE/traps internally. Returns `wait-input`
   * without advancing when blocked on input.
   */
  step(): StepResult;
  input(ev: KeyInput): void;
  /** Set an input device's value (e.g. a switch bank) from outside the emulated CPU. */
  setDeviceInput?(deviceId: string, value: number): void;
  getViews(): Record<string, unknown>;
  /** JS-side state not stored in emulated memory; captured before every step for the journal. */
  saveExtraState?(): unknown;
  restoreExtraState?(state: unknown): void;
}

export interface MachineProfile {
  id: string;
  name: string;
  archIds: string[];
  description: string;
  create(arch: ArchPlugin): Machine;
}

// ─────────────────────────────────── debugger ────────────────────────────────

export type Breakpoint =
  | { id: string; kind: "pc"; addr: number; enabled: boolean }
  | { id: string; kind: "write"; addr: number; len: number; enabled: boolean };

export type StopReason =
  | "step"
  | "breakpoint"
  | "halt"
  | "fault"
  | "wait-input"
  | "pause"
  | "step-back-limit"
  | "end-of-history";

export interface StopInfo {
  reason: StopReason;
  pc: number;
  message?: string;
  breakpointId?: string;
}

export type RunStatus = "idle" | "paused" | "running" | "waiting-input" | "halted" | "faulted";

export interface CallFrame {
  /** Address of the call instruction. */
  callerPc: number;
  /** Address the callee should return to. */
  returnAddr: number;
  /** Call target (first pc executed in the callee). */
  target: number;
  /** Stack pointer right after the call pushed its return info. */
  sp: number;
}

export interface Snapshot {
  regs: Record<string, bigint>;
  changedRegs: string[];
  pc: number;
  steps: number;
  status: RunStatus;
  callStack: CallFrame[];
  canStepBack: boolean;
}

export type EmuEvent =
  | { type: "stop"; info: StopInfo }
  | { type: "snapshot"; snapshot: Snapshot }
  | { type: "views"; views: Record<string, unknown> }
  | { type: "log"; level: "info" | "warn" | "error"; message: string };
