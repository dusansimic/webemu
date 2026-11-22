/// <reference types="node" />
/**
 * Runner for the SingleStepTests 8088 v2 suite (see tools/fetch-tests.ts). Loads per-opcode
 * `.json.gz` files, executes each test on {@link X86Cpu} and compares final registers
 * (flags masked by the suite's metadata) and RAM. Cycles and queue state are ignored.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { BasicBus, FlatMemory } from "@webemu/emu-core";
import { X86Cpu } from "./cpu";

/** `SST_UNDEFINED=1` switches to the optional `v2_undefined` set (`fetch-tests.ts --undefined`). */
export const SST_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../../..",
  process.env.SST_UNDEFINED ? ".cache/singlestep/8088-undefined" : ".cache/singlestep/8088",
);

interface SstState {
  regs: Record<string, number>;
  ram: [number, number][];
}

export interface SstTest {
  name: string;
  bytes: number[];
  initial: SstState;
  final: SstState;
  idx: number;
}

interface OpMeta {
  status?: string;
  "flags-mask"?: number;
  reg?: Record<string, OpMeta>;
}

export function sstAvailable(): boolean {
  return existsSync(join(SST_DIR, "metadata.json"));
}

/** Opcode file stems (`00`, `F6.7`, ...) present in the cache, sorted. */
export function sstFiles(): string[] {
  return readdirSync(SST_DIR)
    .filter((f) => f.endsWith(".json.gz"))
    .map((f) => f.slice(0, -".json.gz".length))
    .sort();
}

/** Top-level object separator: a closing brace in column 0 (works for LF and CRLF files). */
const SEP = Buffer.from("\n},");

/** Read the first `limit` tests of a file without parsing the whole (huge) JSON array. */
export function loadTests(stem: string, limit: number): SstTest[] {
  const buf = gunzipSync(readFileSync(join(SST_DIR, `${stem}.json.gz`)));
  if (limit === Number.POSITIVE_INFINITY) return JSON.parse(buf.toString("utf8")) as SstTest[];
  let pos = buf.indexOf("{");
  const parts: string[] = [];
  for (let i = 0; i < limit; i++) {
    const at = buf.indexOf(SEP, pos);
    if (at < 0) {
      parts.push(buf.toString("utf8", pos, buf.lastIndexOf("}") + 1));
      break;
    }
    parts.push(buf.toString("utf8", pos, at + 2));
    pos = buf.indexOf("{", at + 3);
  }
  return JSON.parse(`[${parts.join(",")}]`) as SstTest[];
}

let metadataCache: Record<string, OpMeta> | undefined;

/** Undefined-flag mask for a test file stem. 0xFFFF when every flag is defined. */
export function flagMask(stem: string): number {
  if (!metadataCache) {
    metadataCache = (
      JSON.parse(readFileSync(join(SST_DIR, "metadata.json"), "utf8")) as {
        opcodes: Record<string, OpMeta>;
      }
    ).opcodes;
  }
  const [op, reg] = stem.split(".") as [string, string | undefined];
  let m = metadataCache[op];
  if (m?.reg && reg !== undefined) m = m.reg[reg];
  return m?.["flags-mask"] ?? 0xffff;
}

const REG_IDS: [string, string][] = [
  ["ax", "AX"],
  ["bx", "BX"],
  ["cx", "CX"],
  ["dx", "DX"],
  ["sp", "SP"],
  ["bp", "BP"],
  ["si", "SI"],
  ["di", "DI"],
  ["cs", "CS"],
  ["ds", "DS"],
  ["es", "ES"],
  ["ss", "SS"],
  ["ip", "IP"],
  ["flags", "FLAGS"],
];

export interface FileResult {
  stem: string;
  total: number;
  failed: number;
  /** First few failure descriptions. */
  samples: string[];
}

const hex = (v: number, n = 4) => v.toString(16).toUpperCase().padStart(n, "0");

/** Reusable 1 MiB machine for running tests. */
export class SstRig {
  readonly mem = new FlatMemory(1 << 20);
  readonly bus = new BasicBus(this.mem, { endianness: "little", addressBits: 20 });
  readonly cpu = new X86Cpu(this.bus);
  private written: number[] = [];

  constructor() {
    this.bus.setWriteObserver((a) => this.written.push(a));
  }

  /** Run one test; returns a failure description or undefined on success. */
  run(t: SstTest, mask: number): string | undefined {
    const { mem, cpu } = this;
    this.written.length = 0;
    for (const [a, v] of t.initial.ram) mem.data[a] = v;
    const ir = t.initial.regs;
    for (const [k, id] of REG_IDS) cpu.setReg(id, BigInt(ir[k] ?? 0));
    cpu.step();
    let guard = 0;
    while (cpu.repPending && guard++ < 1 << 17) cpu.step();

    const diffs: string[] = [];
    const fr = t.final.regs;
    for (const [k, id] of REG_IDS) {
      const want = fr[k] ?? ir[k] ?? 0;
      let got = Number(cpu.getReg(id));
      let w = want;
      if (k === "flags") {
        // bits 1 and 12-15 are constant on the 8086; everything else is compared under the mask
        const m = mask & 0x0fd5;
        got &= m;
        w &= m;
      }
      if (got !== w) diffs.push(`${id} got ${hex(got)} want ${hex(w)}`);
    }
    const expected = new Map<number, number>();
    for (const [a, v] of t.initial.ram) expected.set(a, v);
    for (const [a, v] of t.final.ram) expected.set(a, v);
    for (const [a, v] of expected) {
      if (mem.data[a] !== v)
        diffs.push(`[${hex(a, 5)}] got ${hex(mem.data[a] ?? 0, 2)} want ${hex(v, 2)}`);
    }
    for (const a of this.written) {
      if (!expected.has(a) && mem.data[a] !== 0)
        diffs.push(`stray write [${hex(a, 5)}]=${hex(mem.data[a] ?? 0, 2)}`);
    }
    for (const [a] of t.initial.ram) mem.data[a] = 0;
    for (const [a] of t.final.ram) mem.data[a] = 0;
    for (const a of this.written) mem.data[a] = 0;
    if (diffs.length === 0) return undefined;
    const bytes = t.bytes.map((b) => hex(b, 2)).join(" ");
    return `#${t.idx} ${t.name} [${bytes}] ${diffs.slice(0, 6).join("; ")}`;
  }
}

export function runFile(rig: SstRig, stem: string, limit: number): FileResult {
  const tests = loadTests(stem, limit);
  const mask = flagMask(stem);
  const samples: string[] = [];
  let failed = 0;
  for (const t of tests) {
    const f = rig.run(t, mask);
    if (f) {
      failed++;
      if (samples.length < 5) samples.push(f);
    }
  }
  return { stem, total: tests.length, failed, samples };
}

/** Tests per file to run: first 500 by default, all with SST_ALL=1. */
export function sstLimit(): number {
  if (process.env.SST_ALL) return Number.POSITIVE_INFINITY;
  const n = Number(process.env.SST_LIMIT);
  return Number.isFinite(n) && n > 0 ? n : 500;
}
