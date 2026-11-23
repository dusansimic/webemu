import type { AssembledProgram, BinaryArtifact } from "@webemu/emu-core";
import { strToU8, zipSync } from "fflate";
import { archById, availableArchs } from "@/lib/arch";

/** Triggers a browser download of `bytes` (or UTF-8 `text`) as `name`. */
export function downloadBytes(
  name: string,
  bytes: Uint8Array | string,
  mime = "application/octet-stream",
): void {
  const part = typeof bytes === "string" ? bytes : (bytes as BlobPart);
  const url = URL.createObjectURL(new Blob([part], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revoke later: revoking synchronously can cancel the download in some browsers.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Strips characters that are invalid in file names; trims; max 64 chars. */
export function sanitizeFileName(s: string): string {
  return (
    s
      // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping control chars on purpose
      .replace(/[/\\:*?"<>|\u0000-\u001f\u007f]/g, "")
      .trim()
      .slice(0, 64)
      .trim()
  );
}

/** Stem of the entry file, else the sanitized project name, else "program". */
export function baseName(entry: string, projectName: string): string {
  const file = entry.split(/[/\\]/).pop() ?? "";
  const dot = file.lastIndexOf(".");
  const stem = sanitizeFileName(dot > 0 ? file.slice(0, dot) : file);
  if (stem) return stem;
  return sanitizeFileName(projectName) || "program";
}

/** Zips project files (folder paths preserved). */
export function zipProject(files: Record<string, string>): Uint8Array {
  const data: Record<string, Uint8Array> = {};
  for (const [path, text] of Object.entries(files)) data[path] = strToU8(text);
  return zipSync(data, { level: 6 });
}

/** Binary images the program's dialect can export (empty when unsupported). */
export function binaryArtifacts(program: AssembledProgram): BinaryArtifact[] {
  // x86's assembler stamps arch "x86" while the registered id is "x86-8086", so fall back
  // to a dialect-id search across all registered archs.
  const arch =
    archById(program.arch) ??
    availableArchs().find((a) => a.dialects.some((d) => d.id === program.dialect));
  const dialect = arch?.dialects.find((d) => d.id === program.dialect);
  return dialect?.exportBinary?.(program) ?? [];
}
