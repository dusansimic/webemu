import type {
  AssembledProgram,
  Breakpoint,
  DecodedInstr,
  Diagnostic,
  KeyInput,
  RunStatus,
  Snapshot,
  StopInfo,
} from "@webemu/emu-core";
import type { MemoryWatch, MemoryWindowData, StepMode, WorkerEvent } from "@webemu/workers";
import { create, type StoreApi, type UseBoundStore } from "zustand";
import { formatAddress } from "@/lib/address";
import { archById, machineIdFor } from "@/lib/arch";
import { type LineBreakpoints, lineBreakpointsToAddresses } from "@/lib/breakpoints";
import { readJson, writeJson } from "@/lib/storage";
import { createWorkerServices, type EmuServices } from "@/workers/client";
import { type ProjectStore, useProjectStore } from "./projectStore";

export interface LogEntry {
  id: number;
  level: "info" | "warn" | "error";
  message: string;
  time: number;
}

const MAX_LOG = 500;
const DELAY_KEY = "webemu.delay.v1";

export interface SessionState {
  /** Emulator initialised for the project's arch. */
  ready: boolean;
  /** Program currently loaded in the emulator (null until assembled + loaded). */
  program: AssembledProgram | null;
  /** Source edited after the loaded program was assembled. */
  stale: boolean;
  /** Assembling in progress. */
  assembling: boolean;
  status: RunStatus;
  snapshot: Snapshot | null;
  /** Snapshot before the most recent state change (for "previous value"). */
  prevSnapshot: Snapshot | null;
  /** Device views from the machine (`views.console?.lines`, screen, ...). */
  views: Record<string, unknown>;
  /** Watched memory windows by watch id. */
  memory: Record<string, MemoryWindowData>;
  delayMs: number;
  lastStop: StopInfo | null;
  /** Diagnostics of the last (live or full) assemble. */
  diagnostics: Diagnostic[];
  /** Last live (not loaded) assemble result; symbols for autocomplete. */
  liveProgram: AssembledProgram | null;
  log: LogEntry[];

  start(): Promise<void>;
  dispose(): void;
  /** Assemble the project and load it; false when it has errors. */
  assembleAndLoad(): Promise<boolean>;
  /** Assemble for diagnostics only (debounced by the edit subscription). */
  lintNow(): Promise<void>;
  step(mode: StepMode): Promise<void>;
  stepBack(n?: number): Promise<void>;
  run(): Promise<void>;
  pause(): Promise<void>;
  reset(): Promise<void>;
  /** Push breakpoints to the emulator (defaults to the project's line breakpoints). */
  setBreakpoints(lines?: LineBreakpoints): Promise<void>;
  setRegister(id: string, value: bigint): Promise<void>;
  writeMemory(addr: number, bytes: Uint8Array): Promise<void>;
  readMemory(addr: number, len: number): Promise<Uint8Array>;
  /** Linear disassembly of `count` instructions from the live memory (empty on failure). */
  disassemble(addr: number, count: number, segment?: number): Promise<DecodedInstr[]>;
  input(ev: KeyInput): Promise<void>;
  /** Set an input device's value (e.g. toggle a switch); the machine publishes the new view. */
  setDeviceInput(deviceId: string, value: number): Promise<void>;
  setDelay(ms: number): Promise<void>;
  /** Add/replace a watched memory window (panels own their ids). */
  setMemoryWatch(w: MemoryWatch): Promise<void>;
  removeMemoryWatch(id: string): Promise<void>;
  addLog(level: LogEntry["level"], message: string): void;
  clearLog(): void;
  /** Apply buffered worker events now (normally done on the next animation frame). */
  flush(): void;
}

export type SessionStore = UseBoundStore<StoreApi<SessionState>>;

export interface SessionDeps {
  /** Called lazily on the first action to create (or re-create after dispose) the services. */
  createServices: () => EmuServices;
  project: ProjectStore;
  /** Frame scheduler for event batching (default requestAnimationFrame, else setTimeout). */
  raf?: (cb: () => void) => void;
  /** Live-lint debounce (default 400 ms). */
  lintDebounceMs?: number;
}

