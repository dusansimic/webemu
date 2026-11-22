import type { ValueFormat } from "@webemu/emu-core";
import type { LineBreakpoints } from "@/lib/breakpoints";

export interface VarPref {
  format?: ValueFormat;
  count?: number;
}

/** Per-project UI preferences, persisted with the project. */
export interface ProjectPrefs {
  /** Variable display settings keyed by symbol name. */
  vars: Record<string, VarPref>;
  /** Source-line breakpoints. */
  breakpoints: LineBreakpoints;
}

export interface ProjectRecord {
  id: string;
  name: string;
  archId: string;
  dialectId: string;
  files: Record<string, string>;
  entry: string;
  createdAt: number;
  updatedAt: number;
  prefs: ProjectPrefs;
}

export function emptyPrefs(): ProjectPrefs {
  return { vars: {}, breakpoints: {} };
}

/** Storage backend for projects. IndexedDB in the browser, in-memory in tests. */
export interface ProjectRepository {
  list(): Promise<ProjectRecord[]>;
  get(id: string): Promise<ProjectRecord | undefined>;
  put(project: ProjectRecord): Promise<void>;
  delete(id: string): Promise<void>;
}
