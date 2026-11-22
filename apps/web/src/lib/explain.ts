import type { ArchPlugin, DecodedInstr, FlagDesc, Snapshot } from "@webemu/emu-core";
import { formatValue, maskBits } from "@webemu/emu-core";
import { aliasesOf, byteSplit, regDesc, regValue } from "@/lib/registers";

/** Arch-agnostic meaning of a status flag, derived from its name / description. */
export type FlagRole = "carry" | "zero" | "sign" | "overflow" | "parity" | "aux";

const ROLE_PATTERNS: [FlagRole, RegExp][] = [
  // order matters: "auxiliary carry" / "half carry" must win over plain "carry"
  ["aux", /auxiliary|half[- ]?carry|\baux\b/],
  ["carry", /\bcarry\b|\bborrow\b/],
  ["zero", /\bzero\b/],
  ["sign", /\bsign\b|\bnegative\b/],
  ["overflow", /\boverflow\b/],
  ["parity", /\bparity\b/],
];

/** Role of a flag: its name is matched first (short and precise), then its description. */
export function flagRole(f: FlagDesc): FlagRole | undefined {
  for (const text of [f.name, f.description]) {
    const t = text.toLowerCase();
    for (const [role, re] of ROLE_PATTERNS) if (re.test(t)) return role;
  }
  return undefined;
}

export interface RegChange {
  id: string;
  name: string;
  bits: number;
  before: string;
  after: string;
  changed: boolean;
  /** Changed 8-bit halves (aliases), shown next to the parent. */
  parts: { id: string; name: string; before: string; after: string }[];
}

export interface FlagChange {
  flag: FlagDesc;
  before: number;
  after: number;
  role: FlagRole | undefined;
  reason: string;
}

export interface Explanation {
  /** Registers named by the instruction's operands plus every changed register. */
  regs: RegChange[];
  flags: FlagChange[];
  /** Register the flags were (heuristically) computed from, e.g. `AX`. */
  resultReg?: string;
}

const hex = (v: bigint | undefined, bits: number) =>
  v === undefined ? "·".repeat(Math.ceil(bits / 4)) : formatValue(v, bits, "hex");

/** Numeric and character literals of every supported dialect (`$1F`, `0x1F`, `1Fh`, `%101`, `42`, `'A'`). */
const LITERALS = new RegExp(
  [
    `'[^']*'`,
    `"[^"]*"`,
    `\\$[0-9a-f]+`,
    `%[01]+`,
    `(?<![\\w$])0x[0-9a-f]+`,
    `(?<![\\w$])[0-9][0-9a-f]*h(?![\\w$])`,
    `(?<![\\w$])[0-9]+(?![\\w$])`,
  ].join("|"),
  "gi",
);

/** Operand text with literals blanked out, so `$0A` or `0Ah` never look like registers. */
export function stripLiterals(operands: string): string {
  return operands.replace(LITERALS, " ");
}

/** Registers (ids and aliases) whose name appears as a whole word in the operand text. */
export function operandRegisters(arch: ArchPlugin, operands: string): string[] {
  const words = new Set(
    stripLiterals(operands)
      .toLowerCase()
      .match(/[a-z_][a-z0-9_]*/g) ?? [],
  );
  return arch.registers
    .filter((r) => words.has(r.id.toLowerCase()) || words.has(r.name.toLowerCase()))
    .map((r) => r.id);
}

const RESULT_GROUPS = ["gp", "index", "pointer", "other"] as const;

/**
 * The register (or 8-bit half of it) that most likely holds the last result: the first changed
 * general-purpose register, narrowed to the half that actually changed.
 */
export function pickResult(
  arch: ArchPlugin,
  before: Snapshot,
  after: Snapshot,
): { id: string; bits: number; value: bigint } | undefined {
  const flagRegs = new Set(arch.flags.map((f) => f.register));
  const candidates = after.changedRegs
    .map((id) => regDesc(arch, id))
    .filter((d): d is NonNullable<typeof d> => !!d)
    .filter((d) => d.id !== arch.pcRegister && !flagRegs.has(d.id))
    .filter((d) => (RESULT_GROUPS as readonly string[]).includes(d.group));
  candidates.sort(
    (a, b) =>
      RESULT_GROUPS.indexOf(a.group as (typeof RESULT_GROUPS)[number]) -
      RESULT_GROUPS.indexOf(b.group as (typeof RESULT_GROUPS)[number]),
  );
  const top = candidates[0];
  if (!top) return undefined;
  let id = top.id;
  let bits = top.bits;
  const split = byteSplit(arch, top.id);
  if (split) {
    const [hi, lo] = split;
    const hiNow = regValue(arch, after.regs, hi.id);
    const loNow = regValue(arch, after.regs, lo.id);
    const hiChanged = hiNow !== regValue(arch, before.regs, hi.id);
    const loChanged = loNow !== regValue(arch, before.regs, lo.id);
    if (hiChanged && !loChanged) ({ id, bits } = hi);
    else if (loChanged && !hiChanged) ({ id, bits } = lo);
  }
  const value = regValue(arch, after.regs, id);
  return value === undefined ? undefined : { id, bits, value: maskBits(value, bits) };
}

