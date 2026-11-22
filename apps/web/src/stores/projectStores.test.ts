import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ensureBuiltins } from "@/lib/arch";
import { MemoryProjectRepository } from "@/persistence/memoryRepository";
import { createProjectStore } from "./projectStore";
import { createProjectsStore } from "./projectsStore";

beforeEach(() => ensureBuiltins());
afterEach(() => vi.useRealTimers());

describe("projects store (CRUD)", () => {
  test("create from a template, rename, delete", async () => {
    const repo = new MemoryProjectRepository();
    const store = createProjectsStore(repo);
    const rec = await store.getState().create({
      name: "  First ",
      archId: "toy8",
      dialectId: "toy8-asm",
      templateId: "hello",
    });
    expect(rec.name).toBe("First");
    expect(rec.entry).toBe("main.t8");
    expect(rec.files["main.t8"]).toContain("lda");
    expect((await repo.list()).length).toBe(1);

    await store.getState().rename(rec.id, "Second");
    expect(store.getState().projects[0]?.name).toBe("Second");
    expect((await repo.get(rec.id))?.name).toBe("Second");

    await store.getState().remove(rec.id);
    expect(store.getState().projects).toEqual([]);
    expect(await repo.get(rec.id)).toBeUndefined();
  });

  test("import keeps the file name as entry", async () => {
    const store = createProjectsStore(new MemoryProjectRepository());
    const rec = await store.getState().importFile({
      fileName: "prog.t8",
      text: "hlt\n",
      archId: "toy8",
      dialectId: "toy8-asm",
    });
    expect(rec.entry).toBe("prog.t8");
    expect(rec.name).toBe("prog");
  });

  test("load sorts by most recently updated", async () => {
    const repo = new MemoryProjectRepository();
    const base = {
      archId: "toy8",
      dialectId: "toy8-asm",
      files: {},
      entry: "a",
      prefs: { vars: {}, breakpoints: {} },
    };
    await repo.put({ ...base, id: "a", name: "a", createdAt: 1, updatedAt: 10 });
    await repo.put({ ...base, id: "b", name: "b", createdAt: 1, updatedAt: 20 });
    const store = createProjectsStore(repo);
    await store.getState().load();
    expect(store.getState().projects.map((p) => p.id)).toEqual(["b", "a"]);
  });
});

describe("project store (open project)", () => {
  async function open() {
    const repo = new MemoryProjectRepository();
    const created = await createProjectsStore(repo)
      .getState()
      .create({ name: "P", archId: "toy8", dialectId: "toy8-asm" });
    const store = createProjectStore({ repo, debounceMs: 500 });
    expect(await store.getState().open(created.id)).toBe(true);
    return { repo, store, id: created.id };
  }

  test("unknown id resolves false", async () => {
    const store = createProjectStore({ repo: new MemoryProjectRepository() });
    expect(await store.getState().open("nope")).toBe(false);
  });

  test("autosave is debounced by 500 ms", async () => {
    const { repo, store, id } = await open();
    vi.useFakeTimers();
    store.getState().setFile("main.t8", "one");
    store.getState().setFile("main.t8", "two");
    await vi.advanceTimersByTimeAsync(499);
    expect((await repo.get(id))?.files["main.t8"]).toBe("");
    await vi.advanceTimersByTimeAsync(2);
    expect((await repo.get(id))?.files["main.t8"]).toBe("two");
    expect(store.getState().dirty).toBe(false);
  });

  test("file add / rename / delete keep entry and breakpoints consistent", async () => {
    const { store } = await open();
    const s = () => store.getState();
    expect(s().addFile("inc.t8", "x")).toBe(true);
    expect(s().addFile("inc.t8")).toBe(false);
    s().toggleBreakpoint("main.t8", 3);
    expect(s().renameFile("main.t8", "prog.t8")).toBe(true);
    expect(s().entry).toBe("prog.t8");
    expect(s().prefs.breakpoints["prog.t8"]).toEqual([3]);
    expect(s().deleteFile("prog.t8")).toBe(false); // entry
    expect(s().deleteFile("inc.t8")).toBe(true);
    s().toggleBreakpoint("prog.t8", 3);
    expect(s().prefs.breakpoints).toEqual({});
  });

  test("variable formats persist in prefs", async () => {
    const { repo, store, id } = await open();
    store.getState().setVarFormat("msg", "ascii");
    await store.getState().flush();
    expect((await repo.get(id))?.prefs.vars.msg?.format).toBe("ascii");
  });
});
