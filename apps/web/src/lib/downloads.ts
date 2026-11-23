import type { AssembledProgram } from "@webemu/emu-core";

export interface DownloadInput {
  program: AssembledProgram | null;
  stale: boolean;
  assembling: boolean;
  activeFile: string;
  files: Record<string, string>;
}

export interface Downloads {
  /** Active source file. */
  source: boolean;
  /** Whole project as .zip. */
  zip: boolean;
  /** Binary image(s). */
  binary: boolean;
  /** Listing text. */
  listing: boolean;
  /** Why binary/listing are disabled. */
  reason?: string;
}

/** Which download items are available for the current session state. */
export function computeDownloads(i: DownloadInput): Downloads {
  let reason: string | undefined;
  if (i.assembling) reason = "Assembling…";
  else if (!i.program) reason = "Assemble first";
  else if (i.stale) reason = "Source changed — re-assemble";
  else if (i.program.diagnostics.some((d) => d.severity === "error")) reason = "Fix errors first";
  const ok = reason === undefined;
  return {
    source: !!i.activeFile && i.activeFile in i.files,
    zip: Object.keys(i.files).length >= 1,
    binary: ok,
    listing: ok,
    ...(reason ? { reason } : {}),
  };
}
