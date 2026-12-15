import type { ListingLine, SourceMapEntry } from "@webemu/emu-core";

export interface EmitInfo {
  file: string;
  line: number;
  colFrom: number;
  colTo: number;
  macroStack?: { file: string; line: number }[];
  /** The emitted bytes are instructions. `segment` is the segment of the row. */
  code?: { segment?: number };
}

interface Chunk {
  loadAddr: number;
  buf: Uint8Array;
  len: number;
}

/** Collects bytes (merging contiguous runs), source map and listing for one pass. */
export class OutputBuilder {
  private readonly chunks: Chunk[] = [];
  private cur: Chunk | undefined;
  readonly sourceMap: SourceMapEntry[] = [];
  readonly listing: ListingLine[] = [];
  private lineBytes: number[] = [];
  private lineAddr: number | undefined;
  private lineCode: { segment?: number } | undefined;
  private lineStart: { file: string; line: number; text: string } | undefined;

  /** Start a listing line; `emit` calls until `endLine` are accumulated into it. */
  beginLine(file: string, line: number, text: string): void {
    this.lineStart = { file, line, text };
    this.lineBytes = [];
    this.lineAddr = undefined;
    this.lineCode = undefined;
  }

  /** Finish the listing line. `addrHint` is shown when no bytes were emitted (labels, equates). */
  endLine(addrHint?: number): void {
    const s = this.lineStart;
    if (!s) return;
    const l: ListingLine = {
      bytes: Uint8Array.from(this.lineBytes),
      file: s.file,
      line: s.line,
      text: s.text,
    };
    const addr = this.lineAddr ?? addrHint;
    if (addr !== undefined) l.addr = addr;
    if (this.lineCode) l.code = this.lineCode;
    this.listing.push(l);
    this.lineStart = undefined;
  }

  emit(addr: number, bytes: ArrayLike<number>, info: EmitInfo): void {
    const n = bytes.length;
    if (n === 0) return;
    let c = this.cur;
    if (!c || c.loadAddr + c.len !== addr) {
      c = { loadAddr: addr, buf: new Uint8Array(Math.max(64, n)), len: 0 };
      this.chunks.push(c);
      this.cur = c;
    }
    if (c.len + n > c.buf.length) {
      const nb = new Uint8Array(Math.max(c.buf.length * 2, c.len + n));
      nb.set(c.buf.subarray(0, c.len));
      c.buf = nb;
    }
    for (let i = 0; i < n; i++) c.buf[c.len + i] = (bytes[i] as number) & 0xff;
    c.len += n;
    if (this.lineAddr === undefined) this.lineAddr = addr;
    if (info.code && this.lineStart && !this.lineCode) this.lineCode = { ...info.code };
    if (this.lineStart)
      for (let i = 0; i < n; i++) this.lineBytes.push((bytes[i] as number) & 0xff);
    const e: SourceMapEntry = {
      addr,
      len: n,
      file: info.file,
      line: info.line,
      colFrom: info.colFrom,
      colTo: info.colTo,
    };
    if (info.macroStack && info.macroStack.length > 0) e.macroStack = info.macroStack;
    this.sourceMap.push(e);
  }

  get chunkList(): { loadAddr: number; bytes: Uint8Array }[] {
    return this.chunks
      .filter((c) => c.len > 0)
      .map((c) => ({ loadAddr: c.loadAddr, bytes: c.buf.slice(0, c.len) }));
  }
}
