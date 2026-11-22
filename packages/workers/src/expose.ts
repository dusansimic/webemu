import * as Comlink from "comlink";
import type { AssemblerApi, EmulatorApi, WorkerEvent } from "./api";
import { AssemblerService } from "./assembler-service";
import { registerBuiltins } from "./builtins";
import { EmulatorService } from "./emulator-service";

/** Call inside the emulator worker module. */
export function exposeEmulator(endpoint?: Comlink.Endpoint): EmulatorService {
  registerBuiltins();
  const svc = new EmulatorService();
  Comlink.expose(svc, endpoint);
  return svc;
}

/** Call inside the assembler worker module. */
export function exposeAssembler(endpoint?: Comlink.Endpoint): AssemblerService {
  registerBuiltins();
  const svc = new AssemblerService();
  Comlink.expose(svc, endpoint);
  return svc;
}

/** Main-thread client for a worker running {@link exposeEmulator}. */
export function wrapEmulator(worker: Comlink.Endpoint): Comlink.Remote<EmulatorApi> {
  return Comlink.wrap<EmulatorApi>(worker);
}

/** Main-thread client for a worker running {@link exposeAssembler}. */
export function wrapAssembler(worker: Comlink.Endpoint): Comlink.Remote<AssemblerApi> {
  return Comlink.wrap<AssemblerApi>(worker);
}

/** Register the event listener on a remote emulator (wraps the callback with Comlink.proxy). */
export function subscribe(
  remote: Comlink.Remote<EmulatorApi>,
  cb: (ev: WorkerEvent) => void,
): Promise<void> {
  return remote.subscribe(Comlink.proxy(cb));
}
