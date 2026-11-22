import { DIALECT_6502_ID, samples6502 } from "@webemu/arch-6502";
import { ensureBuiltins } from "@/lib/arch";
import { useProjectStore } from "@/stores/projectStore";

/** Seed the global project store with a 6502 sample. */
export function seed6502Project(sampleId: string): void {
  ensureBuiltins();
  const sample = samples6502.find((s) => s.id === sampleId);
  if (!sample) throw new Error(`no sample ${sampleId}`);
  useProjectStore.setState({
    loaded: true,
    id: "6502",
    name: sample.title,
    archId: "mos6502",
    dialectId: DIALECT_6502_ID,
    files: { "main.s": sample.source },
    entry: "main.s",
    prefs: { vars: {}, breakpoints: {} },
    dirty: false,
  });
}
