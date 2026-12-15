import type { X86Cpu } from "@webemu/arch-x86";
import type { Bus } from "@webemu/emu-core";
import { peekKey, popKey } from "./keyboard";
import { BDA } from "./layout";
import { readUntil, type TextScreen, Tty } from "./screen";

/**
 * Result of an HLE service:
 * - `done`  : finished, the caller continues after the INT.
 * - `wait`  : needs input that is not there. MUST NOT have changed any state.
 * - `retry` : made progress (state written) but is not finished; the same INT runs again.
 * - `halt`  : program ended.
 */
export type HleOutcome = "done" | "wait" | "retry" | "halt" | "unknown";

export interface HleSink {
  log(message: string): void;
  warn(message: string): void;
}

const CF = 0x0001;
const ZF = 0x0040;

const bcd = (n: number) => ((Math.floor(n / 10) % 10) << 4) | (n % 10);

/** Register / memory access for handlers plus the machine services they need. */
export class Hle {
  constructor(
    readonly bus: Bus,
    readonly cpu: X86Cpu,
    readonly screen: TextScreen,
    readonly sink: HleSink,
    readonly now: () => Date,
  ) {}

  // 16-bit registers
  get ax(): number {
    return this.cpu.r[0] as number;
  }
  set ax(v: number) {
    this.cpu.r[0] = v;
  }
  get cx(): number {
    return this.cpu.r[1] as number;
  }
  set cx(v: number) {
    this.cpu.r[1] = v;
  }
  get dx(): number {
    return this.cpu.r[2] as number;
  }
  set dx(v: number) {
    this.cpu.r[2] = v;
  }
  get bx(): number {
    return this.cpu.r[3] as number;
  }
  set bx(v: number) {
    this.cpu.r[3] = v;
  }
  get bp(): number {
    return this.cpu.r[5] as number;
  }
  get es(): number {
    return this.cpu.s[0] as number;
  }
  set es(v: number) {
    this.cpu.s[0] = v;
  }
  get ds(): number {
    return this.cpu.s[3] as number;
  }

  // 8-bit halves
  get al(): number {
    return this.ax & 0xff;
  }
  set al(v: number) {
    this.ax = (this.ax & 0xff00) | (v & 0xff);
  }
  get ah(): number {
    return this.ax >> 8;
  }
  set ah(v: number) {
    this.ax = (this.ax & 0xff) | ((v & 0xff) << 8);
  }
  get bl(): number {
    return this.bx & 0xff;
  }
  get bh(): number {
    return this.bx >> 8;
  }
  set bh(v: number) {
    this.bx = (this.bx & 0xff) | ((v & 0xff) << 8);
  }
  get cl(): number {
    return this.cx & 0xff;
  }
  get ch(): number {
    return this.cx >> 8;
  }
  set cl(v: number) {
    this.cx = (this.cx & 0xff00) | (v & 0xff);
  }
  set ch(v: number) {
    this.cx = (this.cx & 0xff) | ((v & 0xff) << 8);
  }
  get dl(): number {
    return this.dx & 0xff;
  }
  set dl(v: number) {
    this.dx = (this.dx & 0xff00) | (v & 0xff);
  }
  get dh(): number {
    return this.dx >> 8;
  }
  set dh(v: number) {
    this.dx = (this.dx & 0xff) | ((v & 0xff) << 8);
  }

  setCF(on: boolean): void {
    this.cpu.flags = on ? this.cpu.flags | CF : this.cpu.flags & ~CF;
  }

  setZF(on: boolean): void {
    this.cpu.flags = on ? this.cpu.flags | ZF : this.cpu.flags & ~ZF;
  }

  /** Linear address of `seg:off`. */
  linear(seg: number, off: number): number {
    return ((seg << 4) + (off & 0xffff)) & 0xfffff;
  }

  /** Teletype the given codes on the active page and store the cursor once. */
  tty(codes: ArrayLike<number>): void {
    const t = new Tty(this.screen, this.screen.page);
    for (let i = 0; i < codes.length; i++) t.write(codes[i] as number);
    t.commit();
  }
}

// ──────────────────────────────────── INT 10h ─────────────────────────────────

