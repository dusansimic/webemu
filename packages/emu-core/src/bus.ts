import type { Bus, Device, Endianness, IoBits, Memory, ReadOnlyBus, WriteObserver } from "./types";

export interface BasicBusOptions {
  endianness: Endianness;
  addressBits: number;
}

/** Ports a device answers: one port, a list, or an inclusive range. */
export type PortSpec = number | number[] | { from: number; to: number };

interface MmioRange {
  start: number;
  end: number; // exclusive
  device: Device;
}

function ioMask(bits: IoBits): number {
  return bits === 32 ? 0xffffffff : (1 << bits) - 1;
}

/**
 * Bus over a {@link Memory}, with port I/O devices and memory-mapped devices.
 * MMIO ranges take priority over memory. Addresses wrap within the address space.
 */
export class BasicBus implements Bus {
  readonly endianness: Endianness;
  readonly addressBits: number;
  private readonly space: number;
  private readonly little: boolean;
  private readonly ports = new Map<number, Device>();
  private mmio: MmioRange[] = [];
  private observer: WriteObserver | null = null;

  constructor(
    readonly memory: Memory,
    opts: BasicBusOptions,
  ) {
    this.endianness = opts.endianness;
    this.addressBits = opts.addressBits;
    this.space = 2 ** opts.addressBits;
    this.little = opts.endianness === "little";
  }

  /** Route port I/O for `ports` to `device`. */
  mapIo(device: Device, ports: PortSpec): void {
    if (typeof ports === "number") this.ports.set(ports, device);
    else if (Array.isArray(ports)) for (const p of ports) this.ports.set(p, device);
    else for (let p = ports.from; p <= ports.to; p++) this.ports.set(p, device);
  }

  /** Route memory accesses in `[start, start+len)` to `device.mmioRead/mmioWrite`. */
  mapMmio(device: Device, start: number, len: number): void {
    this.mmio.push({ start, end: start + len, device });
  }

  unmapAll(): void {
    this.ports.clear();
    this.mmio = [];
  }

  setWriteObserver(fn: WriteObserver | null): void {
    this.observer = fn;
  }

  private wrap(addr: number): number {
    if (addr >= 0 && addr < this.space) return addr;
    const m = addr % this.space;
    return m < 0 ? m + this.space : m;
  }

  private findMmio(a: number): MmioRange | undefined {
    for (const r of this.mmio) if (a >= r.start && a < r.end) return r;
    return undefined;
  }

  read8(addr: number): number {
    const a = this.wrap(addr);
    if (this.mmio.length > 0) {
      const r = this.findMmio(a);
      if (r) return (r.device.mmioRead?.(a - r.start) ?? 0) & 0xff;
    }
    return this.memory.read8(a);
  }

  /** Side-effect-free byte read: MMIO devices answer via `mmioPeek`, else 0xFF. */
  peek8(addr: number): number {
    const a = this.wrap(addr);
    if (this.mmio.length > 0) {
      const r = this.findMmio(a);
      if (r) return r.device.mmioPeek ? r.device.mmioPeek(a - r.start) & 0xff : 0xff;
    }
    return this.memory.read8(a);
  }

  peekBytes(addr: number, len: number): Uint8Array {
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i++) out[i] = this.peek8(addr + i);
    return out;
  }

  write8(addr: number, v: number): void {
    const a = this.wrap(addr);
    const b = v & 0xff;
    if (this.mmio.length > 0) {
      const r = this.findMmio(a);
      if (r) {
        r.device.mmioWrite?.(a - r.start, b);
        return;
      }
    }
    if (this.observer) this.observer(a, this.memory.read8(a));
    this.memory.write8(a, b);
  }

  read16(addr: number): number {
    const b0 = this.read8(addr);
    const b1 = this.read8(addr + 1);
    return this.little ? b0 | (b1 << 8) : (b0 << 8) | b1;
  }

  write16(addr: number, v: number): void {
    if (this.little) {
      this.write8(addr, v);
      this.write8(addr + 1, v >>> 8);
    } else {
      this.write8(addr, v >>> 8);
      this.write8(addr + 1, v);
    }
  }

  read32(addr: number): number {
    const b0 = this.read8(addr);
    const b1 = this.read8(addr + 1);
    const b2 = this.read8(addr + 2);
    const b3 = this.read8(addr + 3);
    return (
      (this.little
        ? b0 | (b1 << 8) | (b2 << 16) | (b3 << 24)
        : (b0 << 24) | (b1 << 16) | (b2 << 8) | b3) >>> 0
    );
  }

  write32(addr: number, v: number): void {
    for (let i = 0; i < 4; i++) {
      const shift = this.little ? i * 8 : (3 - i) * 8;
      this.write8(addr + i, v >>> shift);
    }
  }

  readBytes(addr: number, len: number): Uint8Array {
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i++) out[i] = this.read8(addr + i);
    return out;
  }

  writeBytes(addr: number, bytes: Uint8Array): void {
    for (let i = 0; i < bytes.length; i++) this.write8(addr + i, bytes[i] ?? 0);
  }

  ioIn(port: number, bits: IoBits): number {
    const d = this.ports.get(port);
    if (!d?.ioIn) return ioMask(bits); // open bus
    return d.ioIn(port, bits) & ioMask(bits);
  }

  ioOut(port: number, bits: IoBits, v: number): void {
    this.ports.get(port)?.ioOut?.(port, bits, v & ioMask(bits));
  }
}

/**
 * Read-only view of `bus` whose reads never trigger device side effects (they go through
 * `peekBytes` when the bus has it). Endianness follows `endianness`.
 */
export function peekView(bus: ReadOnlyBus, endianness: Endianness): ReadOnlyBus {
  const little = endianness === "little";
  const bytes = (addr: number, len: number): Uint8Array =>
    bus.peekBytes ? bus.peekBytes(addr, len) : bus.readBytes(addr, len);
  const word = (addr: number, n: number): number => {
    const b = bytes(addr, n);
    let v = 0;
    for (let i = 0; i < n; i++) {
      const byte = b[little ? n - 1 - i : i] ?? 0;
      v = v * 256 + byte;
    }
    return v;
  };
  return {
    read8: (addr) => bytes(addr, 1)[0] ?? 0,
    read16: (addr) => word(addr, 2),
    read32: (addr) => word(addr, 4),
    readBytes: bytes,
    peekBytes: bytes,
  };
}
