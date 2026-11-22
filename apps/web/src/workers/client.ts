import {
  type AssemblerApi,
  type EmulatorApi,
  subscribe,
  type WorkerEvent,
  wrapAssembler,
  wrapEmulator,
} from "@webemu/workers";

/** Everything the session needs from the worker side; injectable for tests. */
export interface EmuServices {
  emu: EmulatorApi;
  asm: AssemblerApi;
  /** Register the single event listener on the emulator. */
  subscribe(cb: (ev: WorkerEvent) => void): Promise<void>;
  dispose(): void;
}

/** Spawn the emulator + assembler workers and wrap them with Comlink. */
export function createWorkerServices(): EmuServices {
  const emuWorker = new Worker(new URL("./emu.worker.ts", import.meta.url), { type: "module" });
  const asmWorker = new Worker(new URL("./asm.worker.ts", import.meta.url), { type: "module" });
  const emu = wrapEmulator(emuWorker);
  const asm = wrapAssembler(asmWorker);
  return {
    emu,
    asm,
    subscribe: (cb) => subscribe(emu, cb),
    dispose() {
      emuWorker.terminate();
      asmWorker.terminate();
    },
  };
}

/** Wrap in-process services (tests, SSR): same API without Workers. */
export function createInProcessServices(emu: EmulatorApi, asm: AssemblerApi): EmuServices {
  return {
    emu,
    asm,
    subscribe: (cb) => emu.subscribe(cb),
    dispose() {},
  };
}
