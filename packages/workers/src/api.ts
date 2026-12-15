/**
 * Contract between the UI (main thread) and the emulator/assembler workers.
 *
 * Owned by the orchestrator. Implementations live in this package
 * (`emu.worker.ts`, `asm.worker.ts`); the UI talks to them through Comlink, or
 * through the in-process implementations for tests (`createInProcessEmulator`).
 *
 * All values cross the worker boundary via structured clone, so bigint,
 * Uint8Array and plain objects are fine; functions are not (except the
 * Comlink-proxied subscriber callback).
 */
import type {
  AssembledProgram,
  AssembleInput,
  Breakpoint,
  DecodedInstr,
  EmuEvent,
  KeyInput,
  RunStatus,
  Snapshot,
  StopInfo,
} from "@webemu/emu-core";

/** A memory window the UI wants kept fresh (e.g. the visible part of the memory panel). */
export interface MemoryWatch {
  /** Caller-chosen id, echoed back in `memory` events. */
  id: string;
  addr: number;
  len: number;
}

export interface MemoryWindowData {
  id: string;
  addr: number;
  bytes: Uint8Array;
}

/** Events pushed from the emulator worker to the UI. */
export type WorkerEvent =
  | EmuEvent
  | { type: "memory"; windows: MemoryWindowData[] }
  | { type: "status"; status: RunStatus };

export type StepMode = "into" | "over" | "out";

export interface RunOptions {
  /**
   * Delay between instructions in milliseconds. 0 = full speed (batched,
   * UI updates throttled to ≤30 Hz). >0 = one instruction per tick and a
   * snapshot + memory event after every instruction (emu8086 "step delay").
   */
  delayMs: number;
}

export interface EmulatorApi {
  /** Create a fresh machine for the given arch + machine profile (from the registry). */
  init(archId: string, machineId: string): Promise<void>;
  /** Load an assembled program (resets machine + debugger + journal). */
  load(program: AssembledProgram): Promise<Snapshot>;
  /** Reset and reload the last loaded program. */
  reset(): Promise<Snapshot>;
  step(mode: StepMode): Promise<StopInfo>;
  stepBack(n?: number): Promise<StopInfo>;
  /** Starts running and resolves immediately; progress/stop arrive as events. */
  run(opts: RunOptions): Promise<void>;
  /** Stops a run; resolves once the run loop has actually stopped. */
  pause(): Promise<StopInfo>;
  setBreakpoints(bps: Breakpoint[]): Promise<void>;
  setDelay(delayMs: number): Promise<void>;
  readMemory(addr: number, len: number): Promise<Uint8Array>;
  writeMemory(addr: number, bytes: Uint8Array): Promise<Snapshot>;
  setRegister(id: string, value: bigint): Promise<Snapshot>;
  /**
   * Keyboard input for the machine (e.g. emulated screen focus). While a run or a step waits
   * for input, it continues (a step stops again when it is complete).
   */
  input(ev: KeyInput): Promise<void>;
  /** Set an input device's value (e.g. the switch bank). External input: not journaled. */
  setDeviceInput(deviceId: string, value: number): Promise<void>;
  getSnapshot(): Promise<Snapshot>;
  getViews(): Promise<Record<string, unknown>>;
  /**
   * Linear disassembly of `count` instructions starting at linear `addr`. `segment` is the
   * code segment of `addr`; default: the current code segment register of the CPU.
   */
  disassemble(addr: number, count: number, segment?: number): Promise<DecodedInstr[]>;
  /** Replace the set of watched memory windows; data is pushed in `memory` events. */
  watchMemory(windows: MemoryWatch[]): Promise<void>;
  /** Register the single event listener (Comlink.proxy'd function when over a worker). */
  subscribe(cb: (ev: WorkerEvent) => void): Promise<void>;
}

export interface AssemblerApi {
  assemble(archId: string, dialectId: string, input: AssembleInput): Promise<AssembledProgram>;
}
