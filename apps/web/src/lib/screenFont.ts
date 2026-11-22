/** CP437 glyph table, CGA palette and attribute decoding for text-mode screens. */

/** Unicode character for each CP437 code 0x00-0xFF (NUL is shown as a blank). */
export const CP437: readonly string[] = Array.from(
  [
    // 0x00-0x1F: the graphic glyphs the IBM PC shows for control codes
    " ☺☻♥♦♣♠•◘○◙♂♀♪♫☼►◄↕‼¶§▬↨↑↓→←∟↔▲▼",
    // 0x20-0x7F
    ` !"#$%&'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_\`abcdefghijklmnopqrstuvwxyz{|}~⌂`,
    // 0x80-0xFF
    "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ",
  ].join(""),
);

/** Glyph (Unicode string) for a character code. */
export function cp437Char(code: number): string {
  return CP437[code & 0xff] ?? " ";
}

/** Reverse lookup used to turn typed Unicode characters into CP437 codes. */
const REVERSE = new Map<string, number>();
CP437.forEach((ch, i) => {
  // keep the lowest code for duplicates (blank / NBSP)
  if (i >= 0x20 && !REVERSE.has(ch)) REVERSE.set(ch, i);
});

export function unicodeToCp437(ch: string): number | undefined {
  return REVERSE.get(ch);
}

/** Standard CGA/VGA 16-colour palette (index = colour number, brown at 6). */
export const CGA_PALETTE: readonly string[] = [
  "#000000",
  "#0000AA",
  "#00AA00",
  "#00AAAA",
  "#AA0000",
  "#AA00AA",
  "#AA5500",
  "#AAAAAA",
  "#555555",
  "#5555FF",
  "#55FF55",
  "#55FFFF",
  "#FF5555",
  "#FF55FF",
  "#FFFF55",
  "#FFFFFF",
];

export interface DecodedAttr {
  fg: string;
  bg: string;
  fgIndex: number;
  bgIndex: number;
}

/**
 * Attribute byte: low nibble foreground, high nibble background. Bit 7 is treated as
 * "bright background" (no blinking), so all 16 colours are available as background.
 */
export function decodeAttr(attr: number): DecodedAttr {
  const fgIndex = attr & 0x0f;
  const bgIndex = (attr >> 4) & 0x0f;
  return {
    fg: CGA_PALETTE[fgIndex] ?? "#AAAAAA",
    bg: CGA_PALETTE[bgIndex] ?? "#000000",
    fgIndex,
    bgIndex,
  };
}

/** Monospace stack used for the screen; box-drawing glyphs exist in all of these. */
export const SCREEN_FONT_FAMILY =
  '"DejaVu Sans Mono", "Cascadia Mono", "Liberation Mono", Menlo, Consolas, "Courier New", monospace';