function int10(c: Hle): HleOutcome {
  const s = c.screen;
  switch (c.ah) {
    case 0x00: {
      const mode = c.al & 0x7f;
      if ([0, 1, 2, 3, 7].includes(mode)) s.setMode(mode, (c.al & 0x80) === 0);
      else
        c.sink.warn(
          `INT 10h AH=00h: video mode ${mode.toString(16)}h is not supported (text only)`,
        );
      return "done";
    }
    case 0x01:
      s.setCursorType(c.cx);
      return "done";
    case 0x02:
      s.setCursor(c.bh, c.dh, c.dl);
      return "done";
    case 0x03: {
      const cur = s.getCursor(c.bh);
      c.dx = (cur.row << 8) | cur.col;
      c.cx = c.bus.read16(BDA.cursorType);
      return "done";
    }
    case 0x05:
      s.setActivePage(c.al);
      return "done";
    case 0x06:
    case 0x07:
      s.scroll(s.page, c.ah === 0x06, c.al, c.bh, c.ch, c.cl, c.dh, c.dl);
      return "done";
    case 0x08: {
      const cur = s.getCursor(c.bh);
      const cell = s.readCell(c.bh, cur.row, cur.col);
      c.ax = (cell.attr << 8) | cell.ch;
      return "done";
    }
    case 0x09:
    case 0x0a: {
      const page = c.bh & 7;
      const cur = s.getCursor(page);
      const total = s.cols * s.rows;
      let idx = cur.row * s.cols + cur.col;
      for (let n = 0; n < c.cx && idx < total; n++, idx++)
        s.writeCell(
          page,
          Math.floor(idx / s.cols),
          idx % s.cols,
          c.al,
          c.ah === 0x09 ? c.bl : undefined,
        );
      return "done";
    }
    case 0x0e:
      c.tty([c.al]);
      return "done";
    case 0x0f:
      c.ax = (s.cols << 8) | c.bus.read8(BDA.videoMode);
      c.bh = s.page;
      return "done";
    case 0x10:
      return c.al === 0x03 ? "done" : "unknown"; // blink/intensity toggle: no visible effect
    case 0x13: {
      const page = c.bh & 7;
      const withAttr = (c.al & 2) !== 0;
      const t = new Tty(s, page, c.dh, c.dl);
      let addr = c.linear(c.es, c.bp);
      for (let i = 0; i < c.cx; i++) {
        const ch = c.bus.read8(addr++);
        const attr = withAttr ? c.bus.read8(addr++) : c.bl;
        t.write(ch, attr);
      }
      if (c.al & 1) t.commit();
      return "done";
    }
    default:
      return "unknown";
  }
}

// ──────────────────────────────── INT 11h/12h/13h/15h ─────────────────────────

function int11(c: Hle): HleOutcome {
  c.ax = c.bus.read16(BDA.equipment);
  return "done";
}

function int12(c: Hle): HleOutcome {
  c.ax = c.bus.read16(BDA.memorySizeKb);
  return "done";
}

function int13(c: Hle): HleOutcome {
  if (c.ah === 0x00) {
    c.ah = 0;
    c.setCF(false);
    return "done";
  }
  c.sink.warn(`INT 13h AH=${hex(c.ah)}: no floppy drive is attached yet (returning error)`);
  c.ah = 0x01; // invalid function / command
  c.setCF(true);
  return "done";
}

function int15(c: Hle): HleOutcome {
  if (c.ah === 0x86) {
    c.setCF(false);
    return "done";
  }
  return "unknown";
}

// ──────────────────────────────────── INT 16h ─────────────────────────────────

function int16(c: Hle): HleOutcome {
  switch (c.ah) {
    case 0x00:
    case 0x10: {
      if (peekKey(c.bus) < 0) return "wait";
      c.ax = popKey(c.bus);
      return "done";
    }
    case 0x01:
    case 0x11: {
      const w = peekKey(c.bus);
      if (w < 0) c.setZF(true);
      else {
        c.setZF(false);
        c.ax = w;
      }
      return "done";
    }
    case 0x02:
      c.al = 0; // no shift/ctrl/alt state tracked
      return "done";
    default:
      return "unknown";
  }
}

// ──────────────────────────────────── INT 1Ah ─────────────────────────────────

function int1a(c: Hle): HleOutcome {
  const d = c.now();
  switch (c.ah) {
    case 0x00: {
      const ms =
        ((d.getHours() * 60 + d.getMinutes()) * 60 + d.getSeconds()) * 1000 + d.getMilliseconds();
      const ticks = Math.floor(ms * 0.0182065);
      c.cx = (ticks >>> 16) & 0xffff;
      c.dx = ticks & 0xffff;
      c.al = 0;
      return "done";
    }
    case 0x02:
      c.ch = bcd(d.getHours());
      c.cl = bcd(d.getMinutes());
      c.dh = bcd(d.getSeconds());
      c.dl = 0;
      c.setCF(false);
      return "done";
    case 0x04: {
      const y = d.getFullYear();
      c.ch = bcd(Math.floor(y / 100));
      c.cl = bcd(y % 100);
      c.dh = bcd(d.getMonth() + 1);
      c.dl = bcd(d.getDate());
      c.setCF(false);
      return "done";
    }
    default:
      return "unknown";
  }
}

// ──────────────────────────────────── INT 21h ─────────────────────────────────

/** Echo a key the way DOS does: extended keys (ascii 0) produce nothing. */
function readChar(c: Hle, echo: boolean): HleOutcome {
  if (peekKey(c.bus) < 0) return "wait";
  const ascii = popKey(c.bus) & 0xff;
  c.al = ascii;
  if (echo && ascii !== 0) c.tty([ascii]);
  return "done";
}

