/**
 * 8086 opcode tables (256 primary entries + group tables), shared by the CPU and the
 * disassembler. The table is the single source of truth for: which opcodes carry a ModRM
 * byte, how many immediate bytes follow, mnemonic, operand shapes and control-flow class.
 *
 * Undocumented 8086/8088 forms that the SingleStepTests suite exercises are listed with the
 * mnemonic the hardware effectively executes (60-6F -> Jcc, C0/C1/C8/C9 -> RET/RETF, ...).
 */
import type { InstrFlow } from "@webemu/emu-core";

/** Operand shapes (Intel manual notation). */
export const K = {
  None: 0,
  Eb: 1, // ModRM r/m, byte
  Ev: 2, // ModRM r/m, word
  Gb: 3, // ModRM reg, byte
  Gv: 4, // ModRM reg, word
  Sw: 5, // ModRM reg, segment register
  Ib: 6, // imm8
  Ibs: 7, // imm8 sign-extended to word
  Iw: 8, // imm16
  Jb: 9, // rel8
  Jw: 10, // rel16
  Ap: 11, // far pointer (offset imm, segment imm2)
  Ob: 12, // moffs byte
  Ov: 13, // moffs word
  M: 14, // ModRM memory only (LEA), no size
  Ed: 15, // ModRM memory, dword (far pointer)
  Rb: 16, // byte register in opcode bits 0-2
  Rv: 17, // word register in opcode bits 0-2
  Rs: 18, // segment register in opcode bits 3-4
  AL: 19,
  AX: 20,
  CL: 21,
  DX: 22,
  One: 23, // literal 1
  Esc: 24, // ESC coprocessor opcode (modrm.reg + opcode low bits)
} as const;
export type Kind = (typeof K)[keyof typeof K];

/** How the immediate/displacement after ModRM is laid out. */
export const IMM = {
  None: 0,
  B: 1,
  BS: 2,
  W: 3,
  RelB: 4,
  RelW: 5,
  Far: 6,
  Moffs: 7,
} as const;

export interface OpInfo {
  mnemonic: string;
  ops: readonly Kind[];
  /** True if a ModRM byte follows the opcode. */
  modrm: boolean;
  imm: number;
  flow: InstrFlow;
  /** Direct near/far branch whose target can be computed from the immediate. */
  branch: boolean;
  /** String instruction (REP applies). */
  str: boolean;
  /** 0: no, 1: REP-or-REPE (CMPS/SCAS use REPE), only meaningful when `str`. */
  cmp: boolean;
}

const KIND_BY_NAME: Record<string, Kind> = {
  Eb: K.Eb,
  Ev: K.Ev,
  Gb: K.Gb,
  Gv: K.Gv,
  Sw: K.Sw,
  Ib: K.Ib,
  Ibs: K.Ibs,
  Iw: K.Iw,
  Jb: K.Jb,
  Jw: K.Jw,
  Ap: K.Ap,
  Ob: K.Ob,
  Ov: K.Ov,
  M: K.M,
  Ed: K.Ed,
  Rb: K.Rb,
  Rv: K.Rv,
  Rs: K.Rs,
  AL: K.AL,
  AX: K.AX,
  CL: K.CL,
  DX: K.DX,
  "1": K.One,
  Esc: K.Esc,
};

const MODRM_KINDS = new Set<Kind>([K.Eb, K.Ev, K.Gb, K.Gv, K.Sw, K.M, K.Ed, K.Esc]);

function immOf(ops: readonly Kind[]): number {
  for (const k of ops) {
    switch (k) {
      case K.Ib:
        return IMM.B;
      case K.Ibs:
        return IMM.BS;
      case K.Iw:
        return IMM.W;
      case K.Jb:
        return IMM.RelB;
      case K.Jw:
        return IMM.RelW;
      case K.Ap:
        return IMM.Far;
      case K.Ob:
      case K.Ov:
        return IMM.Moffs;
    }
  }
  return IMM.None;
}

function mk(spec: string, flow: InstrFlow = "next"): OpInfo {
  const sp = spec.indexOf(" ");
  const mnemonic = sp < 0 ? spec : spec.slice(0, sp);
  const ops =
    sp < 0
      ? []
      : spec
          .slice(sp + 1)
          .split(",")
          .map((s) => {
            const k = KIND_BY_NAME[s.trim()];
            if (k === undefined) throw new Error(`bad operand kind ${s} in ${spec}`);
            return k;
          });
  const str = /^(MOVS|CMPS|STOS|LODS|SCAS)[BW]$/.test(mnemonic);
  return {
    mnemonic,
    ops,
    modrm: ops.some((k) => MODRM_KINDS.has(k)),
    imm: immOf(ops),
    flow,
    branch: ops.includes(K.Jb) || ops.includes(K.Jw) || ops.includes(K.Ap),
    str,
    cmp: mnemonic.startsWith("CMPS") || mnemonic.startsWith("SCAS"),
  };
}

