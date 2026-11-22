import type { BasicBus, Device, IoBits, PortSpec } from "@webemu/emu-core";

/**
 * Device plugin API.
 *
 * A device is a plain emu-core {@link Device} plus a few conventions:
 *  - it lives on I/O ports (`ports`) and is wired with {@link mapPortDevice};
 *  - `getView()` returns a serializable {@link DeviceView}; the UI picks a renderer by `kind`
 *    and falls back to a JSON view for kinds it does not know;
 *  - its registers are a small plain object exposed through `saveState`/`restoreState`.
 *    `version` is a counter that grows with every state change, which lets a {@link DeviceSet}
 *    cache snapshots so that running the debugger does not allocate per instruction.
 */
export interface DeviceView {
  kind: string;
  [key: string]: unknown;
}

export interface PortDevice extends Device {
  /** Ports the device answers (a word access at `p` also covers `p + 1`, as on real x86 buses). */
  readonly ports: PortSpec;
  /** Increases on every state change (including `restoreState`). */
  readonly version: number;
  getView(): DeviceView;
  saveState(): unknown;
  restoreState(state: unknown): void;
  /** Optional host-driven input (switches, buttons): the UI/test sets the value. */
  setInput?(value: number): void;
}

export interface DeviceViewEntry {
  id: string;
  name: string;
  view: DeviceView;
}

/** Route `device.ports` on `bus` to the device. */
export function mapPortDevice(bus: BasicBus, device: PortDevice): void {
  bus.mapIo(device, device.ports);
}

/** Split a (possibly 16-bit) port access into the byte lanes it touches. */
export function laneWrite(
  port: number,
  bits: IoBits,
  v: number,
  write: (port: number, byte: number) => void,
): void {
  write(port, v & 0xff);
  if (bits >= 16) write(port + 1, (v >>> 8) & 0xff);
}

/** Base class: keeps the version counter. */
export abstract class BasePortDevice implements PortDevice {
  abstract readonly id: string;
  abstract readonly name: string;
  abstract readonly kind: string;
  abstract readonly ports: PortSpec;
  private v = 0;

  get version(): number {
    return this.v;
  }

  protected touch(): void {
    this.v++;
  }

  abstract reset(): void;
  abstract getView(): DeviceView;
  abstract saveState(): unknown;
  protected abstract applyState(state: unknown): void;

  restoreState(state: unknown): void {
    this.applyState(state);
    this.touch();
  }
}

/**
 * A group of port devices: wiring, views and journal-friendly state snapshots.
 * `saveState()` returns the same (immutable) object until some device changed.
 */
export class DeviceSet {
  private cache: { sig: number; snapshot: Record<string, unknown> } | null = null;

  constructor(readonly devices: readonly PortDevice[]) {}

  mapAll(bus: BasicBus): void {
    for (const d of this.devices) mapPortDevice(bus, d);
  }

  reset(): void {
    for (const d of this.devices) d.reset();
    this.cache = null;
  }

  get(id: string): PortDevice | undefined {
    return this.devices.find((d) => d.id === id);
  }

  views(): DeviceViewEntry[] {
    return this.devices.map((d) => ({ id: d.id, name: d.name, view: d.getView() }));
  }

  /** Deliver host input to a device. Returns false for unknown devices / devices without input. */
  setInput(id: string, value: number): boolean {
    const d = this.get(id);
    if (!d?.setInput) return false;
    d.setInput(value);
    return true;
  }

  private signature(): number {
    let s = 0;
    for (const d of this.devices) s = (s * 31 + d.version) | 0;
    return s;
  }

  saveState(): Record<string, unknown> {
    const sig = this.signature();
    if (this.cache && this.cache.sig === sig) return this.cache.snapshot;
    const snapshot: Record<string, unknown> = {};
    for (const d of this.devices) snapshot[d.id] = d.saveState();
    this.cache = { sig, snapshot };
    return snapshot;
  }

  restoreState(state: unknown): void {
    const snap = state as Record<string, unknown> | undefined;
    if (!snap) return;
    for (const d of this.devices) if (d.id in snap) d.restoreState(snap[d.id]);
    this.cache = { sig: this.signature(), snapshot: snap };
  }
}