/** Buffered line input. State lives in the buffer (count in byte 1) plus the BDA marker. */
function bufferedInput(c: Hle): HleOutcome {
  const bus = c.bus;
  const buf = c.linear(c.ds, c.dx);
  const max = bus.read8(buf);
  if (max === 0) {
    c.sink.warn("INT 21h AH=0Ah: the buffer size (byte 0 at DS:DX) is 0, so no input is read");
    return "done";
  }
  const marker = bus.read32(BDA.lineInputMarker);
  const resuming = marker === buf + 1;
  if (peekKey(bus) < 0) return "wait";
  let count = resuming ? Math.min(bus.read8(buf + 1), max - 1) : 0;
  if (!resuming) bus.write32(BDA.lineInputMarker, buf + 1);
  const tty = new Tty(c.screen, c.screen.page);
  let finished = false;
  for (let k = popKey(bus); k >= 0; k = finished ? -1 : popKey(bus)) {
    const ch = k & 0xff;
    if (ch === 13) {
      bus.write8(buf + 2 + count, 13);
      tty.write(13);
      tty.write(10);
      finished = true;
    } else if (ch === 8) {
      if (count > 0) {
        count--;
        tty.write(8);
        tty.write(0x20);
        tty.write(8);
      }
    } else if (ch === 27) {
      while (count > 0) {
        count--;
        tty.write(8);
        tty.write(0x20);
        tty.write(8);
      }
    } else if (ch >= 32 && count < max - 1) {
      bus.write8(buf + 2 + count, ch);
      count++;
      tty.write(ch);
    }
  }
  tty.commit();
  bus.write8(buf + 1, count);
  if (finished) {
    bus.write32(BDA.lineInputMarker, 0);
    return "done";
  }
  return "retry";
}

function int21(c: Hle): HleOutcome {
  const bus = c.bus;
  switch (c.ah) {
    case 0x01:
      return readChar(c, true);
    case 0x02:
      c.tty([c.dl]);
      c.al = c.dl;
      return "done";
    case 0x06:
      if (c.dl === 0xff) {
        const w = peekKey(bus);
        if (w < 0) {
          c.setZF(true);
          c.al = 0;
        } else {
          popKey(bus);
          c.setZF(false);
          c.al = w & 0xff;
        }
      } else {
        c.tty([c.dl]);
        c.al = c.dl;
      }
      return "done";
    case 0x07:
    case 0x08:
      return readChar(c, false);
    case 0x09:
      c.tty(readUntil(bus, c.linear(c.ds, c.dx), 0x24));
      c.al = 0x24;
      return "done";
    case 0x0a:
      return bufferedInput(c);
    case 0x0b:
      c.al = peekKey(bus) < 0 ? 0 : 0xff;
      return "done";
    case 0x25: {
      const a = c.al * 4;
      bus.write16(a, c.dx);
      bus.write16(a + 2, c.ds);
      return "done";
    }
    case 0x2a: {
      const d = c.now();
      c.al = d.getDay();
      c.cx = d.getFullYear();
      c.dh = d.getMonth() + 1;
      c.dl = d.getDate();
      return "done";
    }
    case 0x2c: {
      const d = c.now();
      c.ch = d.getHours();
      c.cl = d.getMinutes();
      c.dh = d.getSeconds();
      c.dl = Math.floor(d.getMilliseconds() / 10);
      return "done";
    }
    case 0x30:
      c.ax = 0x0005; // DOS 5.0 (AL major, AH minor)
      c.bx = 0;
      c.cx = 0;
      return "done";
    case 0x35: {
      const a = c.al * 4;
      c.bx = bus.read16(a);
      c.es = bus.read16(a + 2);
      return "done";
    }
    case 0x4c:
      c.sink.log(`Program terminated (exit code ${c.al}).`);
      return "halt";
    default:
      return "unknown";
  }
}

function int20(c: Hle): HleOutcome {
  c.sink.log("Program terminated (INT 20h).");
  return "halt";
}

function int19(c: Hle): HleOutcome {
  c.sink.log("INT 19h: bootstrap reload is not supported; machine halted.");
  return "halt";
}

const hex = (n: number) => `${n.toString(16).toUpperCase().padStart(2, "0")}h`;

/** Handler per vector (undefined: vector is not HLE-handled). */
export type HleHandler = (c: Hle) => HleOutcome;
export const HLE_HANDLERS: (HleHandler | undefined)[] = [];
HLE_HANDLERS[0x10] = int10;
HLE_HANDLERS[0x11] = int11;
HLE_HANDLERS[0x12] = int12;
HLE_HANDLERS[0x13] = int13;
HLE_HANDLERS[0x15] = int15;
HLE_HANDLERS[0x16] = int16;
HLE_HANDLERS[0x19] = int19;
HLE_HANDLERS[0x1a] = int1a;
HLE_HANDLERS[0x20] = int20;
HLE_HANDLERS[0x21] = int21;
