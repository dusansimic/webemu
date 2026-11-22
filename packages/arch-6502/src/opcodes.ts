/** NMOS 6502 documented opcode table, shared by the CPU, disassembler and assembler. */

export type Mode =
  | "imp" // implied
  | "acc" // accumulator
  | "imm" // #$nn
  | "zp" // $nn
  | "zpx" // $nn,X
  | "zpy" // $nn,Y
  | "abs" // $nnnn
  | "abx" // $nnnn,X
  | "aby" // $nnnn,Y
  | "ind" // ($nnnn)
  | "izx" // ($nn,X)
  | "izy" // ($nn),Y
  | "rel"; // branch target

/** Instruction length in bytes (opcode included) per addressing mode. BRK is special-cased (2). */
export const MODE_LEN: Record<Mode, number> = {
  imp: 1,
  acc: 1,
  imm: 2,
  zp: 2,
  zpx: 2,
  zpy: 2,
  abs: 3,
  abx: 3,
  aby: 3,
  ind: 3,
  izx: 2,
  izy: 2,
  rel: 2,
};

type Table = Record<string, Partial<Record<Mode, number>>>;

/** mnemonic -> addressing mode -> opcode. */
export const OPCODES: Table = {
  ADC: { imm: 0x69, zp: 0x65, zpx: 0x75, abs: 0x6d, abx: 0x7d, aby: 0x79, izx: 0x61, izy: 0x71 },
  AND: { imm: 0x29, zp: 0x25, zpx: 0x35, abs: 0x2d, abx: 0x3d, aby: 0x39, izx: 0x21, izy: 0x31 },
  ASL: { acc: 0x0a, zp: 0x06, zpx: 0x16, abs: 0x0e, abx: 0x1e },
  BCC: { rel: 0x90 },
  BCS: { rel: 0xb0 },
  BEQ: { rel: 0xf0 },
  BIT: { zp: 0x24, abs: 0x2c },
  BMI: { rel: 0x30 },
  BNE: { rel: 0xd0 },
  BPL: { rel: 0x10 },
  BRK: { imp: 0x00 },
  BVC: { rel: 0x50 },
  BVS: { rel: 0x70 },
  CLC: { imp: 0x18 },
  CLD: { imp: 0xd8 },
  CLI: { imp: 0x58 },
  CLV: { imp: 0xb8 },
  CMP: { imm: 0xc9, zp: 0xc5, zpx: 0xd5, abs: 0xcd, abx: 0xdd, aby: 0xd9, izx: 0xc1, izy: 0xd1 },
  CPX: { imm: 0xe0, zp: 0xe4, abs: 0xec },
  CPY: { imm: 0xc0, zp: 0xc4, abs: 0xcc },
  DEC: { zp: 0xc6, zpx: 0xd6, abs: 0xce, abx: 0xde },
  DEX: { imp: 0xca },
  DEY: { imp: 0x88 },
  EOR: { imm: 0x49, zp: 0x45, zpx: 0x55, abs: 0x4d, abx: 0x5d, aby: 0x59, izx: 0x41, izy: 0x51 },
  INC: { zp: 0xe6, zpx: 0xf6, abs: 0xee, abx: 0xfe },
  INX: { imp: 0xe8 },
  INY: { imp: 0xc8 },
  JMP: { abs: 0x4c, ind: 0x6c },
  JSR: { abs: 0x20 },
  LDA: { imm: 0xa9, zp: 0xa5, zpx: 0xb5, abs: 0xad, abx: 0xbd, aby: 0xb9, izx: 0xa1, izy: 0xb1 },
  LDX: { imm: 0xa2, zp: 0xa6, zpy: 0xb6, abs: 0xae, aby: 0xbe },
  LDY: { imm: 0xa0, zp: 0xa4, zpx: 0xb4, abs: 0xac, abx: 0xbc },
  LSR: { acc: 0x4a, zp: 0x46, zpx: 0x56, abs: 0x4e, abx: 0x5e },
  NOP: { imp: 0xea },
  ORA: { imm: 0x09, zp: 0x05, zpx: 0x15, abs: 0x0d, abx: 0x1d, aby: 0x19, izx: 0x01, izy: 0x11 },
  PHA: { imp: 0x48 },
  PHP: { imp: 0x08 },
  PLA: { imp: 0x68 },
  PLP: { imp: 0x28 },
  ROL: { acc: 0x2a, zp: 0x26, zpx: 0x36, abs: 0x2e, abx: 0x3e },
  ROR: { acc: 0x6a, zp: 0x66, zpx: 0x76, abs: 0x6e, abx: 0x7e },
  RTI: { imp: 0x40 },
  RTS: { imp: 0x60 },
  SBC: { imm: 0xe9, zp: 0xe5, zpx: 0xf5, abs: 0xed, abx: 0xfd, aby: 0xf9, izx: 0xe1, izy: 0xf1 },
  SEC: { imp: 0x38 },
  SED: { imp: 0xf8 },
  SEI: { imp: 0x78 },
  STA: { zp: 0x85, zpx: 0x95, abs: 0x8d, abx: 0x9d, aby: 0x99, izx: 0x81, izy: 0x91 },
  STX: { zp: 0x86, zpy: 0x96, abs: 0x8e },
  STY: { zp: 0x84, zpx: 0x94, abs: 0x8c },
  TAX: { imp: 0xaa },
  TAY: { imp: 0xa8 },
  TSX: { imp: 0xba },
  TXA: { imp: 0x8a },
  TXS: { imp: 0x9a },
  TYA: { imp: 0x98 },
};

export const MNEMONICS: string[] = Object.keys(OPCODES);

/** Numeric mnemonic ids (index into {@link MNEMONICS}); the CPU dispatches on these. */
export const MN: Record<string, number> = Object.fromEntries(MNEMONICS.map((m, i) => [m, i]));

export const BRANCHES = new Set(["BCC", "BCS", "BEQ", "BMI", "BNE", "BPL", "BVC", "BVS"]);

/** Opcode -> mnemonic id (`-1`: undocumented). */
export const OP_MNEMONIC = new Int8Array(256).fill(-1);
/** Opcode -> addressing mode index into {@link MODES}. */
export const OP_MODE = new Uint8Array(256);
export const MODES: Mode[] = [
  "imp",
  "acc",
  "imm",
  "zp",
  "zpx",
  "zpy",
  "abs",
  "abx",
  "aby",
  "ind",
  "izx",
  "izy",
  "rel",
];
export const MODE_INDEX: Record<Mode, number> = Object.fromEntries(
  MODES.map((m, i) => [m, i]),
) as Record<Mode, number>;
/** Opcode -> instruction length (`0`: undocumented). BRK counts 2 (opcode + padding byte). */
export const OP_LEN = new Uint8Array(256);

for (const [mn, modes] of Object.entries(OPCODES)) {
  for (const [mode, op] of Object.entries(modes) as [Mode, number][]) {
    OP_MNEMONIC[op] = MN[mn] as number;
    OP_MODE[op] = MODE_INDEX[mode];
    OP_LEN[op] = mn === "BRK" ? 2 : MODE_LEN[mode];
  }
}

/** Opcode -> mnemonic text (undefined: undocumented). */
export function mnemonicOf(op: number): string | undefined {
  const i = OP_MNEMONIC[op] as number;
  return i < 0 ? undefined : MNEMONICS[i];
}
