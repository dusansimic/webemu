import { type AssembledProgram, type BinaryArtifact, flatImage } from "@webemu/emu-core";

const MIME = "application/octet-stream";

/** Raw flat image of the program (lowest to highest chunk, gaps zero-filled). */
export function toBinFile6502(program: AssembledProgram): Uint8Array {
  return flatImage(program).bytes;
}

/** Commodore PRG: 2-byte little-endian load address followed by the flat image. */
export function toPrgFile(program: AssembledProgram): Uint8Array {
  const { base, bytes } = flatImage(program);
  const out = new Uint8Array(bytes.length + 2);
  out[0] = base & 0xff;
  out[1] = (base >> 8) & 0xff;
  out.set(bytes, 2);
  return out;
}

export function export6502(program: AssembledProgram): BinaryArtifact[] {
  if (program.diagnostics.some((d) => d.severity === "error")) return [];
  if (program.chunks.length === 0) return [];
  return [
    { ext: "bin", label: "Raw binary", mime: MIME, bytes: toBinFile6502(program) },
    { ext: "prg", label: "Commodore PRG", mime: MIME, bytes: toPrgFile(program) },
  ];
}
