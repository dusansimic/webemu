import { x86Arch } from "@webemu/arch-x86";
import type { AssembledProgram, KeyInput, StepResult } from "@webemu/emu-core";
import { PcDosMachine, type PcDosViews } from "./machine";

export function assemble(source: string): AssembledProgram {
  const dialect = x86Arch.dialects[0];
  if (!dialect) throw new Error("no dialect");
  return dialect.assemble({ files: { "main.asm": source }, entry: "main.asm" });
}

export const errorsOf = (p: AssembledProgram) =>
  p.diagnostics.filter((d) => d.severity === "error");

/** Wrap instructions into a COM program. */
export function com(body: string, data = ""): string {
  return `#MAKE_COM#\nORG 100h\n${body}\n${data}\n`;
}

export function newMachine(fixedNow?: Date): PcDosMachine {
  return new PcDosMachine(x86Arch, fixedNow ? { now: () => fixedNow } : {});
}

export function loadSource(source: string, now?: Date): PcDosMachine {
  const p = assemble(source);
  const errs = errorsOf(p);
  if (errs.length) throw new Error(errs.map((e) => `${e.line}: ${e.message}`).join("\n"));
  const m = newMachine(now);
  m.load(p);
  return m;
}

export function key(ch: string): KeyInput {
  const named: Record<string, [number, number]> = {
    "\r": [13, 0x1c],
    "\b": [8, 0x0e],
    "\x1b": [27, 0x01],
  };
  const n = named[ch];
  return {
    key: ch,
    code: "",
    ascii: n ? n[0] : ch.charCodeAt(0),
    scan: n ? n[1] : 0,
    shift: false,
    ctrl: false,
    alt: false,
  };
}

export interface RunResult {
  last: StepResult;
  steps: number;
  waits: number;
}

/**
 * Run until halt. Whenever the machine waits for input the next character of `keys` is typed;
 * running out of keys (or `maxSteps`) ends the run.
 */
export function run(m: PcDosMachine, keys = "", maxSteps = 2_000_000): RunResult {
  let i = 0;
  let waits = 0;
  let last: StepResult = { kind: "ok" };
  let steps = 0;
  for (; steps < maxSteps; steps++) {
    last = m.step();
    if (last.kind === "wait-input") {
      waits++;
      if (i >= keys.length) break;
      m.input(key(keys[i++] as string));
      continue;
    }
    if (last.kind !== "ok") break;
  }
  return { last, steps, waits };
}

/** Screen rows (right-trimmed) of the active page. */
export function screenRows(m: PcDosMachine): string[] {
  const { cells, cols, rows } = (m.getViews() as PcDosViews).screen;
  const out: string[] = [];
  for (let r = 0; r < rows; r++) {
    let line = "";
    for (let c = 0; c < cols; c++) line += String.fromCharCode(cells[(r * cols + c) * 2] as number);
    out.push(line.trimEnd());
  }
  return out;
}

/** Screen text without trailing blank rows. */
export function screenText(m: PcDosMachine): string {
  const rows = screenRows(m);
  while (rows.length && rows[rows.length - 1] === "") rows.pop();
  return rows.join("\n");
}

export const reg = (m: PcDosMachine, id: string) => Number(m.cpu.getReg(id));
