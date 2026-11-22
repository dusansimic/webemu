import { type DBSchema, type IDBPDatabase, openDB } from "idb";
import type { ProjectRecord, ProjectRepository } from "./types";

interface WebemuDb extends DBSchema {
  projects: {
    key: string;
    value: ProjectRecord;
    indexes: { updatedAt: number };
  };
}

export const DB_NAME = "webemu";
export const DB_VERSION = 1;

/** IndexedDB-backed {@link ProjectRepository}: db "webemu", store "projects". */
export class IdbProjectRepository implements ProjectRepository {
  private dbPromise: Promise<IDBPDatabase<WebemuDb>> | null = null;

  private db(): Promise<IDBPDatabase<WebemuDb>> {
    this.dbPromise ??= openDB<WebemuDb>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        const store = db.createObjectStore("projects", { keyPath: "id" });
        store.createIndex("updatedAt", "updatedAt");
      },
    });
    return this.dbPromise;
  }

  async list(): Promise<ProjectRecord[]> {
    return (await this.db()).getAll("projects");
  }

  async get(id: string): Promise<ProjectRecord | undefined> {
    return (await this.db()).get("projects", id);
  }

  async put(project: ProjectRecord): Promise<void> {
    await (await this.db()).put("projects", project);
  }

  async delete(id: string): Promise<void> {
    await (await this.db()).delete("projects", id);
  }
}