const initial = (delayMs: number) => ({
  ready: false,
  program: null,
  stale: false,
  assembling: false,
  status: "idle" as RunStatus,
  snapshot: null,
  prevSnapshot: null,
  views: {},
  memory: {},
  delayMs,
  lastStop: null,
  diagnostics: [],
  liveProgram: null,
  log: [],
});

function defaultRaf(cb: () => void): void {
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => cb());
  else setTimeout(cb, 16);
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * Session store: assembled program, run status and the live machine state
 * mirrored from the emulator worker. Worker events are buffered and applied
 * once per animation frame.
 */
export function createSessionStore(deps: SessionDeps): SessionStore {
  const { project } = deps;
  const raf = deps.raf ?? defaultRaf;
  const lintMs = deps.lintDebounceMs ?? 400;

  let services: EmuServices | null = null;
  let starting: Promise<void> | null = null;
  let initedArch: string | null = null;
  let logId = 0;
  let lintTimer: ReturnType<typeof setTimeout> | undefined;
  let lintSeq = 0;
  let unsubProject: (() => void) | null = null;
  const watches = new Map<string, MemoryWatch>();

  // buffered events
  let scheduled = false;
  let pSnaps: Snapshot[] = [];
  let pStatus: RunStatus | undefined;
  let pViews: Record<string, unknown> | undefined;
  let pMemory: Record<string, MemoryWindowData> = {};
  let pStop: StopInfo | undefined;
  let pLogs: LogEntry[] = [];

  const store: SessionStore = create<SessionState>()((set, get) => {
    const entry = (level: LogEntry["level"], message: string): LogEntry => ({
      id: ++logId,
      level,
      message,
      time: Date.now(),
    });
    const appendLogs = (log: LogEntry[], more: LogEntry[]) =>
      more.length === 0 ? log : [...log, ...more].slice(-MAX_LOG);

    const svc = (): EmuServices => {
      if (!services) throw new Error("session not started");
      return services;
    };

    const stopText = (info: StopInfo): string => {
      const arch = archById(project.getState().archId);
      let at = String(info.pc);
      try {
        at = arch ? formatAddress(arch, info.pc, get().snapshot?.regs, "code") : at;
      } catch {
        // keep raw
      }
      return `Stopped: ${info.reason} @ ${at}${info.message ? ` (${info.message})` : ""}`;
    };

    const flush = () => {
      scheduled = false;
      if (
        pSnaps.length === 0 &&
        pStatus === undefined &&
        !pViews &&
        !pStop &&
        pLogs.length === 0 &&
        Object.keys(pMemory).length === 0
      ) {
        return;
      }
      const s = get();
      const patch: Partial<SessionState> = {};
      let cur = s.snapshot;
      let prev = s.prevSnapshot;
      for (const snap of pSnaps) {
        if (!cur || cur.steps !== snap.steps) prev = cur;
        cur = snap;
        patch.status = snap.status;
      }
      if (pSnaps.length > 0) {
        patch.snapshot = cur;
        patch.prevSnapshot = prev;
      }
      if (pStatus !== undefined) patch.status = pStatus;
      if (pViews) patch.views = pViews;
      if (Object.keys(pMemory).length > 0) patch.memory = { ...s.memory, ...pMemory };
      const logs = pLogs;
      if (pStop) {
        patch.lastStop = pStop;
        logs.push(entry("info", stopText(pStop)));
      }
      if (logs.length > 0) patch.log = appendLogs(s.log, logs);
      pSnaps = [];
      pStatus = undefined;
      pViews = undefined;
      pMemory = {};
      pStop = undefined;
      pLogs = [];
      set(patch);
    };

    const schedule = () => {
      if (scheduled) return;
      scheduled = true;
      raf(flush);
    };

    const onEvent = (ev: WorkerEvent) => {
      switch (ev.type) {
        case "snapshot":
          pSnaps.push(ev.snapshot);
          if (pSnaps.length > 2) pSnaps = pSnaps.slice(-2);
          break;
        case "status":
          pStatus = ev.status;
          break;
        case "views":
          pViews = ev.views;
          break;
        case "memory":
          for (const w of ev.windows) pMemory[w.id] = w;
          break;
        case "stop":
          pStop = ev.info;
          break;
        case "log":
          pLogs.push(entry(ev.level, ev.message));
          break;
      }
      schedule();
    };

    const dropPending = () => {
      pSnaps = [];
      pStatus = undefined;
      pViews = undefined;
      pMemory = {};
      pStop = undefined;
      pLogs = [];
    };

    const requireArch = () => {
      const p = project.getState();
      const arch = archById(p.archId);
      if (!p.loaded || !arch) throw new Error("no project open");
      return { p, arch };
    };

    const ensureInit = async () => {
      await get().start();
      const { arch } = requireArch();
      if (initedArch !== arch.id) {
        await svc().emu.init(arch.id, machineIdFor(arch));
        initedArch = arch.id;
        set({ ready: true });
        if (watches.size > 0) await svc().emu.watchMemory([...watches.values()]);
      }
    };

    /** Run an emulator action; failures are logged to the console instead of thrown. */
    const guard = async <T>(what: string, fn: () => Promise<T>): Promise<T | undefined> => {
      try {
        return await fn();
      } catch (e) {
        set({ log: appendLogs(get().log, [entry("error", `${what}: ${errMsg(e)}`)]) });
        return undefined;
      }
    };

    const scheduleLint = () => {
      clearTimeout(lintTimer);
      lintTimer = setTimeout(() => void get().lintNow(), lintMs);
    };

    const onProjectChange = (state: ReturnType<ProjectStore["getState"]>, prev: typeof state) => {
      if (state.files !== prev.files && state.loaded && state.id === prev.id) {
        if (get().program) set({ stale: true });
        if (services) scheduleLint();
      }
      if (state.prefs.breakpoints !== prev.prefs.breakpoints && get().program && services) {
        void get().setBreakpoints();
      }
    };

    const savedDelay = readJson<number>(DELAY_KEY);
    const startDelay = typeof savedDelay === "number" && savedDelay >= 0 ? savedDelay : 200;

    return {
      ...initial(startDelay),

      start() {
        if (services) return starting ?? Promise.resolve();
        services = deps.createServices();
        unsubProject = project.subscribe(onProjectChange);
        starting = svc().subscribe(onEvent);
        return starting;
      },

      dispose() {
        clearTimeout(lintTimer);
        unsubProject?.();
        unsubProject = null;
        services?.dispose();
        services = null;
        starting = null;
        initedArch = null;
        watches.clear();
        dropPending();
        lintSeq++;
        set({ ...initial(get().delayMs) });
      },

      async assembleAndLoad() {
        let p: ReturnType<typeof requireArch>["p"];
        try {
          await ensureInit();
          p = requireArch().p;
        } catch (e) {
          set({ log: appendLogs(get().log, [entry("error", errMsg(e))]) });
          return false;
        }
        clearTimeout(lintTimer);
        const seq = ++lintSeq;
        set({ assembling: true });
        try {
          const program = await svc().asm.assemble(p.archId, p.dialectId, {
            files: p.files,
            entry: p.entry,
          });
          if (seq !== lintSeq) return false;
          const errors = program.diagnostics.filter((d) => d.severity === "error").length;
          if (errors > 0) {
            set({
              diagnostics: program.diagnostics,
              liveProgram: program,
              assembling: false,
              log: appendLogs(get().log, [entry("error", `Assembly failed: ${errors} error(s)`)]),
            });
            return false;
          }
          dropPending();
          const snapshot = await svc().emu.load(program);
          set({
            program,
            liveProgram: program,
            stale: false,
            assembling: false,
            diagnostics: program.diagnostics,
            snapshot,
            prevSnapshot: null,
            status: snapshot.status,
            lastStop: null,
            log: appendLogs(get().log, [
              entry(
                "info",
                `Assembled and loaded (${program.format}, ${program.chunks.reduce((n, c) => n + c.bytes.length, 0)} bytes)`,
              ),
            ]),
          });
          await get().setBreakpoints();
          return true;
        } catch (e) {
          set({
            assembling: false,
            log: appendLogs(get().log, [entry("error", `Assemble failed: ${errMsg(e)}`)]),
          });
          return false;
        }
      },

      async lintNow() {
        const p = project.getState();
        if (!p.loaded || !services) return;
        const seq = ++lintSeq;
        try {
          const program = await svc().asm.assemble(p.archId, p.dialectId, {
            files: p.files,
            entry: p.entry,
          });
          if (seq !== lintSeq) return;
          set({ diagnostics: program.diagnostics, liveProgram: program });
        } catch {
          // live lint is best-effort
        }
      },

      async step(mode) {
        await guard("Step", async () => {
          await ensureInit();
          await svc().emu.step(mode);
        });
        flush();
      },

      async stepBack(n = 1) {
        await guard("Step back", async () => {
          await ensureInit();
          await svc().emu.stepBack(n);
        });
        flush();
      },

      async run() {
        await guard("Run", async () => {
          await ensureInit();
          await svc().emu.run({ delayMs: get().delayMs });
        });
      },

      async pause() {
        await guard("Pause", async () => {
          await ensureInit();
          await svc().emu.pause();
        });
        flush();
      },

      async reset() {
        await guard("Reset", async () => {
          await ensureInit();
          const snapshot = await svc().emu.reset();
          dropPending();
          set({ snapshot, prevSnapshot: null, status: snapshot.status, lastStop: null });
        });
      },

      async setBreakpoints(lines) {
        const bps: Breakpoint[] = lineBreakpointsToAddresses(
          get().program,
          lines ?? project.getState().prefs.breakpoints,
        );
        await guard("Set breakpoints", async () => {
          await ensureInit();
          await svc().emu.setBreakpoints(bps);
        });
      },

      async setRegister(id, value) {
        await guard("Set register", async () => {
          await ensureInit();
          const snapshot = await svc().emu.setRegister(id, value);
          flush();
          set({ snapshot });
        });
      },

      async writeMemory(addr, bytes) {
        await guard("Write memory", async () => {
          await ensureInit();
          const snapshot = await svc().emu.writeMemory(addr, bytes);
          flush();
          set({ snapshot });
        });
      },

      async readMemory(addr, len) {
        await ensureInit();
        return svc().emu.readMemory(addr, len);
      },

      async disassemble(addr, count, segment) {
        try {
          await ensureInit();
          return await svc().emu.disassemble(addr, count, segment);
        } catch {
          return [];
        }
      },

      async input(ev) {
        await guard("Input", async () => {
          await ensureInit();
          await svc().emu.input(ev);
        });
      },

      async setDeviceInput(deviceId, value) {
        await guard("Device input", async () => {
          await ensureInit();
          await svc().emu.setDeviceInput(deviceId, value);
        });
      },

      async setDelay(ms) {
        set({ delayMs: ms });
        writeJson(DELAY_KEY, ms);
        if (services && initedArch) await guard("Set delay", () => svc().emu.setDelay(ms));
      },

      async setMemoryWatch(w) {
        watches.set(w.id, w);
        if (services && initedArch) {
          await guard("Watch memory", () => svc().emu.watchMemory([...watches.values()]));
        }
      },

      async removeMemoryWatch(id) {
        watches.delete(id);
        const { [id]: _drop, ...rest } = get().memory;
        set({ memory: rest });
        if (services && initedArch) {
          await guard("Watch memory", () => svc().emu.watchMemory([...watches.values()]));
        }
      },

      addLog(level, message) {
        set({ log: appendLogs(get().log, [entry(level, message)]) });
      },

      clearLog() {
        set({ log: [] });
      },

      flush,
    };
  });
  return store;
}

/** App-wide session bound to the real workers (created lazily on first action). */
export const useSessionStore: SessionStore = createSessionStore({
  createServices: createWorkerServices,
  project: useProjectStore,
});
