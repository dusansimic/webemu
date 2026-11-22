import { cp437Char, decodeAttr } from "./screenFont";
import type { TextScreenViewLike } from "./screenView";

export interface CellMetrics {
  cellW: number;
  cellH: number;
  fontPx: number;
}

/** Minimal canvas context surface used by the renderer (easy to mock in tests). */
export type DrawContext = Pick<
  CanvasRenderingContext2D,
  "fillRect" | "fillText" | "measureText" | "font" | "fillStyle" | "textBaseline"
>;

/** Cell size for a font size; measured from the font ('M' advance) so glyph runs line up. */
export function measureCell(ctx: DrawContext, fontPx: number, family: string): CellMetrics {
  ctx.font = `${fontPx}px ${family}`;
  const w = ctx.measureText("M").width;
  const cellW = Math.max(1, Math.round(w > 0 ? w : fontPx * 0.6));
  return { cellW, cellH: Math.max(1, Math.round(fontPx * 1.2)), fontPx };
}

const PRINTABLE = (c: number) => c >= 0x20 && c < 0x7f;

/** Draw the whole screen. ASCII runs with one attribute become a single `fillText` call. */
export function drawScreen(
  ctx: DrawContext,
  view: TextScreenViewLike,
  m: CellMetrics,
  family: string,
  cursorOn: boolean,
): void {
  const { cols, rows, cells } = view;
  ctx.font = `${m.fontPx}px ${family}`;
  ctx.textBaseline = "top";
  const yPad = Math.round((m.cellH - m.fontPx) / 2);
  for (let r = 0; r < rows; r++) {
    const y = r * m.cellH;
    // backgrounds: runs of equal background colour
    let c = 0;
    while (c < cols) {
      const attr = cells[(r * cols + c) * 2 + 1] ?? 7;
      const bg = decodeAttr(attr).bg;
      let e = c + 1;
      while (e < cols && decodeAttr(cells[(r * cols + e) * 2 + 1] ?? 7).bg === bg) e++;
      ctx.fillStyle = bg;
      ctx.fillRect(c * m.cellW, y, (e - c) * m.cellW, m.cellH);
      c = e;
    }
    // glyphs
    c = 0;
    while (c < cols) {
      const i = (r * cols + c) * 2;
      const ch = cells[i] ?? 0x20;
      const attr = cells[i + 1] ?? 7;
      if (ch === 0x20 || ch === 0) {
        c++;
        continue;
      }
      ctx.fillStyle = decodeAttr(attr).fg;
      if (PRINTABLE(ch)) {
        let e = c;
        let text = "";
        while (e < cols) {
          const j = (r * cols + e) * 2;
          const cc = cells[j] ?? 0x20;
          if (!PRINTABLE(cc) || (cells[j + 1] ?? 7) !== attr) break;
          text += String.fromCharCode(cc);
          e++;
        }
        ctx.fillText(text, c * m.cellW, y + yPad);
        c = e;
      } else {
        drawGlyph(ctx, ch, c * m.cellW, y, m, yPad);
        c++;
      }
    }
  }
  if (cursorOn && view.cursor.visible) {
    const { row, col } = view.cursor;
    if (row >= 0 && row < rows && col >= 0 && col < cols) {
      const attr = cells[(row * cols + col) * 2 + 1] ?? 7;
      ctx.fillStyle = decodeAttr(attr).fg;
      const h = Math.max(2, Math.round(m.cellH / 8));
      ctx.fillRect(col * m.cellW, row * m.cellH + m.cellH - h, m.cellW, h);
    }
  }
}

/** Block elements are drawn as rectangles (pixel exact, independent of font coverage). */
function drawGlyph(
  ctx: DrawContext,
  ch: number,
  x: number,
  y: number,
  m: CellMetrics,
  yPad: number,
): void {
  const { cellW: w, cellH: h } = m;
  switch (ch) {
    case 0xdb:
      ctx.fillRect(x, y, w, h);
      return;
    case 0xdc:
      ctx.fillRect(x, y + h / 2, w, h / 2);
      return;
    case 0xdf:
      ctx.fillRect(x, y, w, h / 2);
      return;
    case 0xdd:
      ctx.fillRect(x, y, w / 2, h);
      return;
    case 0xde:
      ctx.fillRect(x + w / 2, y, w / 2, h);
      return;
  }
  ctx.fillText(cp437Char(ch), x, y + yPad);
}
