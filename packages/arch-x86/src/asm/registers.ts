export interface RegInfo {
  /** Upper-case name. */
  name: string;
  /** Operand width in bits. */
  size: 8 | 16;
  /** Register number as encoded in ModRM / opcode low bits. */
  num: number;
  seg: boolean;
}

const mk = (names: string[], size: 8 | 16, seg = false): [string, RegInfo][] =>
  names.map((name, num) => [name, { name, size, num, seg }]);

export const REGISTERS: ReadonlyMap<string, RegInfo> = new Map([
  ...mk(["AX", "CX", "DX", "BX", "SP", "BP", "SI", "DI"], 16),
  ...mk(["AL", "CL", "DL", "BL", "AH", "CH", "DH", "BH"], 8),
  ...mk(["ES", "CS", "SS", "DS"], 16, true),
]);

/** Registers that exist on later x86 CPUs: rejected with a helpful message. */
export const LATER_CPU_REGISTERS = new Set([
  "EAX",
  "EBX",
  "ECX",
  "EDX",
  "ESP",
  "EBP",
  "ESI",
  "EDI",
  "FS",
  "GS",
  "CR0",
  "CR2",
  "CR3",
  "CR4",
  "RAX",
  "RBX",
  "RCX",
  "RDX",
  "RSP",
  "RBP",
  "RSI",
  "RDI",
]);

export function regInfo(name: string): RegInfo | undefined {
  return REGISTERS.get(name.toUpperCase());
}

export const SEG_PREFIX_BYTE: readonly number[] = [0x26, 0x2e, 0x36, 0x3e];

/** Register ids used in `AssembledProgram.entry.regs`. */
export const ENTRY_REG_IDS = [
  "AX",
  "BX",
  "CX",
  "DX",
  "SP",
  "BP",
  "SI",
  "DI",
  "CS",
  "DS",
  "ES",
  "SS",
  "IP",
  "FLAGS",
] as const;
