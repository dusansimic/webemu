import { describe, expect, test, vi } from "vitest";
import { type DrawContext, drawScreen, measureCell } from "./screenDraw";
import { CGA_PALETTE, CP437, cp437Char, decodeAttr, unicodeToCp437 } from "./screenFont";
import { charToKeyInput, keyEventToInput, textToKeyInputs } from "./screenKeys";
import { consoleLines, findTextScreen } from "./screenView";

describe("CP437 table", () => {
  test("covers all 256 codes with spot checks", () => {
    expect(CP437).toHaveLength(256);
    expect(cp437Char(0x41)).toBe("A");
    expect(cp437Char(0x01)).toBe("☺");
    expect(cp437Char(0x7f)).toBe("⌂");
    expect(cp437Char(0x80)).toBe("Ç");
    expect(cp437Char(0xb0)).toBe("░");
    expect(cp437Char(0xc4)).toBe("─");
    expect(cp437Char(0xc9)).toBe("╔");
    expect(cp437Char(0xbb)).toBe("╗");
    expect(cp437Char(0xdb)).toBe("█");
    expect(cp437Char(0xe1)).toBe("ß");
    expect(cp437Char(0xfe)).toBe("■");
    expect(unicodeToCp437("é")).toBe(0x82);
    expect(unicodeToCp437("A")).toBe(0x41);
  });
});

describe("attribute decoding", () => {
  test("low nibble is foreground, high nibble background, no blink", () => {
    expect(decodeAttr(0x07)).toMatchObject({ fg: "#AAAAAA", bg: "#000000" });
    expect(decodeAttr(0x1f)).toMatchObject({ fg: "#FFFFFF", bg: "#0000AA" });
    expect(decodeAttr(0x6e)).toMatchObject({ fg: "#FFFF55", bg: "#AA5500" });
    // bit 7 = bright background
    expect(decodeAttr(0x87)).toMatchObject({ bgIndex: 8, bg: "#555555" });
    expect(decodeAttr(0xff).bg).toBe(CGA_PALETTE[15]);
  });
});

describe("key mapping", () => {
  const ev = (key: string, code: string, extra: Partial<Record<string, boolean>> = {}) => ({
    key,
    code,
    shiftKey: false,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    ...extra,
  });
  const map = (k: string, c: string, x: Partial<Record<string, boolean>> = {}) =>
    keyEventToInput(ev(k, c, x));

  test.each([
    ["Enter", "Enter", 0x0d, 0x1c],
    ["Backspace", "Backspace", 0x08, 0x0e],
    ["Escape", "Escape", 0x1b, 0x01],
    ["Tab", "Tab", 0x09, 0x0f],
    ["ArrowUp", "ArrowUp", 0, 0x48],
    ["ArrowDown", "ArrowDown", 0, 0x50],
    ["ArrowLeft", "ArrowLeft", 0, 0x4b],
    ["ArrowRight", "ArrowRight", 0, 0x4d],
    ["Delete", "Delete", 0, 0x53],
    ["F1", "F1", 0, 0x3b],
    ["F6", "F6", 0, 0x40],
    ["a", "KeyA", 0x61, 0x1e],
    ["Z", "KeyZ", 0x5a, 0x2c],
    ["1", "Digit1", 0x31, 0x02],
    [" ", "Space", 0x20, 0x39],
    ["é", "Quote", 0x82, 0x28],
  ])("%s -> ascii %i scan %i", (key, code, ascii, scan) => {
    const r = map(key, code);
    expect(r).toMatchObject({ ascii, scan });
  });

  test("ctrl+letter gives control codes 1..26", () => {
    expect(map("c", "KeyC", { ctrlKey: true })).toMatchObject({ ascii: 3, scan: 0x2e });
    expect(map("a", "KeyA", { ctrlKey: true })).toMatchObject({ ascii: 1 });
    expect(map("z", "KeyZ", { ctrlKey: true })).toMatchObject({ ascii: 26 });
  });

  test("alt+letter is an extended key; shift+tab too", () => {
    expect(map("a", "KeyA", { altKey: true })).toMatchObject({ ascii: 0, scan: 0x1e });
    expect(map("Tab", "Tab", { shiftKey: true })).toMatchObject({ ascii: 0, scan: 0x0f });
  });

  test("IDE and browser shortcuts and bare modifiers are not consumed", () => {
    expect(map("F5", "F5")).toBeNull();
    expect(map("F8", "F8")).toBeNull();
    expect(map("F10", "F10")).toBeNull();
    expect(map("F11", "F11", { shiftKey: true })).toBeNull();
    expect(map("r", "KeyR", { ctrlKey: true })).toBeNull();
    expect(map("c", "KeyC", { metaKey: true })).toBeNull();
    expect(map("Shift", "ShiftLeft")).toBeNull();
    expect(map("Control", "ControlLeft")).toBeNull();
  });

  test("pasted characters map to US-layout keys", () => {
    expect(charToKeyInput("A")).toMatchObject({ ascii: 0x41, scan: 0x1e, shift: true });
    expect(charToKeyInput("a")).toMatchObject({ ascii: 0x61, scan: 0x1e, shift: false });
    expect(charToKeyInput("!")).toMatchObject({ ascii: 0x21, scan: 0x02, shift: true });
    expect(charToKeyInput("\n")).toMatchObject({ ascii: 0x0d, scan: 0x1c });
    expect(charToKeyInput("\t")).toMatchObject({ ascii: 0x09, scan: 0x0f });
    expect(charToKeyInput(" ")).toMatchObject({ ascii: 0x20, scan: 0x39 });
    expect(charToKeyInput("€")).toBeUndefined();
    expect(textToKeyInputs("a\r\nb").map((k) => k.ascii)).toEqual([0x61, 0x0d, 0x62]);
  });
});

