import type { AssembledProgram } from "@webemu/emu-core";

/** Contiguous bytes from the lowest to the highest chunk (gaps are zero), plus where they start. */
function flatImage(p: AssembledProgram): { base: number; bytes: Uint8Array } {
  if (p.chunks.length === 0) return { base: 0, bytes: new Uint8Array(0) };
  let lo = Number.POSITIVE_INFINITY;
  let hi = 0;
  for (const c of p.chunks) {
    lo = Math.min(lo, c.loadAddr);
    hi = Math.max(hi, c.loadAddr + c.bytes.length);
  }
  const bytes = new Uint8Array(hi - lo);
  for (const c of p.chunks) bytes.set(c.bytes, c.loadAddr - lo);
  return { base: lo, bytes };
}

/** Raw bytes of the program (BIN files and boot sectors): the chunks laid out back to back. */
export function toBinFile(program: AssembledProgram): Uint8Array {
  return flatImage(program).bytes;
}

/** COM file: the bytes DOS loads at offset 100h (assemble with `ORG 100h`). */
export function toComFile(program: AssembledProgram): Uint8Array {
  return flatImage(program).bytes;
}

const MZ_FIXED_HEADER = 0x1c;

export interface MzInfo {
  headerBytes: number;
  imageBytes: number;
  relocations: number;
}

/**
 * MZ executable (.EXE) for a program assembled as format "exe".
 *
 * The assembler resolves segment values at assemble time (loadSegment + 10h for the first
 * segment), so the image in memory holds absolute segments. The file stores them relative to the
 * image start and lists every such word in the relocation table (`metadata.relocations`: byte
 * offsets of 16-bit words relative to the image start, recorded by the assembler); DOS adds the
 * real start segment on load. CS, SS and the stack pointer in the header are relative the same way.
 */
export function toExeFile(program: AssembledProgram): Uint8Array {
  const meta = program.metadata ?? {};
  const ls = typeof meta.loadSegment === "number" ? meta.loadSegment : 0x0700;
  const startSeg = (ls + 0x10) & 0xffff;
  const base = startSeg * 16;
  const relocs = Array.isArray(meta.relocations) ? (meta.relocations as number[]) : [];

  // Image: everything from the first segment up to the end of the last chunk / segment.
  let end = 0;
  for (const c of program.chunks) end = Math.max(end, c.loadAddr + c.bytes.length - base);
  const segs = Array.isArray(meta.segments)
    ? (meta.segments as { seg: number; size: number }[])
    : [];
  for (const s of segs) end = Math.max(end, s.seg * 16 + s.size - base);
  const image = new Uint8Array(Math.max(end, 0));
  for (const c of program.chunks) {
    const at = c.loadAddr - base;
    if (at < 0) continue; // below the image (e.g. PSP area): not part of the file
    image.set(c.bytes, at);
  }
  // Make segment words relative to the image start.
  for (const off of relocs) {
    const v = ((image[off] as number) | ((image[off + 1] as number) << 8)) - startSeg;
    image[off] = v & 0xff;
    image[off + 1] = (v >> 8) & 0xff;
  }

  const reg = (id: string, d = 0) => Number(program.entry.regs?.[id] ?? BigInt(d)) & 0xffff;
  const rel = (v: number) => (v - startSeg) & 0xffff;
  const headerBytes = Math.ceil((MZ_FIXED_HEADER + relocs.length * 4) / 16) * 16;
  const total = headerBytes + image.length;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint16(0, 0x5a4d, true); // "MZ"
  dv.setUint16(2, total % 512, true); // bytes in the last page (0 = full)
  dv.setUint16(4, Math.ceil(total / 512), true); // pages
  dv.setUint16(6, relocs.length, true);
  dv.setUint16(8, headerBytes / 16, true); // header paragraphs
  dv.setUint16(0x0a, 0, true); // min extra paragraphs
  dv.setUint16(0x0c, 0xffff, true); // max extra paragraphs
  dv.setUint16(0x0e, rel(reg("SS", startSeg)), true);
  dv.setUint16(0x10, reg("SP", 0xfffe), true);
  dv.setUint16(0x12, 0, true); // checksum
  dv.setUint16(0x14, reg("IP"), true);
  dv.setUint16(0x16, rel(reg("CS", startSeg)), true);
  dv.setUint16(0x18, MZ_FIXED_HEADER, true); // relocation table offset
  dv.setUint16(0x1a, 0, true); // overlay number
  relocs.forEach((off, i) => {
    // seg:off pair; the linear position is seg * 16 + off.
    dv.setUint16(MZ_FIXED_HEADER + i * 4, off & 0xf, true);
    dv.setUint16(MZ_FIXED_HEADER + i * 4 + 2, off >>> 4, true);
  });
  out.set(image, headerBytes);
  return out;
}

/** Parsed MZ header, for tools and tests. */
export interface MzHeader {
  signature: string;
  lastPageBytes: number;
  pages: number;
  relocationCount: number;
  headerParagraphs: number;
  minAlloc: number;
  maxAlloc: number;
  ss: number;
  sp: number;
  checksum: number;
  ip: number;
  cs: number;
  relocTableOffset: number;
  overlay: number;
  /** Linear offsets (into the image) of each relocated word. */
  relocations: number[];
  /** Image bytes (file minus header, as declared by the header). */
  image: Uint8Array;
}

export function parseMz(file: Uint8Array): MzHeader | undefined {
  if (file.length < MZ_FIXED_HEADER || file[0] !== 0x4d || file[1] !== 0x5a) return undefined;
  const dv = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const u = (o: number) => dv.getUint16(o, true);
  const pages = u(4);
  const last = u(2);
  const size = last === 0 ? pages * 512 : (pages - 1) * 512 + last;
  const headerBytes = u(8) * 16;
  const n = u(6);
  const table = u(0x18);
  const relocations: number[] = [];
  for (let i = 0; i < n; i++) relocations.push(u(table + i * 4 + 2) * 16 + u(table + i * 4));
  return {
    signature: "MZ",
    lastPageBytes: last,
    pages,
    relocationCount: n,
    headerParagraphs: u(8),
    minAlloc: u(0x0a),
    maxAlloc: u(0x0c),
    ss: u(0x0e),
    sp: u(0x10),
    checksum: u(0x12),
    ip: u(0x14),
    cs: u(0x16),
    relocTableOffset: table,
    overlay: u(0x1a),
    relocations,
    image: file.slice(headerBytes, size),
  };
}

/** Apply a parsed MZ's relocations as DOS does when loading at `startSegment`; returns a copy. */
export function relocateMz(mz: MzHeader, startSegment: number): Uint8Array {
  const img = mz.image.slice();
  for (const off of mz.relocations) {
    const v = ((img[off] as number) | ((img[off + 1] as number) << 8)) + startSegment;
    img[off] = v & 0xff;
    img[off + 1] = (v >> 8) & 0xff;
  }
  return img;
}
