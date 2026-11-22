import type { AssembledProgram, Breakpoint } from "@webemu/emu-core";
import { SourceMapIndex } from "./sourcemap";

/** Source breakpoints: file path → sorted 1-based line numbers. */
export type LineBreakpoints = Record<string, number[]>;

export function breakpointId(file: string, line: number): string {
  return `bp:${file}:${line}`;
}

/**
 * Translate source-line breakpoints into address breakpoints using the
 * program's source map (first entry for that file+line). Lines that emitted no
 * code are skipped.
 */
export function lineBreakpointsToAddresses(
  program: AssembledProgram | null,
  lines: LineBreakpoints,
  index: SourceMapIndex = SourceMapIndex.from(program),
): Breakpoint[] {
  if (!program) return [];
  const out: Breakpoint[] = [];
  for (const [file, nums] of Object.entries(lines)) {
    for (const line of nums) {
      const entry = index.lookupLine(file, line);
      if (!entry) continue;
      out.push({ id: breakpointId(file, line), kind: "pc", addr: entry.addr, enabled: true });
    }
  }
  return out;
}

export function toggleLine(lines: number[] | undefined, line: number): number[] {
  const set = new Set(lines ?? []);
  if (set.has(line)) set.delete(line);
  else set.add(line);
  return [...set].sort((a, b) => a - b);
}
