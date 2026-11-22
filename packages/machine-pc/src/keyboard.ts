import type { KeyInput, Memory } from "@webemu/emu-core";
import { BDA, KB_BUF_END, KB_BUF_START } from "./layout";

/** Anything with byte access: `Bus` (journaled, inside a step) or `Memory` (outside a step). */
export type ByteAccess = Pick<Memory, "read8" | "write8">;

const rd16 = (a: ByteAccess, addr: number) => a.read8(addr) | (a.read8(addr + 1) << 8);
const wr16 = (a: ByteAccess, addr: number, v: number) => {
  a.write8(addr, v & 0xff);
  a.write8(addr + 1, (v >> 8) & 0xff);
};
const bufLinear = (off: number) => 0x400 + off;

/** Initialise head/tail/start/end of the BIOS keyboard ring buffer. */
export function initKeyboardBuffer(a: ByteAccess): void {
  wr16(a, BDA.kbHead, KB_BUF_START);
  wr16(a, BDA.kbTail, KB_BUF_START);
  wr16(a, BDA.kbBufferStart, KB_BUF_START);
  wr16(a, BDA.kbBufferEnd, KB_BUF_END);
}

function advance(off: number): number {
  const n = off + 2;
  return n >= KB_BUF_END ? KB_BUF_START : n;
}

/** Number of key words waiting in the buffer. */
export function keyCount(a: ByteAccess): number {
  const head = rd16(a, BDA.kbHead);
  const tail = rd16(a, BDA.kbTail);
  const bytes = tail >= head ? tail - head : KB_BUF_END - KB_BUF_START - (head - tail);
  return bytes >> 1;
}

/** Oldest key word (scan << 8 | ascii) without removing it, or -1 when empty. */
export function peekKey(a: ByteAccess): number {
  const head = rd16(a, BDA.kbHead);
  if (head === rd16(a, BDA.kbTail)) return -1;
  return rd16(a, bufLinear(head));
}

/** Remove and return the oldest key word, or -1 when empty. */
export function popKey(a: ByteAccess): number {
  const head = rd16(a, BDA.kbHead);
  if (head === rd16(a, BDA.kbTail)) return -1;
  const w = rd16(a, bufLinear(head));
  wr16(a, BDA.kbHead, advance(head));
  return w;
}

/** Append a key word. Returns false (key dropped) when the buffer is full. */
export function pushKey(a: ByteAccess, word: number): boolean {
  const head = rd16(a, BDA.kbHead);
  const tail = rd16(a, BDA.kbTail);
  const next = advance(tail);
  if (next === head) return false;
  wr16(a, bufLinear(tail), word);
  wr16(a, BDA.kbTail, next);
  return true;
}

// ─────────────────────────────── key translation ──────────────────────────────

const CODE_SCAN: Record<string, number> = {
  Escape: 0x01,
  Minus: 0x0c,
  Equal: 0x0d,
  Backspace: 0x0e,
  Tab: 0x0f,
  BracketLeft: 0x1a,
  BracketRight: 0x1b,
  Enter: 0x1c,
  NumpadEnter: 0x1c,
  Semicolon: 0x27,
  Quote: 0x28,
  Backquote: 0x29,
  Backslash: 0x2b,
  Comma: 0x33,
  Period: 0x34,
  Slash: 0x35,
  Space: 0x39,
  Home: 0x47,
  ArrowUp: 0x48,
  PageUp: 0x49,
  ArrowLeft: 0x4b,
  ArrowRight: 0x4d,
  End: 0x4f,
  ArrowDown: 0x50,
  PageDown: 0x51,
  Insert: 0x52,
  Delete: 0x53,
};
const LETTER_SCAN = "QWERTYUIOP".split("").map((c, i) => [c, 0x10 + i] as const);
for (const [c, s] of LETTER_SCAN) CODE_SCAN[`Key${c}`] = s;
for (const [c, s] of "ASDFGHJKL".split("").map((c, i) => [c, 0x1e + i] as const))
  CODE_SCAN[`Key${c}`] = s;
for (const [c, s] of "ZXCVBNM".split("").map((c, i) => [c, 0x2c + i] as const))
  CODE_SCAN[`Key${c}`] = s;
for (let d = 1; d <= 9; d++) CODE_SCAN[`Digit${d}`] = 0x01 + d;
CODE_SCAN.Digit0 = 0x0b;
for (let f = 1; f <= 10; f++) CODE_SCAN[`F${f}`] = 0x3a + f;

/** Keys whose `key` name maps to a fixed ASCII (and scan) regardless of `code`. */
const NAMED: Record<string, [ascii: number, scan: number]> = {
  Enter: [13, 0x1c],
  Backspace: [8, 0x0e],
  Escape: [27, 0x01],
  Tab: [9, 0x0f],
  " ": [32, 0x39],
};

/**
 * Translate a UI key event into a BIOS key word (scan << 8 | ascii). `ev.ascii`/`ev.scan` win
 * when non-zero. Returns -1 for events that produce no keystroke (bare modifiers, unknown keys).
 */
export function keyWord(ev: KeyInput): number {
  let ascii = ev.ascii & 0xff;
  let scan = ev.scan & 0xff;
  const named = NAMED[ev.key];
  if (named) {
    if (!ascii) ascii = named[0];
    if (!scan) scan = named[1];
  }
  if (!scan) scan = CODE_SCAN[ev.code] ?? 0;
  if (!ascii && ev.key.length === 1) {
    const cc = ev.key.charCodeAt(0);
    if (cc < 128) ascii = cc;
  }
  if (ev.ctrl && !ev.alt && ascii) {
    const up = String.fromCharCode(ascii).toUpperCase().charCodeAt(0);
    if (up >= 0x40 && up <= 0x5f) ascii = up & 0x1f;
  }
  if (ev.alt && !ev.ctrl && ev.key.length === 1) ascii = 0;
  if (!ascii && !scan) return -1;
  // Extended keys (arrows, F-keys, Alt combos) carry ascii 0.
  return (scan << 8) | ascii;
}
