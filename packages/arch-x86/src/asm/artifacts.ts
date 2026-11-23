import type { AssembledProgram, BinaryArtifact } from "@webemu/emu-core";
import { toBinFile, toComFile, toExeFile } from "./export";

const MIME = "application/octet-stream";

/** Downloadable images for an x86 program, chosen by its output format. */
export function exportX86(program: AssembledProgram): BinaryArtifact[] {
  if (program.diagnostics.some((d) => d.severity === "error")) return [];
  if (program.chunks.length === 0) return [];
  switch (program.format) {
    case "com":
      return [{ ext: "com", label: "COM executable", mime: MIME, bytes: toComFile(program) }];
    case "exe":
      return [{ ext: "exe", label: "EXE executable", mime: MIME, bytes: toExeFile(program) }];
    case "bin":
      return [{ ext: "bin", label: "Raw binary", mime: MIME, bytes: toBinFile(program) }];
    case "boot": {
      const raw = toBinFile(program);
      const bytes = new Uint8Array(Math.max(512, raw.length));
      bytes.set(raw);
      const signed = bytes.length === 512 && bytes[510] === 0x55 && bytes[511] === 0xaa;
      const note = signed ? "" : " (no 55AA signature or size is not 512)";
      return [{ ext: "bin", label: `Boot sector${note}`, mime: MIME, bytes }];
    }
    default:
      return [];
  }
}
