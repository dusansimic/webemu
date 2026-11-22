import { create, type StoreApi, type UseBoundStore } from "zustand";
import { archById, defaultFileName } from "@/lib/arch";
import { getProjectRepository } from "@/persistence";
import { emptyPrefs, type ProjectRecord, type ProjectRepository } from "@/persistence/types";

export interface NewProjectInput {
  name: string;
  archId: string;
  dialectId: string;
  /** Template id from `dialect.templates`; blank file when omitted/unknown. */
  templateId?: string;
  /** Entry file text; wins over `templateId` (used by "Open sample"). */
  source?: string;
}

export interface ImportInput {
  /** File name, e.g. `prog.asm`. */
  fileName: string;
  text: string;
  archId: string;
  dialectId: string;
  name?: string;
}

export interface ProjectsState {
  projects: ProjectRecord[];
  loaded: boolean;
  load(): Promise<void>;
  create(input: NewProjectInput): Promise<ProjectRecord>;
  importFile(input: ImportInput): Promise<ProjectRecord>;
  rename(id: string, name: string): Promise<void>;
  remove(id: string): Promise<void>;
}

export type ProjectsStore = UseBoundStore<StoreApi<ProjectsState>>;

export function newProjectId(): string {
  return (
    globalThis.crypto?.randomUUID?.() ??
    `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  );
}

const byUpdated = (a: ProjectRecord, b: ProjectRecord) => b.updatedAt - a.updatedAt;

/** Projects list store (CRUD over a {@link ProjectRepository}). */
export function createProjectsStore(repoOverride?: ProjectRepository): ProjectsStore {
  const repoFn = () => repoOverride ?? getProjectRepository();
  return create<ProjectsState>()((set, get) => ({
    projects: [],
    loaded: false,

    async load() {
      const projects = (await repoFn().list()).sort(byUpdated);
      set({ projects, loaded: true });
    },

    async create({ name, archId, dialectId, templateId, source }) {
      const arch = archById(archId);
      const dialect = arch?.dialects.find((d) => d.id === dialectId);
      if (!arch || !dialect) throw new Error(`unknown architecture/dialect ${archId}/${dialectId}`);
      const template = dialect.templates.find((t) => t.id === templateId);
      const entry = defaultFileName(dialect.fileExtension);
      const now = Date.now();
      const rec: ProjectRecord = {
        id: newProjectId(),
        name: name.trim() || "Untitled",
        archId,
        dialectId,
        files: { [entry]: source ?? template?.source ?? "" },
        entry,
        createdAt: now,
        updatedAt: now,
        prefs: emptyPrefs(),
      };
      await repoFn().put(rec);
      set({ projects: [rec, ...get().projects].sort(byUpdated) });
      return rec;
    },

    async importFile({ fileName, text, archId, dialectId, name }) {
      const now = Date.now();
      const rec: ProjectRecord = {
        id: newProjectId(),
        name: (name ?? fileName.replace(/\.[^.]+$/, "")) || "Imported",
        archId,
        dialectId,
        files: { [fileName]: text },
        entry: fileName,
        createdAt: now,
        updatedAt: now,
        prefs: emptyPrefs(),
      };
      await repoFn().put(rec);
      set({ projects: [rec, ...get().projects].sort(byUpdated) });
      return rec;
    },

    async rename(id, name) {
      const rec = await repoFn().get(id);
      if (!rec) return;
      const next = { ...rec, name: name.trim() || rec.name, updatedAt: Date.now() };
      await repoFn().put(next);
      set({
        projects: get()
          .projects.map((p) => (p.id === id ? next : p))
          .sort(byUpdated),
      });
    },

    async remove(id) {
      await repoFn().delete(id);
      set({ projects: get().projects.filter((p) => p.id !== id) });
    },
  }));
}

export const useProjectsStore: ProjectsStore = createProjectsStore();
