/** Structural shape of a text-mode screen view (no dependency on a concrete machine). */
export interface TextScreenViewLike {
  kind: "text-screen";
  cols: number;
  rows: number;
  /** char, attribute pairs; length `cols * rows * 2`. */
  cells: Uint8Array;
  cursor: { row: number; col: number; visible: boolean };
  page?: number;
  mode?: number;
}

export function isTextScreen(v: unknown): v is TextScreenViewLike {
  if (typeof v !== "object" || v === null) return false;
  const o = v as Partial<TextScreenViewLike>;
  return (
    o.kind === "text-screen" &&
    typeof o.cols === "number" &&
    typeof o.rows === "number" &&
    o.cells instanceof Uint8Array
  );
}

/** First view of kind "text-screen" (a view named `screen` wins). */
export function findTextScreen(views: Record<string, unknown>): TextScreenViewLike | undefined {
  if (isTextScreen(views.screen)) return views.screen;
  for (const v of Object.values(views)) if (isTextScreen(v)) return v;
  return undefined;
}

/** `console.lines` view when present. */
export function consoleLines(views: Record<string, unknown>): string[] {
  const c = views.console as { lines?: unknown } | undefined;
  return Array.isArray(c?.lines) ? (c.lines as string[]) : [];
}
