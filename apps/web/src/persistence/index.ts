import { IdbProjectRepository } from "./idbRepository";
import { MemoryProjectRepository } from "./memoryRepository";
import type { ProjectRepository } from "./types";

export * from "./idbRepository";
export * from "./memoryRepository";
export * from "./types";

let repo: ProjectRepository | null = null;

/** Process-wide repository: IndexedDB when available, otherwise in memory. */
export function getProjectRepository(): ProjectRepository {
  repo ??=
    typeof indexedDB === "undefined" ? new MemoryProjectRepository() : new IdbProjectRepository();
  return repo;
}

/** Override the process-wide repository (tests). */
export function setProjectRepository(next: ProjectRepository | null): void {
  repo = next;
}
