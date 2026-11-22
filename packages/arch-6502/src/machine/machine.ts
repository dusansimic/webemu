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
import { type Cpu6502, FLAG_I, VECTOR_IRQ, VECTOR_RESET } from "../cpu";
import { ARCH_6502_ID, MACHINE_6502_ID } from "../ids";

export const SCREEN_COLS = 40;
export const SCREEN_ROWS = 25;
/** First byte of the text screen (one byte per cell, char code). */
export const SCREEN_BASE = 0x0400;
/** One past the last screen byte ($07E7 is the last cell). */
export const SCREEN_END = SCREEN_BASE + SCREEN_COLS * SCREEN_ROWS;
/** Attribute reported for every cell (light grey on black). */
export const SCREEN_ATTR = 0x07;
/** Keyboard status: bit 7 set while an unacknowledged key is waiting. */
export const KBD_STATUS = 0xd010;
/** Keyboard data: ASCII code of the last key. Reads are side-effect free. */
export const KBD_DATA = 0xd011;

/** Structural description of the text screen; the UI depends only on this shape. */
export interface TextScreenView {
  kind: "text-screen";
  cols: number;
  rows: number;
  /** char, attribute pairs; length `cols * rows * 2`. */
  cells: Uint8Array;
  cursor: { row: number; col: number; visible: boolean };
  page: number;
  mode: number;
}

export interface Bare64kViews {
  screen: TextScreenView;
  console: { lines: string[] };
}

interface KeyState {
  ready: boolean;
  key: number;
}

/**
 * Keyboard at `$D010` (status, bit 7 = key waiting) and `$D011` (data = ASCII of the last key).
 * Reads never change state, so memory viewers and the disassembler can peek safely; the program
 * acknowledges a key by writing any value to either register.
 */
class Keyboard implements Device {
  id = "keyboard";
  name = "Keyboard";
  kind = "keyboard";
  state: KeyState = { ready: false, key: 0 };

  reset(): void {
    this.state = { ready: false, key: 0 };
  }

  mmioRead(offset: number): number {
    return offset === 0 ? (this.state.ready ? 0x80 : 0) : this.state.key;
  }

  mmioPeek(offset: number): number {
    return this.mmioRead(offset);
  }

  mmioWrite(): void {
    if (this.state.ready) this.state = { ready: false, key: this.state.key };
  }

  push(ascii: number): void {
    this.state = { ready: true, key: ascii & 0xff };
  }

  getView(): unknown {
    return { ...this.state };
  }

  saveState(): unknown {
    return this.state;
  }

  restoreState(s: unknown): void {
    this.state = s as KeyState;
  }
}

const hex4 = (v: number) => v.toString(16).toUpperCase().padStart(4, "0");

/**
 * Bare 64 KiB 6502 machine: RAM everywhere, a memory-mapped 40x25 text screen at
 * `$0400-$07E7`, a keyboard at `$D010/$D011`. `BRK` halts the machine unless the program
 * installed an IRQ/BRK vector at `$FFFE`. The reset vector is set from the program entry.
 *
 * All persistent state lives in emulated memory except the keyboard latch, which is reported
 * through `saveExtraState` so the step-back journal restores it.
 */
export class Bare64kMachine implements Machine {
  readonly bus: BasicBus;
  readonly cpu: Cpu6502;
  readonly memory: FlatMemory;
  readonly devices: Device[];
  private readonly keyboard = new Keyboard();

  constructor(readonly arch: ArchPlugin) {
    this.memory = new FlatMemory(0x10000);
    this.bus = new BasicBus(this.memory, {
      endianness: arch.endianness,
      addressBits: arch.addressBits,
    });
    this.bus.mapMmio(this.keyboard, KBD_STATUS, 2);
    this.devices = [this.keyboard];
    this.cpu = arch.createCpu(this.bus) as Cpu6502;
  }

  reset(): void {
    this.memory.data.fill(0);
    for (const d of this.devices) d.reset();
    this.cpu.reset();
  }

  load(p: AssembledProgram): void {
    this.reset();
    let vectorSet = false;
    for (const c of p.chunks) {
      this.memory.writeRange(c.loadAddr, c.bytes);
      if (c.loadAddr <= VECTOR_RESET + 1 && c.loadAddr + c.bytes.length > VECTOR_RESET)
        vectorSet = true;
    }
    if (!vectorSet) {
      this.memory.data[VECTOR_RESET] = p.entry.pc & 0xff;
      this.memory.data[VECTOR_RESET + 1] = (p.entry.pc >>> 8) & 0xff;
    }
    this.cpu.reset();
    this.cpu.setReg("PC", BigInt(p.entry.pc));
    for (const [id, v] of Object.entries(p.entry.regs ?? {})) this.cpu.setReg(id, v);
  }

  /** True when the next instruction is a BRK nobody handles (no vector installed). */
  private atHalt(): boolean {
    const cpu = this.cpu;
    const mem = this.memory.data;
    if (mem[cpu.pc()] !== 0x00) return false;
    if (cpu.nmiPending || (cpu.irqLine && (cpu.p & FLAG_I) === 0)) return false;
    return ((mem[VECTOR_IRQ] as number) | ((mem[VECTOR_IRQ + 1] as number) << 8)) === 0;
  }

  step(): StepResult {
    if (this.atHalt()) return { kind: "halt" };
    return this.cpu.step();
  }

  input(ev: KeyInput): void {
    if (ev.ascii > 0) this.keyboard.push(ev.ascii);
  }

  getViews(): Record<string, unknown> {
    const cells = new Uint8Array(SCREEN_COLS * SCREEN_ROWS * 2);
    const data = this.memory.data;
    for (let i = 0; i < SCREEN_COLS * SCREEN_ROWS; i++) {
      cells[i * 2] = data[SCREEN_BASE + i] as number;
      cells[i * 2 + 1] = SCREEN_ATTR;
    }
    const lines = this.atHalt() ? [`Program ended: BRK at $${hex4(this.cpu.pc())}`] : [];
    const views: Bare64kViews = {
      screen: {
        kind: "text-screen",
        cols: SCREEN_COLS,
        rows: SCREEN_ROWS,
        cells,
        cursor: { row: 0, col: 0, visible: false },
        page: 0,
        mode: 0,
      },
      console: { lines },
    };
    return { ...views };
  }

  saveExtraState(): unknown {
    return this.keyboard.state; // replaced (never mutated) on change: cheap and journal-safe
  }

  restoreExtraState(s: unknown): void {
    this.keyboard.restoreState(s);
  }
}

export const bare64kMachineProfile: MachineProfile = {
  id: MACHINE_6502_ID,
  name: "Bare 64K 6502",
  archIds: [ARCH_6502_ID],
  description:
    "64 KiB RAM, 40x25 text screen at $0400-$07E7, keyboard at $D010/$D011. BRK ends the program.",
  create: (arch) => new Bare64kMachine(arch),
};
