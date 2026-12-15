import { peekView } from "./bus";
import { forEachWriteReverse, Journal, type JournalEntry } from "./journal";
import type {
  AssembledProgram,
  Breakpoint,
  CallFrame,
  DecodedInstr,
  InstrFlow,
  Machine,
  ReadOnlyBus,
  RunStatus,
  Snapshot,
  StepResult,
  StopInfo,
} from "./types";

export interface DebuggerOptions {
  /** Journal depth (default 100 000 steps). */
  journalCapacity?: number;
}

export interface RunSliceOptions {
  /** Max instructions to execute in this slice. */
  maxInstr: number;
  /** Time budget in `now()` units (ms), measured from the start of the slice. */
  deadlineMs: number;
  now: () => number;
}

/**
 * Journal `extra` payload of steps that touched the call stack: the machine's own extra state
 * plus the (never mutated afterwards) call stack array from before the step. Steps that did
 * not touch the stack store the machine extra state directly, so most steps allocate nothing.
 */
class StackExtra {
  constructor(
    readonly machine: unknown,
    readonly callStack: CallFrame[],
  ) {}
}

type ExecOutcome =
  | { kind: "ok"; writeBp?: string }
  | { kind: "halt" }
  | { kind: "fault"; message: string }
  | { kind: "wait-input" };

const OK_OUTCOME: ExecOutcome = Object.freeze({ kind: "ok" }) as ExecOutcome;
const HALT_OUTCOME: ExecOutcome = Object.freeze({ kind: "halt" }) as ExecOutcome;
const WAIT_OUTCOME: ExecOutcome = Object.freeze({ kind: "wait-input" }) as ExecOutcome;

const DEFAULT_STEP_BUDGET = 10_000_000;

/**
 * Drives a {@link Machine}: stepping, breakpoints, run slices, step-back journal
 * and a shadow call stack. Arch-agnostic: only uses `ArchPlugin` metadata.
 */
export class Debugger {
  readonly journal: Journal;
  private status: RunStatus = "idle";
  private steps = 0;
  /** Copy-on-write: never mutated in place, so journal entries can keep references. */
  private callStack: CallFrame[] = [];
  private pcBps = new Map<number, string>();
  private writeBps: { id: string; addr: number; end: number }[] = [];
  private breakpoints: Breakpoint[] = [];
  private lastRegs: Record<string, bigint> | null = null;
  private writeHit: string | undefined;
  private hasPcBps = false;
  private hasWriteBps = false;
  /** True while the last executed step made progress but must run again at the same PC. */
  private incomplete = false;
  /** Continues a step that stopped on `wait-input` with the same goal. */
  private resumeStep: (() => StopInfo) | null = null;
  private readonly regSize: number;
  private readonly fastRegs: boolean;
  private readonly fastFlow: boolean;
  private readonly spId: string;
  private readonly growsDown: boolean;
  /** Size of the stack pointer's value space (2^bits). */
  private readonly spSpace: number;
  /** Side-effect-free view of the bus for decoding. */
  private readonly peekBus: ReadOnlyBus;

  constructor(
    readonly machine: Machine,
    opts: DebuggerOptions = {},
  ) {
    this.journal = new Journal(opts.journalCapacity);
    this.spId = machine.arch.stack.sp;
    this.growsDown = machine.arch.stack.growsDown;
    const spBits = machine.arch.registers.find((r) => r.id === this.spId)?.bits ?? 32;
    this.spSpace = 2 ** spBits;
    this.peekBus = peekView(machine.bus, machine.arch.endianness);
    const cpu = machine.cpu;
    this.regSize = cpu.saveRegs().length;
    this.fastRegs = typeof cpu.saveRegsInto === "function";
    this.fastFlow = typeof cpu.lastFlow === "function" && typeof cpu.lastLen === "function";
    const journal = this.journal;
    machine.bus.setWriteObserver((addr, old) => {
      journal.recordWrite(addr, old);
      if (this.hasWriteBps && this.writeHit === undefined) {
        for (const bp of this.writeBps) {
          if (addr >= bp.addr && addr < bp.end) {
            this.writeHit = bp.id;
            break;
          }
        }
      }
    });
  }

  /** Detach from the bus. */
  dispose(): void {
    this.machine.bus.setWriteObserver(null);
  }

