export * from "./diagnostics";
export * from "./engine";
export * from "./expr";
export * from "./lexer";
export * from "./macro";
export * from "./output";
export * from "./source";
export * from "./symbols";

/** Structural subset of emu-core `AssembleInput` (kept here so dialects need no extra import). */
export interface AssembleInputLike {
  files: Record<string, string>;
  entry: string;
  options?: Record<string, unknown>;
}
