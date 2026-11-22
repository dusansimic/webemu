/**
 * Memory layout of the "pc-dos" machine: IVT stubs, BIOS data area (BDA) and CGA text memory.
 * All addresses are linear (20-bit).
 */

/** Segment where every interrupt vector points by default (the "BIOS ROM"). */
export const STUB_SEG = 0xf000;
/** Offset of the stub for vector 0; vector `n` lives at `STUB_SEG:(STUB_OFFSET + n)`, one byte each. */
export const STUB_OFFSET = 0x0100;
/** Linear address of the stub for vector 0. */
export const STUB_LINEAR = (STUB_SEG << 4) + STUB_OFFSET;
/** Opcode of IRET, the only byte of every stub. */
export const IRET_OPCODE = 0xcf;

/** Offset (in segment 0040h) helpers. */
const bda = (off: number) => 0x400 + off;

/** BIOS data area fields (linear addresses). */
export const BDA = {
  equipment: bda(0x10),
  memorySizeKb: bda(0x13),
  kbHead: bda(0x1a),
  kbTail: bda(0x1c),
  kbBuffer: bda(0x1e),
  videoMode: bda(0x49),
  columns: bda(0x4a),
  pageSize: bda(0x4c),
  pageStart: bda(0x4e),
  /** 8 words, one per page: low byte column, high byte row. */
  cursorPos: bda(0x50),
  /** Cursor shape: high byte start scan line, low byte end scan line. */
  cursorType: bda(0x60),
  activePage: bda(0x62),
  kbBufferStart: bda(0x80),
  kbBufferEnd: bda(0x82),
  /** Rows minus one. */
  rowsMinusOne: bda(0x84),
  /**
   * Intra-application communication area. Used by the machine to remember which buffered
   * line-input (INT 21h/0Ah) is in progress: linear buffer address + 1, or 0 when idle.
   */
  lineInputMarker: bda(0xf0),
} as const;

/** Keyboard ring buffer bounds, as offsets in segment 0040h. */
export const KB_BUF_START = 0x1e;
export const KB_BUF_END = 0x3e;

export const VIDEO_BASE = 0xb8000;
export const PAGE_STRIDE = 0x1000;
export const PAGE_COUNT = 8;
export const ROWS = 25;

export const MEMORY_SIZE = 0x100000;
/** Segment just above the 640 KiB conventional memory (stored in the PSP). */
export const MEMORY_TOP_SEGMENT = 0xa000;
