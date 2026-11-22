import { ARCH_6502_ID, DIALECT_6502_ID, samples6502 } from "@webemu/arch-6502";
import { X86_DIALECT_ID, x86Arch, x86Samples } from "@webemu/arch-x86";
import { registerSamples } from "@/lib/samples";

let done = false;

/** The single place where architectures hand their sample programs to the UI registry. */
export function registerBuiltinSamples(): void {
  if (done) return;
  done = true;
  registerSamples(
    x86Arch.id,
    x86Samples.map((s) => ({
      id: s.id,
      title: s.title,
      description: s.description,
      source: s.source,
      dialectId: X86_DIALECT_ID,
    })),
  );
  registerSamples(
    ARCH_6502_ID,
    samples6502.map((s) => ({ ...s, dialectId: DIALECT_6502_ID })),
  );
  // other architectures: registerSamples("<arch id>", samples) here, one call each
}
