import {
  type AssembledProgram,
  type Breakpoint,
  Debugger,
  type DecodedInstr,
  getArch,
  getMachine,
  type KeyInput,
  type Machine,
  peekView,
  type Snapshot,
  type StopInfo,
} from "@webemu/emu-core";
import type {
  EmulatorApi,
  MemoryWatch,
  MemoryWindowData,
  RunOptions,
  StepMode,
  WorkerEvent,
} from "./api";
import { yieldToEventLoop } from "./yield";

export interface EmulatorServiceOptions {
  /** Clock in ms (default `performance.now`). */
  now?: () => number;
  /** Time budget of one full-speed slice (default 8 ms). */
  sliceMs?: number;
  /** Max UI event rate while running at full speed (default 30 Hz). */
  maxHz?: number;
}

/**
 * Emulator service: owns the Machine + Debugger and the run loop.
 *
 * Behaviour notes:
 * - `setRegister` / `writeMemory` are rejected while running. They are not
 *   journaled (the Debugger has no API for that), so they CLEAR the step-back
 *   history (`canStepBack` becomes false) to keep undo consistent.
 * - A run that stops on `wait-input` remembers its mode; `input()` while
 *   waiting resumes it automatically. A step that waits for input is continued
 *   by `input()` with the same goal and stops when the step is complete.
 *   `pause()` while waiting cancels either and leaves the status `paused`.
 * - A halted/faulted machine stays so until `reset`/`load`/`stepBack`.
 * - Events are only built when a subscriber exists.
 */
export class EmulatorService implements EmulatorApi {
  private machine: Machine | null = null;
  private dbg: Debugger | null = null;
  private program: AssembledProgram | null = null;
  private loaded = false;
  private breakpoints: Breakpoint[] = [];
  private watches: MemoryWatch[] = [];
  private listener: ((ev: WorkerEvent) => void) | null = null;
  private delayMs = 0;
  private loop: Promise<void> | null = null;
  private pauseRequested = false;
  private wake: (() => void) | null = null;
  private lastStop: StopInfo | null = null;
  private resumeOnInput = false;
  private lastEmit = Number.NEGATIVE_INFINITY;
  private readonly now: () => number;
  private readonly sliceMs: number;
  private readonly minEmitGapMs: number;

  constructor(opts: EmulatorServiceOptions = {}) {
    this.now = opts.now ?? (() => performance.now());
    this.sliceMs = opts.sliceMs ?? 8;
    this.minEmitGapMs = 1000 / (opts.maxHz ?? 30);
  }

  // ───────────────────────────────── lifecycle ──────────────────────────────

  async init(archId: string, machineId: string): Promise<void> {
    const arch = getArch(archId);
    if (!arch) throw new Error(`unknown architecture "${archId}"`);
    const profile = getMachine(machineId);
    if (!profile) throw new Error(`unknown machine "${machineId}"`);
    if (!profile.archIds.includes(archId)) {
      throw new Error(`machine "${machineId}" does not support architecture "${archId}"`);
    }
    await this.stopLoop();
    this.dbg?.dispose();
    this.machine = profile.create(arch);
    this.dbg = new Debugger(this.machine);
    this.dbg.setBreakpoints(this.breakpoints);
    this.program = null;
    this.loaded = false;
    this.resumeOnInput = false;
    this.lastStop = null;
    this.emitFull();
  }

  async load(program: AssembledProgram): Promise<Snapshot> {
    const dbg = this.requireInit();
    await this.stopLoop();
    dbg.load(program);
    this.program = program;
    this.loaded = true;
    this.resumeOnInput = false;
    this.lastStop = null;
    this.emitFull();
    return dbg.snapshot();
  }

  async reset(): Promise<Snapshot> {
    const dbg = this.requireInit();
    if (!this.program) throw new Error("no program loaded");
    await this.stopLoop();
    dbg.load(this.program); // machine.load() resets, then re-places the program
    this.resumeOnInput = false;
    this.lastStop = null;
    this.emitFull();
    return dbg.snapshot();
  }

  // ───────────────────────────────── stepping ───────────────────────────────

  async step(mode: StepMode): Promise<StopInfo> {
    const dbg = this.requireLoaded();
    this.requireNotRunning("step");
    this.resumeOnInput = false;
    const info =
      mode === "into" ? dbg.stepInto() : mode === "over" ? dbg.stepOver() : dbg.stepOut();
    return this.finishStop(info);
  }

  async stepBack(n = 1): Promise<StopInfo> {
    const dbg = this.requireLoaded();
    this.requireNotRunning("step back");
    this.resumeOnInput = false;
    return this.finishStop(dbg.stepBack(n));
  }

