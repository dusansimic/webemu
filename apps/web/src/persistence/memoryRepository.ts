import type { ProjectRecord, ProjectRepository } from "./types";

/** In-memory {@link ProjectRepository} (tests, or when IndexedDB is unavailable). */
export class MemoryProjectRepository implements ProjectRepository {
  private readonly map = new Map<string, ProjectRecord>();

  async list(): Promise<ProjectRecord[]> {
    return [...this.map.values()].map((p) => structuredClone(p));
  }

  async get(id: string): Promise<ProjectRecord | undefined> {
    const p = this.map.get(id);
    return p ? structuredClone(p) : undefined;
  }

  async put(project: ProjectRecord): Promise<void> {
    this.map.set(project.id, structuredClone(project));
  }

  async delete(id: string): Promise<void> {
    this.map.delete(id);
  }
}
