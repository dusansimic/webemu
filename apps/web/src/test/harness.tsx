import { toy8Arch } from "@webemu/emu-core/testing";
import { AssemblerService, EmulatorService } from "@webemu/workers";
import { ensureBuiltins } from "@/lib/arch";
import { MemoryProjectRepository } from "@/persistence/memoryRepository";
import { emptyPrefs, type ProjectRecord } from "@/persistence/types";
import { createProjectStore, type ProjectStore } from "@/stores/projectStore";
import { createSessionStore, type SessionStore } from "@/stores/sessionStore";
import { createInProcessServices } from "@/workers/client";

export const TOY_SOURCE = [
  "start:", // 1
  "  lda 0x05", // 2  addr 0
  "  add 0x03", // 3  addr 2
  "  out 0x10", // 4  addr 4
  "  hlt", // 5  addr 6
  "",
].join("\n");

export const TOY_ARCH_ID = toy8Arch.id;
export const TOY_DIALECT_ID = "toy8-asm";

export function toyRecord(source = TOY_SOURCE): ProjectRecord {
  return {
    id: "p1",
    name: "Toy",
    archId: TOY_ARCH_ID,
    dialectId: TOY_DIALECT_ID,
    files: { "main.t8": source },
    entry: "main.t8",
    createdAt: 1,
    updatedAt: 1,
    prefs: emptyPrefs(),
  };
}

export interface Harness {
  repo: MemoryProjectRepository;
  project: ProjectStore;
  session: SessionStore;
}

/** Project + session stores wired to in-process services (no Workers). */
export async function createHarness(source?: string): Promise<Harness> {
  ensureBuiltins();
  const repo = new MemoryProjectRepository();
  await repo.put(toyRecord(source));
  const project = createProjectStore({ repo, debounceMs: 500 });
  await project.getState().open("p1");
  const session = createSessionStore({
    project,
    createServices: () => createInProcessServices(new EmulatorService(), new AssemblerService()),
    raf: (cb) => queueMicrotask(cb),
    lintDebounceMs: 5,
  });
  return { repo, project, session };
}
