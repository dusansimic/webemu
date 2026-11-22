import type { Memory } from "./types";

/** Flat byte array memory. Out-of-range reads give 0, out-of-range writes are ignored. */
export class FlatMemory implements Memory {
  readonly size: number;
  readonly data: Uint8Array;

  constructor(size: number) {
    this.size = size;
    this.data = new Uint8Array(size);
  }

  read8(addr: number): number {
    return this.data[addr] ?? 0;
  }

  write8(addr: number, v: number): void {
    if (addr >= 0 && addr < this.size) this.data[addr] = v;
  }

  readRange(addr: number, len: number): Uint8Array {
    const out = new Uint8Array(len);
    const start = Math.max(addr, 0);
    const end = Math.min(addr + len, this.size);
    if (end > start) out.set(this.data.subarray(start, end), start - addr);
    return out;
  }

  writeRange(addr: number, bytes: Uint8Array): void {
    for (let i = 0; i < bytes.length; i++) this.write8(addr + i, bytes[i] ?? 0);
  }
}

/** Sparse paged memory: pages are allocated on first write, unallocated reads give 0. */
export class PagedMemory implements Memory {
  readonly size: number;
  readonly pageSize: number;
  private readonly pages = new Map<number, Uint8Array>();

  constructor(addressBits: number, pageSize = 4096) {
    this.size = 2 ** addressBits;
    this.pageSize = pageSize;
  }

  /** Number of allocated pages. */
  get allocatedPages(): number {
    return this.pages.size;
  }

  read8(addr: number): number {
    if (addr < 0 || addr >= this.size) return 0;
    const page = this.pages.get(Math.floor(addr / this.pageSize));
    return page ? (page[addr % this.pageSize] ?? 0) : 0;
  }

  write8(addr: number, v: number): void {
    if (addr < 0 || addr >= this.size) return;
    const no = Math.floor(addr / this.pageSize);
    let page = this.pages.get(no);
    if (!page) {
      if (v === 0) return;
      page = new Uint8Array(this.pageSize);
      this.pages.set(no, page);
    }
    page[addr % this.pageSize] = v;
  }

  readRange(addr: number, len: number): Uint8Array {
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i++) out[i] = this.read8(addr + i);
    return out;
  }

  writeRange(addr: number, bytes: Uint8Array): void {
    for (let i = 0; i < bytes.length; i++) this.write8(addr + i, bytes[i] ?? 0);
  }
}