  // ─────────────────────────────────── run ──────────────────────────────────

  async run(opts: RunOptions): Promise<void> {
    this.requireLoaded();
    this.setDelaySync(opts.delayMs);
    if (this.loop) return; // already running: only the delay changed
    this.startLoop();
  }

  async pause(): Promise<StopInfo> {
    const loop = this.loop;
    if (loop) {
      this.pauseRequested = true;
      this.wake?.();
      await loop;
      return this.lastStop ?? { reason: "pause", pc: this.pc() };
    }
    if (this.dbg?.getStatus() === "waiting-input") {
      // waiting for input (run or step): cancel the pending continuation
      this.resumeOnInput = false;
      return this.finishStop(this.dbg.pause());
    }
    return { reason: "pause", pc: this.pc() };
  }

  async setDelay(delayMs: number): Promise<void> {
    this.setDelaySync(delayMs);
  }

  async setBreakpoints(bps: Breakpoint[]): Promise<void> {
    this.breakpoints = bps.map((b) => ({ ...b }));
    this.dbg?.setBreakpoints(this.breakpoints);
  }

  async input(ev: KeyInput): Promise<void> {
    this.requireInit();
    this.machine?.input(ev);
    if (this.loop || this.dbg?.getStatus() !== "waiting-input") return;
    if (this.resumeOnInput) {
      this.startLoop();
      return;
    }
    const info = this.dbg.continueStep();
    if (info) this.finishStop(info);
  }

  async setDeviceInput(deviceId: string, value: number): Promise<void> {
    this.requireInit();
    // External input (like the keyboard): not journaled, applied immediately.
    this.machine?.setDeviceInput?.(deviceId, value);
    this.emitFull();
  }

  // ───────────────────────────────── inspection ─────────────────────────────

  async readMemory(addr: number, len: number): Promise<Uint8Array> {
    this.requireInit();
    return this.readClamped(addr, len);
  }

  async writeMemory(addr: number, bytes: Uint8Array): Promise<Snapshot> {
    const dbg = this.requireLoaded();
    this.requireNotRunning("write memory");
    const machine = dbg.machine;
    const size = machine.memory.size;
    if (!Number.isInteger(addr) || addr < 0 || addr + bytes.length > size) {
      throw new RangeError(`write out of range: ${addr}+${bytes.length} (memory size ${size})`);
    }
    machine.bus.writeBytes(addr, bytes);
    dbg.journal.clear();
    this.emitFull();
    return dbg.snapshot();
  }

  async setRegister(id: string, value: bigint): Promise<Snapshot> {
    const dbg = this.requireLoaded();
    this.requireNotRunning("set register");
    const desc = dbg.machine.arch.registers.find((r) => r.id === id);
    if (!desc) throw new Error(`unknown register "${id}"`);
    if (!desc.editable) throw new Error(`register "${id}" is read-only`);
    dbg.machine.cpu.setReg(id, value);
    dbg.journal.clear();
    this.emitFull();
    return dbg.snapshot();
  }

  async getSnapshot(): Promise<Snapshot> {
    return this.requireInit().snapshot();
  }

  async getViews(): Promise<Record<string, unknown>> {
    this.requireInit();
    return this.machine?.getViews() ?? {};
  }

  async disassemble(addr: number, count: number, segment?: number): Promise<DecodedInstr[]> {
    this.requireInit();
    const machine = this.machine as Machine;
    const role = machine.arch.segmentRoles?.code;
    const seg = segment ?? (role ? Number(machine.cpu.getReg(role)) : undefined);
    const ctx = seg === undefined ? undefined : { segment: seg };
    const limit = machine.memory.size;
    const peek = peekView(machine.bus, machine.arch.endianness);
    const out: DecodedInstr[] = [];
    let a = addr;
    for (let i = 0; i < count && a >= 0 && a < limit; i++) {
      const d = machine.arch.disassembler.decode(peek, a, ctx);
      out.push(d);
      a += Math.max(1, d.len);
    }
    return out;
  }

  async watchMemory(windows: MemoryWatch[]): Promise<void> {
    this.watches = windows.map((w) => ({ ...w }));
    this.emitMemory();
  }

  async subscribe(cb: (ev: WorkerEvent) => void): Promise<void> {
    this.listener = cb;
  }

  // ─────────────────────────────── run loop internals ───────────────────────

  private startLoop(): void {
    this.pauseRequested = false;
    this.resumeOnInput = false;
    this.lastStop = null;
    this.emit(() => ({ type: "status", status: "running" }));
    this.loop = this.runLoop();
  }

