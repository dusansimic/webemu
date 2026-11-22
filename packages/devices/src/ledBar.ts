import { BasePortDevice, type DeviceView, laneWrite } from "./plugin";

export const LED_BAR_DEFAULT_PORT = 0x10;

export interface LedBarView extends DeviceView {
  kind: "led-bar";
  /** Number of LEDs (bit 0 is the rightmost one). */
  leds: number;
  /** Lit LEDs as a bit mask. */
  value: number;
  /** Low port; the high byte is at `port + 1`. */
  port: number;
}

/**
 * 16 LEDs on a 16-bit output port. `OUT 10h, AX` lights LED n when bit n of AX is set;
 * `OUT 10h, AL` sets LEDs 0-7 only, `OUT 11h, AL` LEDs 8-15. `IN` reads the value back.
 * Default ports 0010h (low byte) and 0011h (high byte).
 */
export class LedBar extends BasePortDevice {
  readonly kind = "led-bar";
  readonly ports: number[];
  private value = 0;

  constructor(
    readonly id = "led-bar",
    readonly name = "LED bar",
    readonly port = LED_BAR_DEFAULT_PORT,
  ) {
    super();
    this.ports = [port, port + 1];
  }

  reset(): void {
    this.value = 0;
    this.touch();
  }

  ioOut(port: number, bits: 8 | 16 | 32, v: number): void {
    const before = this.value;
    laneWrite(port, bits, v, (p, byte) => {
      if (p === this.port) this.value = (this.value & 0xff00) | byte;
      else if (p === this.port + 1) this.value = (this.value & 0x00ff) | (byte << 8);
    });
    if (this.value !== before) this.touch();
  }

  ioIn(port: number, bits: 8 | 16 | 32): number {
    const v = port === this.port + 1 ? this.value >>> 8 : this.value;
    return bits === 8 ? v & 0xff : v;
  }

  getView(): LedBarView {
    return { kind: "led-bar", leds: 16, value: this.value, port: this.port };
  }

  saveState(): { value: number } {
    return { value: this.value };
  }

  protected applyState(state: unknown): void {
    this.value = (state as { value: number }).value;
  }
}