const popcount = (v: bigint): number => {
  let n = 0;
  for (let x = v; x > 0n; x >>= 1n) if (x & 1n) n++;
  return n;
};

/** Plain-language reason a flag took `after` given the (heuristic) result value. */
export function explainFlag(
  f: FlagDesc,
  role: FlagRole | undefined,
  after: number,
  result: { id: string; bits: number; value: bigint } | undefined,
): string {
  const on = after === 1;
  const verb = on ? "set" : "cleared";
  if (role && result) {
    const text = formatValue(result.value, result.bits, "hex");
    const label = `${result.id} = ${text}h`;
    if (role === "zero") {
      return result.value === 0n
        ? `result ${label} is zero → ${f.id} ${verb}`
        : `result ${label} is not zero → ${f.id} ${verb}`;
    }
    if (role === "sign") {
      const top = (result.value >> BigInt(result.bits - 1)) & 1n;
      return `top bit of result ${label} is ${top} → ${f.id} ${verb}`;
    }
    if (role === "parity") {
      const low = result.value & 0xffn;
      const n = popcount(low);
      return `low byte ${formatValue(low, 8, "hex")}h has ${n} one bit${n === 1 ? "" : "s"} (${
        n % 2 === 0 ? "even" : "odd"
      }) → ${f.id} ${verb}`;
    }
  }
  if (role === "zero" || role === "sign" || role === "parity") {
    return `${f.id} ${verb}: ${f.description} (result not stored in a register, e.g. compare/test)`;
  }
  if (role === "carry" || role === "overflow" || role === "aux") {
    return `${f.id} ${verb}: ${f.description}`;
  }
  return `${f.id} ${verb}`;
}

/**
 * Diff of two consecutive snapshots: registers named by the operands + every changed register
 * (with changed 8-bit halves) and every flag that flipped, each with a short reason.
 */
export function explainStep(
  arch: ArchPlugin,
  before: Snapshot,
  after: Snapshot,
  instr: DecodedInstr | undefined,
): Explanation {
  const ids: string[] = [];
  const add = (id: string) => {
    if (!ids.includes(id)) ids.push(id);
  };
  const flagRegs = new Set(arch.flags.map((f) => f.register));
  if (instr) {
    for (const id of operandRegisters(arch, instr.operands)) {
      // operands may name an alias (AL): show it under its parent
      const parent = regDesc(arch, id)?.aliasOf?.parent;
      add(parent ?? id);
    }
  }
  for (const id of after.changedRegs) {
    const parent = regDesc(arch, id)?.aliasOf?.parent;
    add(parent ?? id);
  }

  const regs: RegChange[] = [];
  for (const id of ids) {
    const d = regDesc(arch, id);
    if (!d || flagRegs.has(id)) continue;
    const b = regValue(arch, before.regs, id);
    const a = regValue(arch, after.regs, id);
    const parts = aliasesOf(arch, id)
      .filter((al) => al.bits < d.bits)
      .map((al) => ({
        id: al.id,
        name: al.name,
        b: regValue(arch, before.regs, al.id),
        a: regValue(arch, after.regs, al.id),
        bits: al.bits,
      }))
      .filter((p) => p.b !== p.a)
      .map((p) => ({
        id: p.id,
        name: p.name,
        before: hex(p.b, p.bits),
        after: hex(p.a, p.bits),
      }));
    regs.push({
      id,
      name: d.name,
      bits: d.bits,
      before: hex(b, d.bits),
      after: hex(a, d.bits),
      changed: b !== a,
      parts,
    });
  }

  const result = pickResult(arch, before, after);
  const flags: FlagChange[] = [];
  for (const f of [...arch.flags].sort((x, y) => y.bit - x.bit)) {
    const bv = regValue(arch, before.regs, f.register);
    const av = regValue(arch, after.regs, f.register);
    if (bv === undefined || av === undefined) continue;
    const b = Number((bv >> BigInt(f.bit)) & 1n);
    const a = Number((av >> BigInt(f.bit)) & 1n);
    if (a === b) continue;
    const role = flagRole(f);
    flags.push({ flag: f, before: b, after: a, role, reason: explainFlag(f, role, a, result) });
  }
  return { regs, flags, resultReg: result?.id };
}