  private async runLoop(): Promise<void> {
    await Promise.resolve(); // let startLoop() assign this.loop before we can finish
    const dbg = this.dbg as Debugger;
    const now = this.now;
    let stop: StopInfo | null = null;
    try {
      for (;;) {
        if (this.pauseRequested) {
          stop = dbg.pause();
          break;
        }
        if (this.delayMs > 0) {
          stop = dbg.runSlice({ maxInstr: 1, deadlineMs: this.sliceMs, now });
          if (stop) break;
          this.emitProgress(true);
          await this.sleep(this.delayMs);
        } else {
          stop = dbg.runSlice({
            maxInstr: Number.MAX_SAFE_INTEGER,
            deadlineMs: this.sliceMs,
            now,
          });
          if (stop) break;
          this.emitProgress(false);
          await yieldToEventLoop();
        }
      }
    } catch (e) {
      dbg.pause();
      const message = e instanceof Error ? e.message : String(e);
      this.emit(() => ({ type: "log", level: "error", message: `emulator error: ${message}` }));
      stop = { reason: "fault", pc: this.pc(), message };
    }
    this.loop = null;
    this.resumeOnInput = stop.reason === "wait-input";
    this.finishStop(stop);
  }

  private sleep(ms: number): Promise<void> {
    return new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.wake = null;
        resolve();
      };
      const timer = setTimeout(done, ms);
      this.wake = done;
    });
  }

  private async stopLoop(): Promise<void> {
    if (this.loop) await this.pause();
    this.resumeOnInput = false;
  }

  private setDelaySync(delayMs: number): void {
    if (!(delayMs >= 0) || !Number.isFinite(delayMs)) {
      throw new RangeError(`invalid delay: ${delayMs}`);
    }
    this.delayMs = delayMs;
    this.wake?.(); // re-evaluate immediately if the loop is sleeping
  }

  // ───────────────────────────────── events ─────────────────────────────────

  private emit(make: () => WorkerEvent): void {
    const cb = this.listener;
    if (!cb) return;
    try {
      const r: unknown = cb(make());
      if (r instanceof Promise) r.catch(() => {});
    } catch {
      // a faulty subscriber must never break the emulator
    }
  }

  private emitMemory(): void {
    if (this.watches.length === 0 || !this.machine) return;
    this.emit(() => ({
      type: "memory",
      windows: this.watches.map(
        (w): MemoryWindowData => ({
          id: w.id,
          addr: w.addr,
          bytes: this.readClamped(w.addr, w.len),
        }),
      ),
    }));
  }

  /** Throttled partial update while running. */
  private emitProgress(force: boolean): void {
    if (!this.listener) return;
    const t = this.now();
    if (!force && t - this.lastEmit < this.minEmitGapMs) return;
    this.lastEmit = t;
    this.emitFull();
  }

  /** snapshot + memory windows + views (no stop/status). */
  private emitFull(): void {
    if (!this.listener || !this.dbg || !this.machine) return;
    const dbg = this.dbg;
    const machine = this.machine;
    this.emit(() => ({ type: "snapshot", snapshot: dbg.snapshot() }));
    this.emitMemory();
    this.emit(() => ({ type: "views", views: machine.getViews() }));
  }

  /** Full set + status + stop event; returns `info`. */
  private finishStop(info: StopInfo): StopInfo {
    this.lastStop = info;
    this.lastEmit = this.now();
    this.emitFull();
    const dbg = this.dbg;
    if (dbg) this.emit(() => ({ type: "status", status: dbg.getStatus() }));
    this.emit(() => ({ type: "stop", info }));
    return info;
  }

  // ───────────────────────────────── helpers ────────────────────────────────

  private pc(): number {
    return this.machine?.cpu.pc() ?? 0;
  }

  private readClamped(addr: number, len: number): Uint8Array {
    const machine = this.machine as Machine;
    const size = machine.memory.size;
    const out = new Uint8Array(Math.max(0, len));
    if (!(addr >= 0) || addr >= size || len <= 0) return out;
    const real = Math.min(len, size - addr);
    out.set(
      machine.bus.peekBytes
        ? machine.bus.peekBytes(addr, real)
        : machine.memory.readRange(addr, real),
    );
    return out;
  }

  private requireInit(): Debugger {
    if (!this.dbg) throw new Error("emulator not initialised: call init() first");
    return this.dbg;
  }

  private requireLoaded(): Debugger {
    const dbg = this.requireInit();
    if (!this.loaded) throw new Error("no program loaded: call load() first");
    return dbg;
  }

  private requireNotRunning(what: string): void {
    if (this.loop) throw new Error(`cannot ${what} while running: pause first`);
  }
}