const ALU = ["ADD", "OR", "ADC", "SBB", "AND", "SUB", "XOR", "CMP"] as const;
const SHIFT = ["ROL", "ROR", "RCL", "RCR", "SHL", "SHR", "SETMO", "SAR"] as const;
const JCC = [
  "JO",
  "JNO",
  "JB",
  "JNB",
  "JZ",
  "JNZ",
  "JBE",
  "JA",
  "JS",
  "JNS",
  "JP",
  "JNP",
  "JL",
  "JGE",
  "JLE",
  "JG",
] as const;

const prim: OpInfo[] = new Array(256);
const groups = new Map<number, OpInfo[]>();

// ALU block 00-3F
for (let i = 0; i < 8; i++) {
  const m = ALU[i] as string;
  const b = i << 3;
  prim[b] = mk(`${m} Eb,Gb`);
  prim[b + 1] = mk(`${m} Ev,Gv`);
  prim[b + 2] = mk(`${m} Gb,Eb`);
  prim[b + 3] = mk(`${m} Gv,Ev`);
  prim[b + 4] = mk(`${m} AL,Ib`);
  prim[b + 5] = mk(`${m} AX,Iw`);
}
for (const [op, spec] of [
  [0x06, "PUSH Rs"],
  [0x07, "POP Rs"],
  [0x0e, "PUSH Rs"],
  [0x0f, "POP Rs"], // undocumented: POP CS
  [0x16, "PUSH Rs"],
  [0x17, "POP Rs"],
  [0x1e, "PUSH Rs"],
  [0x1f, "POP Rs"],
  [0x26, "ES:"],
  [0x2e, "CS:"],
  [0x36, "SS:"],
  [0x3e, "DS:"],
  [0x27, "DAA"],
  [0x2f, "DAS"],
  [0x37, "AAA"],
  [0x3f, "AAS"],
] as [number, string][])
  prim[op] = mk(spec);

for (let i = 0; i < 8; i++) {
  prim[0x40 + i] = mk("INC Rv");
  prim[0x48 + i] = mk("DEC Rv");
  prim[0x50 + i] = mk("PUSH Rv");
  prim[0x58 + i] = mk("POP Rv");
  prim[0xb0 + i] = mk("MOV Rb,Ib");
  prim[0xb8 + i] = mk("MOV Rv,Iw");
}
for (let i = 0; i < 16; i++) {
  prim[0x60 + i] = mk(`${JCC[i]} Jb`, "cjump"); // undocumented aliases
  prim[0x70 + i] = mk(`${JCC[i]} Jb`, "cjump");
}

prim[0x84] = mk("TEST Eb,Gb");
prim[0x85] = mk("TEST Ev,Gv");
prim[0x86] = mk("XCHG Eb,Gb");
prim[0x87] = mk("XCHG Ev,Gv");
prim[0x88] = mk("MOV Eb,Gb");
prim[0x89] = mk("MOV Ev,Gv");
prim[0x8a] = mk("MOV Gb,Eb");
prim[0x8b] = mk("MOV Gv,Ev");
prim[0x8c] = mk("MOV Ev,Sw");
prim[0x8d] = mk("LEA Gv,M");
prim[0x8e] = mk("MOV Sw,Ev");
prim[0x8f] = mk("POP Ev");
prim[0x90] = mk("NOP");
for (let i = 1; i < 8; i++) prim[0x90 + i] = mk("XCHG AX,Rv");
prim[0x98] = mk("CBW");
prim[0x99] = mk("CWD");
prim[0x9a] = mk("CALL Ap", "call");
prim[0x9b] = mk("WAIT");
prim[0x9c] = mk("PUSHF");
prim[0x9d] = mk("POPF");
prim[0x9e] = mk("SAHF");
prim[0x9f] = mk("LAHF");
prim[0xa0] = mk("MOV AL,Ob");
prim[0xa1] = mk("MOV AX,Ov");
prim[0xa2] = mk("MOV Ob,AL");
prim[0xa3] = mk("MOV Ov,AX");
prim[0xa4] = mk("MOVSB");
prim[0xa5] = mk("MOVSW");
prim[0xa6] = mk("CMPSB");
prim[0xa7] = mk("CMPSW");
prim[0xa8] = mk("TEST AL,Ib");
prim[0xa9] = mk("TEST AX,Iw");
prim[0xaa] = mk("STOSB");
prim[0xab] = mk("STOSW");
prim[0xac] = mk("LODSB");
prim[0xad] = mk("LODSW");
prim[0xae] = mk("SCASB");
prim[0xaf] = mk("SCASW");
prim[0xc0] = mk("RET Iw", "ret"); // undocumented alias of C2
prim[0xc1] = mk("RET", "ret"); // alias of C3
prim[0xc2] = mk("RET Iw", "ret");
prim[0xc3] = mk("RET", "ret");
prim[0xc4] = mk("LES Gv,M");
prim[0xc5] = mk("LDS Gv,M");
prim[0xc6] = mk("MOV Eb,Ib");
prim[0xc7] = mk("MOV Ev,Iw");
prim[0xc8] = mk("RETF Iw", "ret"); // alias of CA
prim[0xc9] = mk("RETF", "ret"); // alias of CB
prim[0xca] = mk("RETF Iw", "ret");
prim[0xcb] = mk("RETF", "ret");
prim[0xcc] = mk("INT3", "int");
prim[0xcd] = mk("INT Ib", "int");
prim[0xce] = mk("INTO", "int");
prim[0xcf] = mk("IRET", "iret");
prim[0xd4] = mk("AAM Ib");
prim[0xd5] = mk("AAD Ib");
prim[0xd6] = mk("SALC");
prim[0xd7] = mk("XLAT");
for (let i = 0xd8; i <= 0xdf; i++) prim[i] = mk("ESC Esc");
prim[0xe0] = mk("LOOPNE Jb", "cjump");
prim[0xe1] = mk("LOOPE Jb", "cjump");
prim[0xe2] = mk("LOOP Jb", "cjump");
prim[0xe3] = mk("JCXZ Jb", "cjump");
prim[0xe4] = mk("IN AL,Ib");
prim[0xe5] = mk("IN AX,Ib");
prim[0xe6] = mk("OUT Ib,AL");
prim[0xe7] = mk("OUT Ib,AX");
prim[0xe8] = mk("CALL Jw", "call");
prim[0xe9] = mk("JMP Jw", "jump");
prim[0xea] = mk("JMP Ap", "jump");
prim[0xeb] = mk("JMP Jb", "jump");
prim[0xec] = mk("IN AL,DX");
prim[0xed] = mk("IN AX,DX");
prim[0xee] = mk("OUT DX,AL");
prim[0xef] = mk("OUT DX,AX");
prim[0xf0] = mk("LOCK");
prim[0xf1] = mk("LOCK"); // alias
prim[0xf2] = mk("REPNE");
prim[0xf3] = mk("REP");
prim[0xf4] = mk("HLT", "halt");
prim[0xf5] = mk("CMC");
prim[0xf8] = mk("CLC");
prim[0xf9] = mk("STC");
prim[0xfa] = mk("CLI");
prim[0xfb] = mk("STI");
prim[0xfc] = mk("CLD");
prim[0xfd] = mk("STD");

