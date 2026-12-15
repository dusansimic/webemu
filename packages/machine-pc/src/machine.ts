import type { X86Cpu } from "@webemu/arch-x86";
import { createDefaultDevices, DeviceSet, type DeviceViewEntry } from "@webemu/devices";
import {
  type ArchPlugin,
  type AssembledProgram,
  BasicBus,
  type Device,
  FlatMemory,
  type KeyInput,
  type Machine,
  type MachineProfile,
  type StepResult,
} from "@webemu/emu-core";
import { HLE_HANDLERS, Hle, type HleHandler } from "./hle";
import { initKeyboardBuffer, keyWord, pushKey } from "./keyboard";
import {
  BDA,
  IRET_OPCODE,
  MEMORY_SIZE,
  MEMORY_TOP_SEGMENT,
  PAGE_COUNT,
  PAGE_STRIDE,
  ROWS,
  STUB_LINEAR,
  STUB_OFFSET,
  STUB_SEG,
  VIDEO_BASE,
} from "./layout";
import { DEFAULT_ATTR, TextScreen } from "./screen";

export const PC_DOS_MACHINE_ID = "pc-dos";

/** Structural description of the text screen; the UI depends only on this shape. */
export interface TextScreenView {
  kind: "text-screen";
  cols: number;
  rows: number;
  /** char, attribute pairs of the active page; length `cols * rows * 2`. */
  cells: Uint8Array;
  cursor: { row: number; col: number; visible: boolean };
  page: number;
  mode: number;
}

export type PcDosViews = {
  screen: TextScreenView;
  console: { lines: string[] };
  /** Virtual devices on I/O ports; the UI renders each by `view.kind`. */
  devices: DeviceViewEntry[];
};

export interface PcDosOptions {
  /** Clock used by the date/time services (default `new Date()`). */
  now?: () => Date;
}

const MAX_LOG_LINES = 200;
const IF_FLAG = 0x0200;
/** Status flags a service may change (CF PF AF ZF SF OF). */
const STATUS_FLAGS = 0x08d5;

const HANDLED = new Uint8Array(256);
HLE_HANDLERS.forEach((h, v) => {
  if (h) HANDLED[v] = 1;
});

/**
 * IBM-PC-like machine with a DOS/BIOS environment emulated in TypeScript (HLE).
 *
 * Interrupt vectors all point at one-byte IRET stubs in F000h. `step()` intercepts `INT n`
 * (when the vector still points at its stub) and execution that reaches a stub, runs the
 * service atomically and continues as if the INT had executed and returned. Persistent state
 * lives only in emulated memory, so the debugger journal makes step-back exact.
 */
export class PcDosMachine implements Machine {
  readonly bus: BasicBus;
  readonly cpu: X86Cpu;
  readonly memory: FlatMemory;
  readonly devices: Device[];
  private readonly deviceSet: DeviceSet;
  private readonly screen: TextScreen;
  private readonly hle: Hle;
  private lines: string[] = [];
  private warned = new Set<string>();
  private lastWait = "";

  constructor(
    readonly arch: ArchPlugin,
    opts: PcDosOptions = {},
  ) {
    this.memory = new FlatMemory(MEMORY_SIZE);
    this.bus = new BasicBus(this.memory, { endianness: "little", addressBits: 20 });
    this.deviceSet = new DeviceSet(createDefaultDevices());
    this.deviceSet.mapAll(this.bus);
    this.devices = [...this.deviceSet.devices];
    this.cpu = arch.createCpu(this.bus) as X86Cpu;
    this.screen = new TextScreen(this.bus);
    this.hle = new Hle(
      this.bus,
      this.cpu,
      this.screen,
      { log: (m) => this.log(m), warn: (m) => this.warnOnce(m) },
      opts.now ?? (() => new Date()),
    );
    this.reset();
  }

  // ─────────────────────────────────── logging ──────────────────────────────────

  private log(message: string): void {
    if (this.lines[this.lines.length - 1] === message) return;
    this.lines.push(message);
    if (this.lines.length > MAX_LOG_LINES) this.lines.splice(0, this.lines.length - MAX_LOG_LINES);
  }