  getStatus(): RunStatus {
    return this.status;
  }

  getBreakpoints(): Breakpoint[] {
    return this.breakpoints;
  }

  setBreakpoints(list: Breakpoint[]): void {
    this.breakpoints = list.slice();
    this.pcBps.clear();
    this.writeBps = [];
    for (const bp of list) {
      if (!bp.enabled) continue;
      if (bp.kind === "pc") this.pcBps.set(bp.addr, bp.id);
      else this.writeBps.push({ id: bp.id, addr: bp.addr, end: bp.addr + bp.len });
    }
    this.hasPcBps = this.pcBps.size > 0;
    this.hasWriteBps = this.writeBps.length > 0;
  }

  load(program: AssembledProgram): void {
    this.machine.load(program);
    this.resetState();
  }

  reset(): void {
    this.machine.reset();
    this.resetState();
  }

  private resetState(): void {
    this.journal.clear();
    this.callStack = [];
    this.steps = 0;
    this.lastRegs = null;
    this.incomplete = false;
    this.resumeStep = null;
    this.status = "paused";
  }

  // ─────────────────────────────── primitives ───────────────────────────────

  private sp(): number {
    return Number(this.machine.cpu.getReg(this.spId));
  }

  /**
   * Distance the stack grew from `from` to `to`, modulo the SP register width (so a push at
   * SP=$01 on an 8-bit stack that wraps to $FF counts as growth). Result in `[0, space)`.
   */
  private growth(from: number, to: number): number {
    const d = this.growsDown ? from - to : to - from;
    return ((d % this.spSpace) + this.spSpace) % this.spSpace;
  }

  /** True when `to` is within half the SP space of growth beyond `from` (a push, not a pop). */
  private grewFrom(from: number, to: number): boolean {
    const g = this.growth(from, to);
    return g > 0 && g < this.spSpace / 2;
  }

  private decodeHere(): DecodedInstr {
    const { arch, cpu } = this.machine;
    const role = arch.segmentRoles?.code;
    const segment = role ? Number(cpu.getReg(role)) : undefined;
    return arch.disassembler.decode(
      this.peekBus,
      cpu.pc(),
      segment === undefined ? undefined : { segment },
    );
  }

  private stop(reason: StopInfo["reason"], extra: Partial<StopInfo> = {}): StopInfo {
    return { reason, pc: this.machine.cpu.pc(), ...extra };
  }

  /** Execute one instruction with journaling and call-stack tracking. No breakpoint checks. */
  private execOne(): ExecOutcome {
    const { machine, journal } = this;
    const cpu = machine.cpu;
    // Without the cpu's flow hooks the instruction has to be decoded before it executes.
    const instr = this.fastFlow ? undefined : this.decodeHere();
    const machineExtra = machine.saveExtraState?.();
    const off = journal.open(this.regSize);
    if (this.fastRegs) cpu.saveRegsInto?.(journal.regsBuffer, off);
    else journal.regsBuffer.set(cpu.saveRegs(), off);
    if (machineExtra !== undefined) journal.setExtra(machineExtra);
    if (this.hasWriteBps) this.writeHit = undefined;
    const res: StepResult = machine.step();
    this.incomplete = res.kind === "ok" && res.incomplete === true;
    // Consume the cpu's flow hook exactly once per machine step (it is consume-once).
    const flow: InstrFlow = instr ? instr.flow : (cpu.lastFlow?.() ?? "next");

    if (res.kind === "wait-input") {
      journal.cancel();
      this.status = "waiting-input";
      return WAIT_OUTCOME;
    }
    if (res.kind === "halt" || res.kind === "fault") {
      if (journal.openWrites === 0 && journal.openRegsEqual(cpu.saveRegs())) {
        journal.cancel(); // no-op step (e.g. halt without state change): nothing to undo
      } else {
        this.commitStep(machineExtra, instr, flow, off, false);
        this.steps++;
      }
      if (res.kind === "halt") {
        this.status = "halted";
        return HALT_OUTCOME;
      }
      this.status = "faulted";
      return { kind: "fault", message: res.message };
    }
    if (flow !== "call" && flow !== "int" && flow !== "ret" && flow !== "iret") journal.commit();
    else this.commitStep(machineExtra, instr, flow, off, true);
    this.steps++;
    if (this.hasWriteBps && this.writeHit !== undefined) {
      return { kind: "ok", writeBp: this.writeHit };
    }
    return OK_OUTCOME;
  }

