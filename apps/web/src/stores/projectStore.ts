import type { ValueFormat } from "@webemu/emu-core";
import { create, type StoreApi, type UseBoundStore } from "zustand";
import { toggleLine } from "@/lib/breakpoints";
import { getProjectRepository } from "@/persistence";
import {
  emptyPrefs,
  type ProjectPrefs,
  type ProjectRecord,
  type ProjectRepository,
  type VarPref,
} from "@/persistence/types";

export interface ProjectState {
  /** True once a project is open (fields below are valid). */
  loaded: boolean;
  id: string;
  name: string;
  archId: string;
  dialectId: string;
  files: Record<string, string>;
  entry: string;
  prefs: ProjectPrefs;
  createdAt: number;
  /** Unsaved changes pending autosave. */
  dirty: boolean;

  /** Load a project from the repository; resolves false when the id is unknown. */
  open(id: string): Promise<boolean>;
  close(): void;
  /** Write pending changes now (autosave is debounced 500 ms). */
  flush(): Promise<void>;

  setFile(path: string, text: string): void;
  addFile(path: string, text?: string): boolean;
  renameFile(from: string, to: string): boolean;
  deleteFile(path: string): boolean;
  setEntry(path: string): void;

  toggleBreakpoint(file: string, line: number): void;
  clearBreakpoints(): void;
  setVarPref(name: string, pref: VarPref): void;
  setVarFormat(name: string, format: ValueFormat): void;
}

export type ProjectStore = UseBoundStore<StoreApi<ProjectState>>;

export interface ProjectStoreOptions {
  repo?: ProjectRepository;
  /** Autosave debounce (default 500 ms). */
  debounceMs?: number;
}

const BLANK = {
  loaded: false,
  id: "",
  name: "",
  archId: "",
  dialectId: "",
  files: {} as Record<string, string>,
  entry: "",
  prefs: emptyPrefs(),
  createdAt: 0,
  dirty: false,
};

/** Store for the currently open project with debounced autosave to IndexedDB. */
export function createProjectStore(opts: ProjectStoreOptions = {}): ProjectStore {
  const debounceMs = opts.debounceMs ?? 500;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const repo = () => opts.repo ?? getProjectRepository();

  const store: ProjectStore = create<ProjectState>()((set, get) => {
    const mutate = (patch: Partial<ProjectState>) => {
      if (!get().loaded) return;
      set({ ...patch, dirty: true });
      schedule();
    };
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void get().flush(), debounceMs);
    };

    return {
      ...BLANK,

      async open(id) {
        clearTimeout(timer);
        const rec = await repo().get(id);
        if (!rec) return false;
        set({
          ...BLANK,
          loaded: true,
          id: rec.id,
          name: rec.name,
          archId: rec.archId,
          dialectId: rec.dialectId,
          files: rec.files,
          entry: rec.entry,
          prefs: { ...emptyPrefs(), ...rec.prefs },
          createdAt: rec.createdAt,
        });
        return true;
      },

      close() {
        clearTimeout(timer);
        set({ ...BLANK, prefs: emptyPrefs() });
      },

      async flush() {
        clearTimeout(timer);
        const s = get();
        if (!s.loaded || !s.dirty) return;
        const rec: ProjectRecord = {
          id: s.id,
          name: s.name,
          archId: s.archId,
          dialectId: s.dialectId,
          files: s.files,
          entry: s.entry,
          createdAt: s.createdAt,
          updatedAt: Date.now(),
          prefs: s.prefs,
        };
        set({ dirty: false });
        try {
          await repo().put(rec);
        } catch (e) {
          set({ dirty: true });
          console.error("autosave failed", e);
        }
      },

      setFile(path, text) {
        const { files } = get();
        if (files[path] === text) return;
        mutate({ files: { ...files, [path]: text } });
      },

      addFile(path, text = "") {
        const { files } = get();
        if (!path.trim() || path in files) return false;
        mutate({ files: { ...files, [path]: text } });
        return true;
      },

      renameFile(from, to) {
        const s = get();
        if (!(from in s.files) || !to.trim() || to in s.files) return false;
        const files: Record<string, string> = {};
        for (const [k, v] of Object.entries(s.files)) files[k === from ? to : k] = v;
        const breakpoints = { ...s.prefs.breakpoints };
        const moved = breakpoints[from];
        if (moved) {
          delete breakpoints[from];
          breakpoints[to] = moved;
        }
        mutate({
          files,
          entry: s.entry === from ? to : s.entry,
          prefs: { ...s.prefs, breakpoints },
        });
        return true;
      },

      deleteFile(path) {
        const s = get();
        if (!(path in s.files) || path === s.entry) return false;
        const files = { ...s.files };
        delete files[path];
        const breakpoints = { ...s.prefs.breakpoints };
        delete breakpoints[path];
        mutate({ files, prefs: { ...s.prefs, breakpoints } });
        return true;
      },

      setEntry(path) {
        if (path in get().files) mutate({ entry: path });
      },

      toggleBreakpoint(file, line) {
        const { prefs } = get();
        const lines = toggleLine(prefs.breakpoints[file], line);
        const breakpoints = { ...prefs.breakpoints, [file]: lines };
        if (lines.length === 0) delete breakpoints[file];
        mutate({ prefs: { ...prefs, breakpoints } });
      },

      clearBreakpoints() {
        mutate({ prefs: { ...get().prefs, breakpoints: {} } });
      },

      setVarPref(name, pref) {
        const { prefs } = get();
        mutate({
          prefs: { ...prefs, vars: { ...prefs.vars, [name]: { ...prefs.vars[name], ...pref } } },
        });
      },

      setVarFormat(name, format) {
        get().setVarPref(name, { format });
      },
    };
  });
  return store;
}

export const useProjectStore: ProjectStore = createProjectStore();
