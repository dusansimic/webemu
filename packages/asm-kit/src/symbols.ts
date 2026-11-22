import type { AsmSymbol } from "@webemu/emu-core";

export interface SymDef {
  name: string;
  kind: AsmSymbol["kind"];
  /** Numeric value used in expressions (offset for labels/vars, constant value for consts). */
  value: bigint;
  /** Linear address (labels / vars / procs / segments). */
  addr?: number;
  elemBytes: number;
  count: number;
  file: string;
  line: number;
  col: number;
  /** Dialect data (segment, far flag …). Must be JSON-serialisable: it takes part in convergence checks. */
  extra?: Record<string, unknown>;
}

export class SymbolTable {
  private readonly map = new Map<string, SymDef>();

  constructor(readonly caseSensitive: boolean) {}

  key(name: string): string {
    return this.caseSensitive ? name : name.toLowerCase();
  }

  get(name: string): SymDef | undefined {
    return this.map.get(this.key(name));
  }

  set(def: SymDef): void {
    this.map.set(this.key(def.name), def);
  }

  has(name: string): boolean {
    return this.map.has(this.key(name));
  }

  values(): IterableIterator<SymDef> {
    return this.map.values();
  }

  get size(): number {
    return this.map.size;
  }

  /** True when both tables define the same symbols with identical values. */
  sameAs(other: SymbolTable): boolean {
    if (this.map.size !== other.map.size) return false;
    for (const [k, a] of this.map) {
      const b = other.map.get(k);
      if (!b) return false;
      if (
        a.kind !== b.kind ||
        a.value !== b.value ||
        a.addr !== b.addr ||
        a.elemBytes !== b.elemBytes ||
        a.count !== b.count ||
        (a.extra || b.extra ? JSON.stringify(a.extra) !== JSON.stringify(b.extra) : false)
      )
        return false;
    }
    return true;
  }
}

/** Convert table entries to contract symbols (source order is preserved by insertion order). */
export function toAsmSymbols(table: SymbolTable): AsmSymbol[] {
  const out: AsmSymbol[] = [];
  for (const s of table.values()) {
    const a: AsmSymbol = {
      name: s.name,
      kind: s.kind,
      elemBytes: s.elemBytes,
      count: s.count,
      file: s.file,
      line: s.line,
    };
    if (s.addr !== undefined) a.addr = s.addr;
    if (s.kind === "const" || s.kind === "segment") a.value = s.value;
    out.push(a);
  }
  return out;
}
