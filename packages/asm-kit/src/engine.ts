import { DiagnosticSink } from "./diagnostics";
import { OutputBuilder } from "./output";
import { SymbolTable, type SymDef } from "./symbols";

/** State of one layout pass. Dialects drive their line loop through it. */
export class Pass {
  readonly diagnostics = new DiagnosticSink();
  readonly out = new OutputBuilder();
  readonly symbols: SymbolTable;
  /** Set when a lookup was answered from the previous pass or failed (forward reference). */
  forwardUsed = false;

  constructor(
    readonly number: number,
    readonly prev: SymbolTable | undefined,
    private readonly floors: Map<string, number>,
    caseSensitive: boolean,
  ) {
    this.symbols = new SymbolTable(caseSensitive);
  }

  /**
   * Symbol lookup. Symbols already defined in this pass win; otherwise the previous pass's value
   * is used (forward reference). Returns `undefined` when neither knows the name.
   */
  lookup(name: string): SymDef | undefined {
    const cur = this.symbols.get(name);
    if (cur) return cur;
    this.forwardUsed = true;
    return this.prev?.get(name);
  }

  /**
   * Monotonic size decision: returns `max(needed, size chosen for `site` in earlier passes)` and
   * records it. Because sizes never shrink, multi-pass layout is guaranteed to converge.
   */
  size(site: string, needed: number): number {
    const f = this.floors.get(site) ?? 0;
    const n = Math.max(f, needed);
    if (n !== f) this.floors.set(site, n);
    return n;
  }
}

export interface RunPassesOptions {
  /** Default 16. */
  maxPasses?: number;
  caseSensitive: boolean;
  runPass(pass: Pass): void;
}

export interface RunPassesResult {
  pass: Pass;
  passes: number;
  converged: boolean;
}

/**
 * Run layout passes until symbol values stop changing. The converged pass is the final one: its
 * output and diagnostics are returned (diagnostics of earlier passes are discarded).
 */
export function runPasses(opts: RunPassesOptions): RunPassesResult {
  const max = opts.maxPasses ?? 16;
  const floors = new Map<string, number>();
  let prev: SymbolTable | undefined;
  let pass!: Pass;
  for (let n = 1; n <= max; n++) {
    pass = new Pass(n, prev, floors, opts.caseSensitive);
    opts.runPass(pass);
    const stable = !pass.forwardUsed || (prev !== undefined && pass.symbols.sameAs(prev));
    if (stable) return { pass, passes: n, converged: true };
    prev = pass.symbols;
  }
  return { pass, passes: max, converged: false };
}