// groups (entry 0 of `prim` stays a placeholder; resolved by reg field)
groups.set(
  0x80,
  ALU.map((m) => mk(`${m} Eb,Ib`)),
);
groups.set(
  0x81,
  ALU.map((m) => mk(`${m} Ev,Iw`)),
);
groups.set(
  0x82,
  ALU.map((m) => mk(`${m} Eb,Ib`)),
);
groups.set(
  0x83,
  ALU.map((m) => mk(`${m} Ev,Ibs`)),
);
groups.set(
  0xd0,
  SHIFT.map((m) => mk(`${m} Eb,1`)),
);
groups.set(
  0xd1,
  SHIFT.map((m) => mk(`${m} Ev,1`)),
);
groups.set(
  0xd2,
  SHIFT.map((m) => mk(`${m} Eb,CL`)),
);
groups.set(
  0xd3,
  SHIFT.map((m) => mk(`${m} Ev,CL`)),
);
const G3 = ["TEST", "TEST", "NOT", "NEG", "MUL", "IMUL", "DIV", "IDIV"];
groups.set(
  0xf6,
  G3.map((m, i) => mk(i < 2 ? `${m} Eb,Ib` : `${m} Eb`)),
);
groups.set(
  0xf7,
  G3.map((m, i) => mk(i < 2 ? `${m} Ev,Iw` : `${m} Ev`)),
);
const G5 = [
  mk("INC Ev"),
  mk("DEC Ev"),
  mk("CALL Ev", "call"),
  mk("CALL Ed", "call"),
  mk("JMP Ev", "jump"),
  mk("JMP Ed", "jump"),
  mk("PUSH Ev"),
  mk("PUSH Ev"), // alias of /6
];
groups.set(0xff, G5);
// FE /0,/1 are byte INC/DEC; /2-/7 behave like FF /2-/7 on the 8086 (undefined in the suite)
groups.set(0xfe, [mk("INC Eb"), mk("DEC Eb"), ...G5.slice(2)]);

/** Flat table indexed by `(opcode << 3) | modrm.reg` (non-group opcodes repeat the entry). */
export const INFO: readonly OpInfo[] = (() => {
  const out: OpInfo[] = new Array(2048);
  for (let op = 0; op < 256; op++) {
    const g = groups.get(op);
    for (let reg = 0; reg < 8; reg++) {
      const info = g ? g[reg] : prim[op];
      if (!info) throw new Error(`opcode table hole at ${op.toString(16)}`);
      out[(op << 3) | reg] = info;
    }
  }
  return out;
})();

/** Opcodes that are instruction prefixes. */
export const IS_PREFIX: readonly boolean[] = Array.from(
  { length: 256 },
  (_, i) => i === 0x26 || i === 0x2e || i === 0x36 || i === 0x3e || (i >= 0xf0 && i <= 0xf3),
);

/** Mnemonics of the primary 70-7F style conditions, index = condition code. */
export const CONDITION_NAMES = JCC;
