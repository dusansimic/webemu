import { BasePortDevice, type DeviceView, laneWrite } from "./plugin";

export const SEVEN_SEG_DEFAULT_PORT = 0x20;
export const SEVEN_SEG_DIGITS = 4;

/** Segment bit positions inside a digit byte. */
export const SEG = {
  a: 0x01,
  b: 0x02,
  c: 0x04,
  d: 0x08,
  e: 0x10,
  f: 0x20,
  g: 0x40,
  dp: 0x80,
} as const;

/** Segment patterns for the hex digits 0-F (no decimal point), handy for programs and tests. */
export const SEVEN_SEG_HEX_FONT: readonly number[] = [
  0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f, 0x77, 0x7c, 0x39, 0x5e, 0x79, 0x71,
];

export interface SevenSegView extends DeviceView {
  kind: "seven-seg";
  /** Segment byte per digit, digit 0 = leftmost. Bit 0..6 = a..g, bit 7 = decimal point. */
  digits: number[];
  port: number;
}

/**
 * 4-digit 7-segment display, one byte port per digit: ports 0020h..0023h (digit 0 = leftmost).
 * Writing a byte sets which segments are lit: bit0=a (top), bit1=b (top right), bit2=c (bottom
 * right), bit3=d (bottom), bit4=e (bottom left), bit5=f (top left), bit6=g (middle), bit7=dp.
 * A word OUT to port p also sets the digit at p+1 (high byte). `IN` reads a digit back.
 * Example: `MOV AX, 065Bh / OUT 20h, AX`: digit 0 gets 5Bh ("2"), digit 1 gets 06h ("1").
 */
export class SevenSeg extends BasePortDevice {
  readonly kind = "seven-seg";
  readonly ports: { from: number; to: number };
  private digits: number[] = new Array(SEVEN_SEG_DIGITS).fill(0);

  constructor(
    readonly id = "seven-seg",
    readonly name = "7-segment display",
    readonly port = SEVEN_SEG_DEFAULT_PORT,
  ) {
    super();
    this.ports = { from: port, to: port + SEVEN_SEG_DIGITS - 1 };
  }

  reset(): void {
    this.digits = new Array(SEVEN_SEG_DIGITS).fill(0);
    this.touch();
  }

  ioOut(port: number, bits: 8 | 16 | 32, v: number): void {
    let changed = false;
    laneWrite(port, bits, v, (p, byte) => {
      const i = p - this.port;
      if (i >= 0 && i < SEVEN_SEG_DIGITS && this.digits[i] !== byte) {
        this.digits[i] = byte;
        changed = true;
      }
    });
    if (changed) this.touch();
  }

  ioIn(port: number, bits: 8 | 16 | 32): number {
    const i = port - this.port;
    const lo = this.digits[i] ?? 0;
    if (bits === 8) return lo;
    return lo | ((this.digits[i + 1] ?? 0) << 8);
  }

  getView(): SevenSegView {
    return { kind: "seven-seg", digits: this.digits.slice(), port: this.port };
  }

  saveState(): { digits: number[] } {
    return { digits: this.digits.slice() };
  }

  protected applyState(state: unknown): void {
    this.digits = (state as { digits: number[] }).digits.slice();
  }
}
