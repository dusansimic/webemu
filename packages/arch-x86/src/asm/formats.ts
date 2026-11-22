/**
 * Output-format rules (COM / BIN / BOOT / EXE): where segments start and which register values the
 * program starts with. Everything is resolved at assemble time; `entry.pc` is linear.
 *
 * - COM  : CS=DS=ES=SS=loadSegment, IP=0100h (or END label / first byte if the code does not start
 *          at 100h), SP=FFFEh. The COM loader in the machine builds the PSP at loadSegment:0000.
 * - BIN  : CS=DS=ES=SS=loadSegment, IP = first emitted offset (0 unless ORG / `#LOAD_OFFSET=#`),
 *          SP=FFFEh; any `#REG=value#` header overrides.
 * - BOOT : loadSegment forced to 0, code at 0000:7C00, CS=DS=ES=SS=0, IP=7C00h, SP=7C00h (stack
 *          grows down below the loaded sector). Warns above 512 bytes.
 * - EXE  : the PSP lives at loadSegment, the first segment starts at loadSegment+10h. DS=ES=PSP,
 *          CS:IP from `END label`, SS:SP from the STACK segment (SP = its size).
 *          TODO(P7): MZ header + relocation table export; emulation does not need it because all
 *          segment values are resolved here.
 */

export type OutputFormat = "com" | "bin" | "boot" | "exe";

export interface SegSummary {
  name: string;
  base: number;
  maxOffset: number;
  stack: boolean;
}

export interface FormatInput {
  format: OutputFormat;
  loadSegment: number;
  loadOffset: number;
  headerRegs: Map<string, number>;
  segments: SegSummary[];
  first?: { seg: number; offset: number; file: string; line: number; col: number; endCol: number };
  orgSeen: boolean;
  totalBytes: number;
  endLoc?: { seg: number; off: number };
  startupLoc?: { seg: number; off: number };
}

export interface FormatWarning {
  message: string;
  file: string;
  line: number;
  col: number;
  endCol: number;
}

export interface FormatResult {
  entry: { pc: number; regs: Record<string, bigint> };
  warnings: FormatWarning[];
}

export const COM_ORG = 0x100;
export const BOOT_ORG = 0x7c00;

/** Segment value where code outside any SEGMENT lives. */
export function originSegment(format: OutputFormat, loadSegment: number): number {
  if (format === "boot") return 0;
  if (format === "exe") return (loadSegment + 0x10) & 0xffff;
  return loadSegment;
}

/** Offset the implicit segment starts at before any ORG. */
export function originOffset(format: OutputFormat, loadOffset: number): number {
  if (format === "boot") return BOOT_ORG;
  if (format === "bin") return loadOffset;
  return 0;
}

export function resolveFormat(inp: FormatInput): FormatResult {
  const warnings: FormatWarning[] = [];
  const at = inp.first ?? { file: "", line: 1, col: 0, endCol: 0 };
  const warn = (message: string) =>
    warnings.push({ message, file: at.file, line: at.line, col: at.col, endCol: at.endCol });
  const loc = inp.endLoc ?? inp.startupLoc;
  const regs: Record<string, bigint> = {};
  const set = (id: string, v: number) => {
    regs[id] = BigInt(v & 0xffff);
  };
  const ls = inp.loadSegment;
  let cs = ls;
  let ip = 0;
  let sp = 0xfffe;
  let ds = ls;
  let es = ls;
  let ss = ls;
  switch (inp.format) {
    case "com":
      ip = loc ? loc.off : inp.first ? inp.first.offset : COM_ORG;
      if (loc) cs = loc.seg;
      if (inp.first && inp.first.offset !== COM_ORG) {
        warn(
          inp.orgSeen
            ? `COM program code starts at offset ${hex(inp.first.offset)}; COM programs are loaded at 0100h`
            : 'COM program has no "ORG 100h": addresses start at 0000h but DOS loads COM files at 0100h. Add "ORG 100h" before the first instruction',
        );
      }
      break;
    case "bin":
      ip = loc ? loc.off : inp.first ? inp.first.offset : inp.loadOffset;
      if (loc) cs = loc.seg;
      break;
    case "boot":
      cs = ds = es = ss = 0;
      ip = loc ? loc.off : BOOT_ORG;
      if (loc) cs = loc.seg;
      sp = BOOT_ORG;
      if (inp.first && inp.first.offset !== BOOT_ORG)
        warn(
          `boot sector code starts at offset ${hex(inp.first.offset)}; the BIOS loads it at 0000:7C00`,
        );
      if (inp.totalBytes > 512)
        warn(`boot sector is ${inp.totalBytes} bytes; the BIOS loads only 512 bytes`);
      break;
    case "exe": {
      ds = es = ls;
      if (loc) {
        cs = loc.seg;
        ip = loc.off;
      } else if (inp.first) {
        cs = inp.first.seg;
        ip = inp.first.offset;
        warn('EXE program has no "END label": execution starts at the first byte emitted');
      }
      const stack = inp.segments.find((s) => s.stack);
      if (stack) {
        ss = stack.base;
        sp = stack.maxOffset >= 0x10000 ? 0 : stack.maxOffset;
      } else {
        ss = ls;
        sp = 0xfffe;
        warn("EXE program has no STACK segment: using SS=PSP segment, SP=FFFEh");
      }
      break;
    }
  }
  set("CS", cs);
  set("DS", ds);
  set("ES", es);
  set("SS", ss);
  set("IP", ip);
  set("SP", sp);
  for (const [k, v] of inp.headerRegs) set(k, v);
  const pc = (((regs.CS as bigint) << 4n) + (regs.IP as bigint)) & 0xfffffn;
  return { entry: { pc: Number(pc), regs }, warnings };
}

const hex = (n: number) => `${n.toString(16).toUpperCase().padStart(4, "0")}h`;