  private warnOnce(message: string): void {
    if (this.warned.has(message)) return;
    this.warned.add(message);
    this.log(`warning: ${message}`);
  }

  // ─────────────────────────────────── reset/load ───────────────────────────────

  reset(): void {
    const mem = this.memory;
    mem.data.fill(0);
    this.cpu.reset();
    this.lines = [];
    this.warned.clear();
    this.lastWait = "";
    this.deviceSet.reset();
    // IVT: every vector -> its IRET stub.
    for (let v = 0; v < 256; v++) {
      mem.write8(v * 4, (STUB_OFFSET + v) & 0xff);
      mem.write8(v * 4 + 1, (STUB_OFFSET + v) >> 8);
      mem.write8(v * 4 + 2, STUB_SEG & 0xff);
      mem.write8(v * 4 + 3, STUB_SEG >> 8);
      mem.write8(STUB_LINEAR + v, IRET_OPCODE);
    }
    mem.write8(0xffff0, 0xf4); // reset vector: HLT
    // BDA
    const w16 = (a: number, v: number) => {
      mem.write8(a, v & 0xff);
      mem.write8(a + 1, (v >> 8) & 0xff);
    };
    w16(BDA.equipment, 0x0021); // bit 0: one floppy; bits 5-4 = 10b: 80x25 colour
    w16(BDA.memorySizeKb, 640);
    initKeyboardBuffer(mem);
    mem.write8(BDA.videoMode, 3);
    w16(BDA.columns, 80);
    w16(BDA.pageSize, PAGE_STRIDE);
    w16(BDA.pageStart, 0);
    w16(BDA.cursorType, 0x0607);
    mem.write8(BDA.activePage, 0);
    mem.write8(BDA.rowsMinusOne, ROWS - 1);
    // Blank text pages.
    for (let p = 0; p < PAGE_COUNT; p++) {
      const base = VIDEO_BASE + p * PAGE_STRIDE;
      for (let i = 0; i < 80 * ROWS; i++) {
        mem.write8(base + i * 2, 0x20);
        mem.write8(base + i * 2 + 1, DEFAULT_ATTR);
      }
    }
  }

  load(p: AssembledProgram): void {
    this.reset();
    const mem = this.memory;
    const cpu = this.cpu;
    const regs = p.entry.regs ?? {};
    if (p.format === "boot") cpu.setReg("DL", 0n);
    for (const [id, v] of Object.entries(regs)) cpu.setReg(id, v);
    if (regs.CS === undefined && regs.IP === undefined) {
      cpu.setReg("CS", BigInt((p.entry.pc >>> 4) & 0xffff));
      cpu.setReg("IP", BigInt(p.entry.pc & 0xf));
    }
    const cs = cpu.getSeg(1);
    if (regs.SS === undefined) cpu.setReg("SS", BigInt(cs));
    if (regs.SP === undefined) cpu.setReg("SP", 0xfffen);
    if (regs.DS === undefined) cpu.setReg("DS", BigInt(cs));
    if (regs.ES === undefined) cpu.setReg("ES", BigInt(cs));

    if (p.format === "com" || p.format === "exe") {
      const pspSeg = p.format === "com" ? cs : cpu.getSeg(3);
      const psp = (pspSeg << 4) & 0xfffff;
      mem.write8(psp, 0xcd); // INT 20h: a final RET (COM) or INT 20h ends the program
      mem.write8(psp + 1, 0x20);
      mem.write8(psp + 2, MEMORY_TOP_SEGMENT & 0xff);
      mem.write8(psp + 3, MEMORY_TOP_SEGMENT >> 8);
      mem.write8(psp + 0x80, 0); // empty command tail
      mem.write8(psp + 0x81, 0x0d);
    }
    for (const c of p.chunks) mem.writeRange(c.loadAddr & 0xfffff, c.bytes);
    if (p.format === "com") {
      // DOS leaves a zero word on top of the stack so that `RET` jumps to PSP:0000 (INT 20h).
      const sp = cpu.getReg16("SP");
      const ss = cpu.getSeg(2) << 4;
      mem.write8((ss + sp) & 0xfffff, 0);
      mem.write8((ss + ((sp + 1) & 0xffff)) & 0xfffff, 0);
    }
    cpu.flags = cpu.flags | IF_FLAG;
  }