  /**
   * Commit the open journal entry. When the executed instruction touches the call stack, the
   * pre-step stack is attached to the entry and (if `track`) the shadow stack is updated.
   */
  private commitStep(
    machineExtra: unknown,
    decoded: DecodedInstr | undefined,
    flow: InstrFlow,
    off: number,
    track: boolean,
  ): void {
    const { machine, journal } = this;
    const cpu = machine.cpu;
    if (flow !== "call" && flow !== "int" && flow !== "ret" && flow !== "iret") {
      journal.commit();
      return;
    }
    const before = this.callStack;
    journal.setExtra(new StackExtra(machineExtra, before));
    journal.commit();
    if (!track) return;
    const spAfter = this.sp();
    if (flow === "call" || flow === "int") {
      // pc and sp before the step: recover them from the journaled register blob (rare path).
      const after = cpu.saveRegs();
      cpu.loadRegs(journal.regsBuffer.slice(off, off + this.regSize));
      const spBefore = this.sp();
      const pcBefore = cpu.pc();
      cpu.loadRegs(after);
      // HLE-handled interrupts restore the stack themselves: no frame then.
      if (this.grewFrom(spBefore, spAfter)) {
        const len = decoded ? decoded.len : (cpu.lastLen?.() ?? 0);
        this.callStack = [
          ...before,
          { callerPc: pcBefore, returnAddr: pcBefore + len, target: cpu.pc(), sp: spAfter },
        ];
      }
    } else {
      let n = before.length;
      while (n > 0 && this.grewFrom(spAfter, (before[n - 1] as CallFrame).sp)) n--;
      if (n !== before.length) this.callStack = before.slice(0, n);
    }
  }

  private outcomeToStop(o: ExecOutcome): StopInfo | null {
    switch (o.kind) {
      case "halt":
        return this.stop("halt");
      case "fault":
        return this.stop("fault", { message: o.message });
      case "wait-input":
        return this.stop("wait-input");
      default:
        if (o.writeBp !== undefined) {
          this.status = "paused";
          return this.stop("breakpoint", { breakpointId: o.writeBp });
        }
        return null;
    }
  }

  private blocked(): StopInfo | null {
    if (this.status === "halted") return this.stop("halt");
    if (this.status === "faulted") return this.stop("fault");
    return null;
  }

  // ───────────────────────────────── stepping ───────────────────────────────

  stepInto(): StopInfo {
    this.resumeStep = null;
    return this.stepIntoCore();
  }

  /** Run the instruction to completion: repeat it while it reports partial progress. */
  private stepIntoCore(): StopInfo {
    const b = this.blocked();
    if (b) return b;
    let o = this.execOne();
    while (o.kind === "ok" && this.incomplete) o = this.execOne();
    if (o.kind === "ok") {
      this.status = "paused";
      return this.stop("step");
    }
    if (o.kind === "wait-input") this.resumeStep = () => this.stepIntoCore();
    return this.outcomeToStop(o) ?? this.stop("step");
  }

  /**
   * Continue a step that stopped on `wait-input` (call it after input arrived). Returns `null`
   * when no step is waiting. The step keeps its goal and may wait again.
   */
  continueStep(): StopInfo | null {
    const resume = this.resumeStep;
    if (!resume) return null;
    this.resumeStep = null;
    return resume();
  }

  /** Step over calls/interrupts/REP: run until control is back after the instruction. */
  stepOver(maxInstr = DEFAULT_STEP_BUDGET): StopInfo {
    const b = this.blocked();
    if (b) return b;
    const instr = this.decodeHere();
    if (instr.flow !== "call" && instr.flow !== "int" && instr.flow !== "rep") {
      return this.stepInto();
    }
    const returnTo = instr.addr + instr.len;
    const depth = this.callStack.length;
    return this.runUntil(
      maxInstr,
      () => this.machine.cpu.pc() === returnTo && this.callStack.length <= depth,
    );
  }

  /** Run until the current call frame returns. Behaves like step into outside any call. */
  stepOut(maxInstr = DEFAULT_STEP_BUDGET): StopInfo {
    const b = this.blocked();
    if (b) return b;
    const depth = this.callStack.length;
    if (depth === 0) return this.stepInto();
    return this.runUntil(maxInstr, () => this.callStack.length < depth);
  }

