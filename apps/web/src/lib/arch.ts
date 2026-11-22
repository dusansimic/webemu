import { type ArchPlugin, getArch, listArchs } from "@webemu/emu-core";
import { registerBuiltins } from "@webemu/workers";
import { registerBuiltinSamples } from "@/lib/builtinSamples";

/** Preferred default architecture when it is registered. */
export const PREFERRED_ARCH_ID = "x86-8086";

let done = false;

/**
 * Registers every built-in arch/machine on the MAIN thread (the UI needs plugin
 * metadata: registers, flags, addressing, dialects). Workers do it on their own.
 */
export function ensureBuiltins(): void {
  if (done) return;
  registerBuiltins();
  registerBuiltinSamples();
  done = true;
}

export function availableArchs(): ArchPlugin[] {
  ensureBuiltins();
  return listArchs();
}

/** "x86-8086" when registered, otherwise the first registered arch. */
export function defaultArchId(): string | undefined {
  const archs = availableArchs();
  return (archs.find((a) => a.id === PREFERRED_ARCH_ID) ?? archs[0])?.id;
}

export function archById(id: string | undefined): ArchPlugin | undefined {
  if (!id) return undefined;
  ensureBuiltins();
  return getArch(id);
}

/** Machine profile used for an arch (first one the plugin lists). */
export function machineIdFor(arch: ArchPlugin): string {
  const id = arch.machines[0];
  if (!id) throw new Error(`architecture "${arch.id}" lists no machine profile`);
  return id;
}

/** Normalised file name (`main.asm`) from a dialect's `fileExtension`. */
export function defaultFileName(ext: string, base = "main"): string {
  return `${base}.${ext.replace(/^\./, "")}`;
}
