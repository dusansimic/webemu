import type { AssembledProgram, SourceMapEntry } from "@webemu/emu-core";

/**
 * Indexes a program's source map for the lookups the UI needs:
 * address → entry (binary search), file+line → first entry, per-file line maps,
 * and macro call-site lines.
 */
export class SourceMapIndex {
  /** Entries that emitted bytes, sorted by address. */
  private readonly byAddr: SourceMapEntry[];
  private readonly lineMap = new Map<string, Map<number, SourceMapEntry>>();
  private readonly macroLines = new Map<string, Set<number>>();

  constructor(entries: readonly SourceMapEntry[]) {
    const emitting: SourceMapEntry[] = [];
    for (const e of entries) {
      if (e.len > 0) emitting.push(e);
      let perFile = this.lineMap.get(e.file);
      if (!perFile) {
        perFile = new Map();
        this.lineMap.set(e.file, perFile);
      }
      const prev = perFile.get(e.line);
      // "first entry" wins, but one that emitted bytes beats a zero-length one
      if (!prev || (prev.len === 0 && e.len > 0)) perFile.set(e.line, e);
      for (const site of e.macroStack ?? []) {
        let set = this.macroLines.get(site.file);
        if (!set) {
          set = new Set();
          this.macroLines.set(site.file, set);
        }
        set.add(site.line);
      }
    }
    this.byAddr = emitting.sort((a, b) => a.addr - b.addr);
  }

  static from(program: AssembledProgram | null | undefined): SourceMapIndex {
    return new SourceMapIndex(program?.sourceMap ?? []);
  }

  /** Entry covering linear address `addr` (`entry.addr <= addr < entry.addr + entry.len`). */
  lookupAddr(addr: number): SourceMapEntry | undefined {
    const arr = this.byAddr;
    let lo = 0;
    let hi = arr.length - 1;
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if ((arr[mid] as SourceMapEntry).addr <= addr) {
        found = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    // walk back a few entries: overlapping ranges are rare but possible
    for (let i = found; i >= 0 && i > found - 8; i--) {
      const e = arr[i] as SourceMapEntry;
      if (addr < e.addr + e.len) return e;
    }
    return undefined;
  }

  /** First entry for a source line. */
  lookupLine(file: string, line: number): SourceMapEntry | undefined {
    return this.lineMap.get(file)?.get(line);
  }

  /** line → first entry, for one file (address gutter). */
  linesOf(file: string): ReadonlyMap<number, SourceMapEntry> {
    return this.lineMap.get(file) ?? new Map();
  }

  /** Lines of `file` that call a macro that was expanded somewhere. */
  macroCallLines(file: string): ReadonlySet<number> {
    return this.macroLines.get(file) ?? new Set();
  }
}