  /** Execute at least one instruction, then until `done()`; honours breakpoints and the budget. */
  private runUntil(maxInstr: number, done: () => boolean): StopInfo {
    this.resumeStep = null;
    return this.runUntilCore(maxInstr, done);
  }

  private runUntilCore(maxInstr: number, done: () => boolean): StopInfo {
    for (let n = 0; n < maxInstr; n++) {
      if (n > 0 && this.hasPcBps && !this.incomplete) {
        const id = this.pcBps.get(this.machine.cpu.pc());
        if (id !== undefined) {
          this.status = "paused";
          return this.stop("breakpoint", { breakpointId: id });
        }
      }
      const o = this.execOne();
      const stopInfo = this.outcomeToStop(o);
      if (stopInfo) {
        if (o.kind === "wait-input") this.resumeStep = () => this.runUntilCore(maxInstr, done);
        return stopInfo;
      }
      if (done()) {
        this.status = "paused";
        return this.stop("step");
      }
    }
    this.status = "paused";
    return this.stop("pause", { message: "instruction budget exhausted" });
  }

  /** Undo `n` steps using the journal. */
  stepBack(n = 1): StopInfo {
    const { journal } = this;
    this.resumeStep = null;
    this.incomplete = false;
    for (let i = 0; i < n; i++) {
      if (!journal.canUndo) {
        this.status = "paused";
        return this.stop(journal.dropped > 0 ? "step-back-limit" : "end-of-history");
      }
      journal.undo((e) => this.applyEntry(e));
    }
    this.status = "paused";
    return this.stop("step");
  }

  private applyEntry(e: JournalEntry): void {
    const { memory, cpu } = this.machine;
    forEachWriteReverse(e, (addr, old) => memory.write8(addr, old));
    cpu.loadRegs(e.regs);
    const extra = e.extra;
    if (extra instanceof StackExtra) {
      if (extra.machine !== undefined) this.machine.restoreExtraState?.(extra.machine);
      this.callStack = extra.callStack;
    } else if (extra !== undefined) {
      this.machine.restoreExtraState?.(extra);
    }
    this.steps--;
  }

  // ─────────────────────────────────── run ──────────────────────────────────

  /**
   * Run for one time slice. Returns the stop info when execution stopped, or
   * `null` when the budget ran out and the run should continue in the next slice.
   * Breakpoints at the pc a run resumes from are skipped.
   */
  runSlice(opts: RunSliceOptions): StopInfo | null {
    const b = this.blocked();
    if (b) return b;
    this.resumeStep = null;
    const start = opts.now();
    let skipBp = false;
    if (this.status !== "running") {
      this.status = "running";
      skipBp = true;
    }
    for (let i = 0; i < opts.maxInstr; i++) {
      if (!skipBp && this.hasPcBps && !this.incomplete) {
        const id = this.pcBps.get(this.machine.cpu.pc());
        if (id !== undefined) {
          this.status = "paused";
          return this.stop("breakpoint", { breakpointId: id });
        }
      }
      skipBp = false;
      const o = this.execOne();
      if (o !== OK_OUTCOME) {
        const stopInfo = this.outcomeToStop(o);
        if (stopInfo) return stopInfo;
      }
      if ((i & 255) === 255 && opts.now() - start >= opts.deadlineMs) return null;
    }
    return null;
  }

  /** Stop a running run. */
  pause(): StopInfo {
    if (this.status === "running" || this.status === "waiting-input") this.status = "paused";
    this.resumeStep = null;
    return this.stop("pause");
  }

  // ─────────────────────────────────── view ─────────────────────────────────

  snapshot(): Snapshot {
    const { cpu, arch } = this.machine;
    const regs: Record<string, bigint> = {};
    const changed: string[] = [];
    for (const r of arch.registers) {
      const v = cpu.getReg(r.id);
      regs[r.id] = v;
      if (this.lastRegs && this.lastRegs[r.id] !== v) changed.push(r.id);
    }
    this.lastRegs = regs;
    return {
      regs,
      changedRegs: changed,
      pc: cpu.pc(),
      steps: this.steps,
      status: this.status,
      callStack: this.callStack.map((f) => ({ ...f })),
      canStepBack: this.journal.canUndo,
    };
  }
}