describe("views and drawing", () => {
  const view = (text: string, attr = 0x07) => {
    const cols = 10;
    const rows = 2;
    const cells = new Uint8Array(cols * rows * 2);
    for (let i = 0; i < cols * rows; i++) {
      cells[i * 2] = 0x20;
      cells[i * 2 + 1] = attr;
    }
    [...text].forEach((ch, i) => {
      cells[i * 2] = ch.charCodeAt(0);
    });
    return {
      kind: "text-screen" as const,
      cols,
      rows,
      cells,
      cursor: { row: 1, col: 2, visible: true },
    };
  };
  const mockCtx = () => {
    const ctx = {
      font: "",
      fillStyle: "",
      textBaseline: "",
      fillRect: vi.fn(),
      fillText: vi.fn(),
      measureText: vi.fn(() => ({ width: 9.6 })),
    };
    return ctx as typeof ctx & DrawContext;
  };

  test("findTextScreen picks any view of kind text-screen", () => {
    const v = view("x");
    expect(findTextScreen({ other: { kind: "x" }, tty: v })).toBe(v);
    expect(findTextScreen({ console: { lines: [] } })).toBeUndefined();
    expect(consoleLines({ console: { lines: ["a"] } })).toEqual(["a"]);
  });

  test("drawScreen paints ASCII runs, block glyphs and the cursor", () => {
    const ctx = mockCtx();
    const m = measureCell(ctx, 16, "monospace");
    expect(m.cellW).toBe(10);
    const v = view("Hello");
    v.cells[10] = 0xdb; // full block at col 5
    v.cells[11] = 0x1e;
    drawScreen(ctx, v, m, "monospace", true);
    const texts = ctx.fillText.mock.calls.map((c) => c[0]);
    expect(texts).toContain("Hello");
    // full block is a rectangle, not text
    expect(ctx.fillRect).toHaveBeenCalledWith(50, 0, 10, m.cellH);
    // cursor underline at row 1 col 2
    const h = Math.max(2, Math.round(m.cellH / 8));
    expect(ctx.fillRect).toHaveBeenCalledWith(20, m.cellH + m.cellH - h, 10, h);
  });

  test("cursor is skipped when hidden or in its off blink phase", () => {
    const ctx = mockCtx();
    const m = measureCell(ctx, 16, "monospace");
    drawScreen(ctx, view("x"), m, "monospace", false);
    const calls = ctx.fillRect.mock.calls.length;
    const v = view("x");
    v.cursor.visible = false;
    const ctx2 = mockCtx();
    drawScreen(ctx2, v, m, "monospace", true);
    expect(ctx2.fillRect.mock.calls.length).toBe(calls);
  });
});
