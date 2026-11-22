import { BasePortDevice, type DeviceView } from "./plugin";

export const SWITCHES_DEFAULT_PORT = 0x30;

export interface SwitchesView extends DeviceView {
  kind: "switches";
  count: number;
  /** Switch positions as a bit mask (bit 0 = switch 0). */
  value: number;
  port: number;
  /** Whether the host may change the value (`setDeviceInput`). */
  interactive: boolean;
}

/**
 * 8 toggle switches readable on input port 0030h (bit n = switch n, 1 = on). Writes are ignored.
 * The host sets them with {@link Switches.setInput}.
 */
export class Switches extends BasePortDevice {
  readonly kind = "switches";
  readonly ports: number;
  private value = 0;

  constructor(
    readonly id = "switches",
    readonly name = "Switches",
    readonly port = SWITCHES_DEFAULT_PORT,
  ) {
    super();
    this.ports = port;
  }

  /** Switch positions survive a machine reset (they are physical). */
  reset(): void {}

  setInput(value: number): void {
    const v = value & 0xff;
    if (v === this.value) return;
    this.value = v;
    this.touch();
  }

  ioIn(_port: number, _bits: 8 | 16 | 32): number {
    return this.value;
  }

  getView(): SwitchesView {
    return { kind: "switches", count: 8, value: this.value, port: this.port, interactive: true };
  }

  saveState(): { value: number } {
    return { value: this.value };
  }

  protected applyState(state: unknown): void {
    this.value = (state as { value: number }).value;
  }
}
