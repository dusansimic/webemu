import { x86Samples } from "@webemu/arch-x86";
import { ensureBuiltins } from "@/lib/arch";
import { useProjectStore } from "@/stores/projectStore";

/** Seed the global project store with an x86 sample (panels read the global stores). */
export function seedX86Project(sampleId: string): void {
  ensureBuiltins();
  const sample = x86Samples.find((s) => s.id === sampleId);
  if (!sample) throw new Error(`no sample ${sampleId}`);
  useProjectStore.setState({
    loaded: true,
    id: "x86",
    name: sample.title,
    archId: "x86-8086",
    dialectId: "emu8086",
    files: { "main.asm": sample.source },
    entry: "main.asm",
    prefs: { vars: {}, breakpoints: {} },
    dirty: false,
  });
}
