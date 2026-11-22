import type { Bus } from "@webemu/emu-core";
import type { ByteAccess } from "./keyboard";
import { BDA, PAGE_COUNT, PAGE_STRIDE, ROWS, VIDEO_BASE } from "./layout";

/** Default attribute: light grey on black. */
export const DEFAULT_ATTR = 0x07;
const BLANK = 0x20;

/** Text-mode video state. Everything lives in the BDA and the CGA text memory (journaled). */
export class TextScreen {
  constructor(private readonly bus: Bus) {}

  get cols(): number {
    return this.bus.read8(BDA.columns) || 80;
  }

  get rows(): number {
    return ROWS;
  }

  get page(): number {
    return this.bus.read8(BDA.activePage) & 7;
  }

  /** Write a byte only when it differs: keeps the step-back journal small. */
  private put8(addr: number, v: number): void {
    if (this.bus.read8(addr) !== (v & 0xff)) this.bus.write8(addr, v);
  }

  private put16(addr: number, v: number): void {
    this.put8(addr, v & 0xff);
    this.put8(addr + 1, (v >> 8) & 0xff);
  }

  cellAddr(page: number, row: number, col: number): number {
    return VIDEO_BASE + (page & 7) * PAGE_STRIDE + (row * this.cols + col) * 2;
  }

  getCursor(page: number): { row: number; col: number } {
    const a = BDA.cursorPos + (page & 7) * 2;
    return { col: this.bus.read8(a), row: this.bus.read8(a + 1) };
  }

  setCursor(page: number, row: number, col: number): void {
    this.put16(BDA.cursorPos + (page & 7) * 2, ((row & 0xff) << 8) | (col & 0xff));
  }

  setCursorType(v: number): void {
    this.put16(BDA.cursorType, v);
  }

  setActivePage(page: number): void {
    const p = page & 7;
    this.put8(BDA.activePage, p);
    this.put16(BDA.pageStart, p * PAGE_STRIDE);
  }

  private fill(addr: number, cells: number, ch: number, attr: number): void {
    for (let i = 0; i < cells; i++) {
      this.put8(addr + i * 2, ch);
      this.put8(addr + i * 2 + 1, attr);
    }
  }

  /** Overwrite bytes, skipping equal ones. */
  private putBytes(addr: number, bytes: Uint8Array): void {
    for (let i = 0; i < bytes.length; i++) this.put8(addr + i, bytes[i] ?? 0);
  }

  /** Clear a whole page with blanks of the given attribute. */
  clearPage(page: number, attr = DEFAULT_ATTR): void {
    this.fill(this.cellAddr(page, 0, 0), this.cols * ROWS, BLANK, attr);
  }

  /** Set a text video mode: clears all pages, homes the cursors, selects page 0. */
  setMode(mode: number, clear: boolean): void {
    const cols = mode === 0 || mode === 1 ? 40 : 80;
    this.put8(BDA.videoMode, mode);
    this.put16(BDA.columns, cols);
    this.put8(BDA.rowsMinusOne, ROWS - 1);
    this.put16(BDA.pageSize, PAGE_STRIDE);
    this.setActivePage(0);
    for (let p = 0; p < PAGE_COUNT; p++) this.setCursor(p, 0, 0);
    if (clear) for (let p = 0; p < PAGE_COUNT; p++) this.clearPage(p);
  }

  readCell(page: number, row: number, col: number): { ch: number; attr: number } {
    const a = this.cellAddr(page, row, col);
    return { ch: this.bus.read8(a), attr: this.bus.read8(a + 1) };
  }

  writeCell(page: number, row: number, col: number, ch: number, attr?: number): void {
    const a = this.cellAddr(page, row, col);
    this.put8(a, ch);
    if (attr !== undefined) this.put8(a + 1, attr);
  }

  /**
   * Scroll the window (inclusive coordinates). `lines` 0 (or >= height) clears the window with
   * `attr`. Vacated lines are blanks with `attr`.
   */
  scroll(
    page: number,
    up: boolean,
    lines: number,
    attr: number,
    top: number,
    left: number,
    bottom: number,
    right: number,
  ): void {
    const bt = Math.min(bottom, ROWS - 1);
    const rt = Math.min(right, this.cols - 1);
    if (top > bt || left > rt) return;
    const height = bt - top + 1;
    const width = rt - left + 1;
    if (lines === 0 || lines >= height) {
      for (let r = top; r <= bt; r++) this.fill(this.cellAddr(page, r, left), width, BLANK, attr);
      return;
    }
    const copyRow = (from: number, to: number) =>
      this.putBytes(
        this.cellAddr(page, to, left),
        this.bus.readBytes(this.cellAddr(page, from, left), width * 2),
      );
    if (up) {
      for (let r = top; r <= bt - lines; r++) copyRow(r + lines, r);
      for (let r = bt - lines + 1; r <= bt; r++)
        this.fill(this.cellAddr(page, r, left), width, BLANK, attr);
    } else {
      for (let r = bt; r >= top + lines; r--) copyRow(r - lines, r);
      for (let r = top; r < top + lines; r++)
        this.fill(this.cellAddr(page, r, left), width, BLANK, attr);
    }
  }
}

/**
 * One teletype session: loads the cursor of `page`, processes control characters (CR, LF, BS,
 * BEL, TAB), wraps and scrolls. Call {@link commit} to store the cursor back.
 */
export class Tty {
  row: number;
  col: number;

  constructor(
    private readonly screen: TextScreen,
    readonly page: number,
    row?: number,
    col?: number,
  ) {
    const c = screen.getCursor(page);
    this.row = row ?? c.row;
    this.col = col ?? c.col;
    if (this.col >= screen.cols) this.col = screen.cols - 1;
    if (this.row >= screen.rows) this.row = screen.rows - 1;
  }

  private lineFeed(): void {
    this.row++;
    if (this.row >= this.screen.rows) {
      this.row = this.screen.rows - 1;
      const attr = this.screen.readCell(this.page, this.row, 0).attr;
      this.screen.scroll(this.page, true, 1, attr, 0, 0, this.row, this.screen.cols - 1);
    }
  }

  private putChar(ch: number, attr?: number): void {
    this.screen.writeCell(this.page, this.row, this.col, ch, attr);
    this.col++;
    if (this.col >= this.screen.cols) {
      this.col = 0;
      this.lineFeed();
    }
  }

  /** Write one character; `attr` overrides the attribute (default: keep what is on screen). */
  write(ch: number, attr?: number): void {
    switch (ch & 0xff) {
      case 7:
        return;
      case 8:
        if (this.col > 0) this.col--;
        return;
      case 10:
        this.lineFeed();
        return;
      case 13:
        this.col = 0;
        return;
      case 9:
        do this.putChar(BLANK);
        while (this.col % 8 !== 0);
        return;
      default:
        this.putChar(ch & 0xff, attr);
    }
  }

  commit(): void {
    this.screen.setCursor(this.page, this.row, this.col);
  }
}

/** Read bytes up to (not including) `stop`, at most `limit`. */
export function readUntil(a: ByteAccess, addr: number, stop: number, limit = 0x10000): number[] {
  const out: number[] = [];
  for (let i = 0; i < limit; i++) {
    const b = a.read8((addr + i) & 0xfffff);
    if (b === stop) break;
    out.push(b);
  }
  return out;
}
