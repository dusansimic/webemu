/**
 * Structural view types of virtual devices. The Devices panel renders each device by `view.kind`;
 * unknown kinds fall back to JSON. Nothing here depends on a concrete architecture or machine.
 */

export interface DeviceEntry {
  id: string;
  name: string;
  view: { kind: string; [key: string]: unknown };
}

export interface LedBarViewLike {
  kind: "led-bar";
  leds: number;
  value: number;
  port?: number;
}

export interface SevenSegViewLike {
  kind: "seven-seg";
  /** Segment byte per digit (bit 0..6 = a..g, bit 7 = decimal point), leftmost first. */
  digits: number[];
  port?: number;
}

export interface SwitchesViewLike {
  kind: "switches";
  count: number;
  value: number;
  port?: number;
  interactive?: boolean;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

/** Extract well-formed device entries from a machine's `views` record (`views.devices`). */
export function findDevices(views: Record<string, unknown> | undefined): DeviceEntry[] {
  const list = views?.devices;
  if (!Array.isArray(list)) return [];
  const out: DeviceEntry[] = [];
  for (const e of list) {
    if (!isObj(e) || typeof e.id !== "string" || !isObj(e.view)) continue;
    if (typeof e.view.kind !== "string") continue;
    out.push({
      id: e.id,
      name: typeof e.name === "string" ? e.name : e.id,
      view: e.view as DeviceEntry["view"],
    });
  }
  return out;
}

export const isLedBar = (v: DeviceEntry["view"]): v is DeviceEntry["view"] & LedBarViewLike =>
  v.kind === "led-bar" && typeof v.leds === "number" && typeof v.value === "number";

export const isSevenSeg = (v: DeviceEntry["view"]): v is DeviceEntry["view"] & SevenSegViewLike =>
  v.kind === "seven-seg" && Array.isArray(v.digits);

export const isSwitches = (v: DeviceEntry["view"]): v is DeviceEntry["view"] & SwitchesViewLike =>
  v.kind === "switches" && typeof v.count === "number" && typeof v.value === "number";

/** Lit LEDs, most significant first (so the display reads like a binary number). */
export function ledBits(v: LedBarViewLike): { bit: number; on: boolean }[] {
  const out: { bit: number; on: boolean }[] = [];
  for (let b = v.leds - 1; b >= 0; b--) out.push({ bit: b, on: ((v.value >>> b) & 1) === 1 });
  return out;
}

export const SEGMENT_NAMES = ["a", "b", "c", "d", "e", "f", "g", "dp"] as const;

/** Which of the 8 segments (a-g, dp) of a digit byte are lit. */
export function litSegments(byte: number): Record<(typeof SEGMENT_NAMES)[number], boolean> {
  const r = {} as Record<(typeof SEGMENT_NAMES)[number], boolean>;
  SEGMENT_NAMES.forEach((n, i) => {
    r[n] = ((byte >>> i) & 1) === 1;
  });
  return r;
}

const hex = (n: number, w: number) => n.toString(16).toUpperCase().padStart(w, "0");

/** `0010h`-style port text. */
export const portText = (p: number | undefined) => (p === undefined ? "" : `${hex(p, 4)}h`);
