import type { KeyInput } from "@webemu/emu-core";
import { unicodeToCp437 } from "./screenFont";

/** Set-1 scan codes (US layout) by `KeyboardEvent.code`. */
export const SCAN_BY_CODE: Readonly<Record<string, number>> = (() => {
  const t: Record<string, number> = {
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
    F11: 0x57,
    F12: 0x58,
  };
  "QWERTYUIOP".split("").forEach((c, i) => {
    t[`Key${c}`] = 0x10 + i;
  });
  "ASDFGHJKL".split("").forEach((c, i) => {
    t[`Key${c}`] = 0x1e + i;
  });
  "ZXCVBNM".split("").forEach((c, i) => {
    t[`Key${c}`] = 0x2c + i;
  });
  for (let d = 1; d <= 9; d++) t[`Digit${d}`] = 0x01 + d;
  t.Digit0 = 0x0b;
  for (let f = 1; f <= 10; f++) t[`F${f}`] = 0x3a + f;
  return t;
})();

/** Keys without an ASCII code (ascii 0, scan only). */
const EXTENDED = new Set([
  "Home",
  "ArrowUp",
  "PageUp",
  "ArrowLeft",
  "ArrowRight",
  "End",
  "ArrowDown",
  "PageDown",
  "Insert",
  "Delete",
  ...Array.from({ length: 12 }, (_, i) => `F${i + 1}`),
]);

/** Fixed ASCII per named key. */
const NAMED_ASCII: Readonly<Record<string, number>> = {
  Enter: 0x0d,
  Backspace: 0x08,
  Escape: 0x1b,
  Tab: 0x09,
};

const MODIFIER_KEYS = new Set([
  "Shift",
  "Control",
  "Alt",
  "AltGraph",
  "Meta",
  "CapsLock",
  "NumLock",
  "ScrollLock",
  "OS",
  "Dead",
  "Unidentified",
  "ContextMenu",
]);

/** IDE-level shortcuts that must keep working while the screen has focus. */
const PASS_THROUGH_FKEYS = new Set(["F5", "F7", "F8", "F9", "F10", "F12"]);
/** Browser shortcuts (with Ctrl): reload, tabs, find, print, save, open, view-source, paste... */
const PASS_THROUGH_CTRL = new Set(["r", "t", "w", "n", "l", "f", "p", "s", "o", "u", "v", "q"]);

export interface KeyEventLike {
  key: string;
  code: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
}

/** True when the event belongs to the IDE/browser and must not be consumed by the screen. */
export function isHostShortcut(e: KeyEventLike): boolean {
  if (e.metaKey) return true;
  if (PASS_THROUGH_FKEYS.has(e.key)) return true;
  if (e.key === "F11" && e.shiftKey) return true;
  if (e.ctrlKey && !e.altKey && PASS_THROUGH_CTRL.has(e.key.toLowerCase())) return true;
  if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) return true;
  return false;
}

/**
 * Translate a keydown into a BIOS-style key (`ascii`, `scan`). Returns null for bare modifiers,
 * unknown keys and shortcuts that belong to the IDE/browser (the caller must not preventDefault).
 */
export function keyEventToInput(e: KeyEventLike): KeyInput | null {
  if (MODIFIER_KEYS.has(e.key) || isHostShortcut(e)) return null;
  const base = { key: e.key, code: e.code, shift: e.shiftKey, ctrl: e.ctrlKey, alt: e.altKey };
  let scan = SCAN_BY_CODE[e.code] ?? 0;
  let ascii = 0;

  if (EXTENDED.has(e.key)) {
    return scan ? { ...base, ascii: 0, scan } : null;
  }
  const named = NAMED_ASCII[e.key];
  if (named !== undefined) {
    // Shift+Tab is an extended key (0,0x0F), like on a real PC
    ascii = e.key === "Tab" && e.shiftKey ? 0 : named;
    // Ctrl+Backspace/Enter keep the base codes (0x7F / 0x0A on real hardware): keep simple
    return { ...base, ascii, scan: scan || (e.key === "Tab" ? 0x0f : 0) };
  }
  if (e.key.length !== 1) return null;

  const ch = e.key;
  const cc = ch.charCodeAt(0);
  if (cc < 0x80) ascii = cc;
  else ascii = unicodeToCp437(ch) ?? 0;
  if (e.ctrlKey && !e.altKey) {
    const up = ch.toUpperCase().charCodeAt(0);
    if (up >= 0x40 && up <= 0x5f) ascii = up & 0x1f;
    else if (ch === " ") ascii = 0x20;
  } else if (e.altKey && !e.ctrlKey) {
    ascii = 0; // Alt+key is an extended key
  }
  if (!ascii && !scan) return null;
  if (ch === " " && !scan) scan = 0x39;
  return { ...base, ascii, scan };
}

// ─────────────────────────────── pasted characters ───────────────────────────────

const ROWS: [plain: string, shifted: string][] = [
  ["`1234567890-=", "~!@#$%^&*()_+"],
  ["qwertyuiop[]", "QWERTYUIOP{}"],
  ["asdfghjkl;'", 'ASDFGHJKL:"'],
  ["\\zxcvbnm,./", "|ZXCVBNM<>?"],
];

const CHAR_CODES: Record<string, string> = {
  "`": "Backquote",
  "-": "Minus",
  "=": "Equal",
  "[": "BracketLeft",
  "]": "BracketRight",
  ";": "Semicolon",
  "'": "Quote",
  "\\": "Backslash",
  ",": "Comma",
  ".": "Period",
  "/": "Slash",
  " ": "Space",
};

const CHAR_TABLE = new Map<string, { code: string; scan: number; shift: boolean }>();
(() => {
  const add = (ch: string, code: string, shift: boolean) => {
    CHAR_TABLE.set(ch, { code, scan: SCAN_BY_CODE[code] ?? 0, shift });
  };
  for (const [plain, shifted] of ROWS) {
    for (let i = 0; i < plain.length; i++) {
      const p = plain.charAt(i);
      const s = shifted.charAt(i);
      const code = CHAR_CODES[p] ?? (/[0-9]/.test(p) ? `Digit${p}` : `Key${p.toUpperCase()}`);
      add(p, code, false);
      add(s, code, true);
    }
  }
  add(" ", "Space", false);
})();

/**
 * Key press for one pasted character (US layout), or undefined when it cannot be typed.
 * `\n` and `\r` become Enter, `\t` Tab; characters outside ASCII use the CP437 table.
 */
export function charToKeyInput(ch: string): KeyInput | undefined {
  const mk = (key: string, code: string, ascii: number, scan: number, shift = false): KeyInput => ({
    key,
    code,
    ascii,
    scan,
    shift,
    ctrl: false,
    alt: false,
  });
  if (ch === "\n" || ch === "\r") return mk("Enter", "Enter", 0x0d, 0x1c);
  if (ch === "\t") return mk("Tab", "Tab", 0x09, 0x0f);
  const hit = CHAR_TABLE.get(ch);
  if (hit) return mk(ch, hit.code, ch.charCodeAt(0), hit.scan, hit.shift);
  const cp = unicodeToCp437(ch);
  if (cp !== undefined && cp >= 0x80) return mk(ch, "", cp, 0);
  return undefined;
}

/** Key presses for a whole text; CRLF counts once, unsupported characters are skipped. */
export function textToKeyInputs(text: string): KeyInput[] {
  const out: KeyInput[] = [];
  const chars = Array.from(text.replace(/\r\n/g, "\n"));
  for (const ch of chars) {
    const k = charToKeyInput(ch);
    if (k) out.push(k);
  }
  return out;
}