  // ─────────────────────────────────── execution ────────────────────────────────

  step(): StepResult {
    const cpu = this.cpu;
    const pc = cpu.pc();
    const off = pc - STUB_LINEAR;
    if (off >= 0 && off < 256) {
      if (HANDLED[off]) return this.service(off, false);
    } else if (this.bus.read8(pc) === 0xcd) {
      const v = this.bus.read8(pc + 1);
      if (
        HANDLED[v] &&
        this.bus.read16(v * 4) === STUB_OFFSET + v &&
        this.bus.read16(v * 4 + 2) === STUB_SEG
      )
        return this.service(v, true);
    }
    this.lastWait = "";
    return cpu.step();
  }

  /** Run service `vector`. `viaInt`: IP is on the `INT n` instruction, else on the stub (IRET follows). */
  private service(vector: number, viaInt: boolean): StepResult {
    const cpu = this.cpu;
    const flagsBefore = cpu.flags;
    const handler = HLE_HANDLERS[vector] as HleHandler;
    let out = handler(this.hle);
    if (out === "wait") {
      const what = `Waiting for keyboard input (INT ${vector.toString(16).toUpperCase()}h AH=${((cpu.r[0] as number) >> 8).toString(16).toUpperCase().padStart(2, "0")}h)`;
      if (what !== this.lastWait) this.log(what);
      this.lastWait = what;
      return { kind: "wait-input" };
    }
    this.lastWait = "";
    if (out === "unknown") {
      this.warnOnce(
        `unsupported service INT ${vector.toString(16).toUpperCase()}h AH=${((cpu.r[0] as number) >> 8).toString(16).toUpperCase().padStart(2, "0")}h (ignored)`,
      );
      out = "done";
    }
    if (out === "halt") return { kind: "halt" };
    if (out === "retry") return { kind: "ok", incomplete: true };
    if (viaInt) {
      cpu.ip = (cpu.ip + 2) & 0xffff;
    } else {
      const after = cpu.flags;
      cpu.iret();
      // Status flags set by the service travel back to the caller's saved flags.
      const diff = (flagsBefore ^ after) & STATUS_FLAGS;
      cpu.flags = (cpu.flags & ~diff) | (after & diff);
    }
    return { kind: "ok" };
  }

  input(ev: KeyInput): void {
    const w = keyWord(ev);
    if (w >= 0) pushKey(this.memory, w);
  }

  /** Host input for a device (e.g. toggle the `switches` device). Returns false if it has no input. */
  setDeviceInput(deviceId: string, value: number): boolean {
    return this.deviceSet.setInput(deviceId, value);
  }

  /** Device registers for the journal; the same object is returned until a device changes. */
  saveExtraState(): unknown {
    return this.deviceSet.saveState();
  }

  restoreExtraState(state: unknown): void {
    this.deviceSet.restoreState(state);
  }

  getViews(): PcDosViews {
    const s = this.screen;
    const cols = s.cols;
    const page = s.page;
    const cells = this.memory.readRange(VIDEO_BASE + page * PAGE_STRIDE, cols * ROWS * 2);
    const cur = s.getCursor(page);
    const shape = (this.memory.read8(BDA.cursorType + 1) << 8) | this.memory.read8(BDA.cursorType);
    return {
      screen: {
        kind: "text-screen",
        cols,
        rows: ROWS,
        cells,
        cursor: {
          row: cur.row,
          col: cur.col,
          visible: (shape & 0x2000) === 0 && cur.row < ROWS && cur.col < cols,
        },
        page,
        mode: this.memory.read8(BDA.videoMode),
      },
      console: { lines: this.lines.slice() },
      devices: this.deviceSet.views(),
    };
  }
}

export const pcDosMachineProfile: MachineProfile = {
  id: PC_DOS_MACHINE_ID,
  name: "PC with DOS (emu8086-style)",
  archIds: ["x86-8086"],
  description:
    "1 MiB real-mode PC: CGA text screen at B800h, keyboard buffer, BIOS data area and emulated BIOS/DOS interrupt services (INT 10h, 16h, 21h, ...).",
  create: (arch) => new PcDosMachine(arch),
};
