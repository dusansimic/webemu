import { afterEach, describe, expect, test, vi } from "vitest";
import { createHarness, type Harness } from "@/test/harness";

let h: Harness;
afterEach(() => h?.session.getState().dispose());

describe("session store", () => {
  test("assembleAndLoad loads the program and initial snapshot", async () => {
    h = await createHarness();
    const ok = await h.session.getState().assembleAndLoad();
    const s = h.session.getState();
    expect(ok).toBe(true);
    expect(s.program?.chunks.length).toBeGreaterThan(0);
    expect(s.snapshot?.steps).toBe(0);
    expect(s.stale).toBe(false);
    expect(s.status).toBe("paused");
  });

  test("assemble errors are reported and nothing is loaded", async () => {
    h = await createHarness("  bogus 1\n");
    const ok = await h.session.getState().assembleAndLoad();
    const s = h.session.getState();
    expect(ok).toBe(false);
    expect(s.program).toBeNull();
    expect(s.diagnostics.some((d) => d.severity === "error")).toBe(true);
  });

  test("step updates snapshot, previous snapshot and changed registers", async () => {
    h = await createHarness();
    const st = h.session.getState();
    await st.assembleAndLoad();
    await st.step("into");
    const s = h.session.getState();
    expect(s.snapshot?.steps).toBe(1);
    expect(s.snapshot?.regs.A).toBe(5n);
    expect(s.snapshot?.changedRegs).toContain("A");
    expect(s.prevSnapshot?.steps).toBe(0);
    expect(s.snapshot?.canStepBack).toBe(true);
  });

  test("stepBack restores the previous state", async () => {
    h = await createHarness();
    const st = h.session.getState();
    await st.assembleAndLoad();
    await st.step("into");
    await st.step("into");
    await st.stepBack();
    expect(h.session.getState().snapshot?.regs.A).toBe(5n);
    expect(h.session.getState().snapshot?.steps).toBe(1);
  });

  test("editing marks the session stale; lintNow reports live diagnostics", async () => {
    h = await createHarness();
    const st = h.session.getState();
    await st.assembleAndLoad();
    h.project.getState().setFile("main.t8", "  nope 1\n");
    expect(h.session.getState().stale).toBe(true);
    await vi.waitFor(() =>
      expect(h.session.getState().diagnostics.some((d) => d.severity === "error")).toBe(true),
    );
    // the loaded program is untouched
    expect(h.session.getState().program).not.toBeNull();
  });

  test("line breakpoints translate to addresses and stop a run", async () => {
    h = await createHarness();
    const st = h.session.getState();
    await st.assembleAndLoad();
    h.project.getState().toggleBreakpoint("main.t8", 4); // out 0x10 at addr 4
    await vi.waitFor(() => expect(h.session.getState().program).not.toBeNull());
    await st.setBreakpoints();
    await st.setDelay(0);
    await st.run();
    await vi.waitFor(() => expect(h.session.getState().lastStop?.reason).toBe("breakpoint"));
    const s = h.session.getState();
    expect(s.snapshot?.pc).toBe(4);
    expect(s.status).toBe("paused");
    expect(s.log.some((l) => l.message.startsWith("Stopped: breakpoint"))).toBe(true);
  });

  test("run to halt reports halted status", async () => {
    h = await createHarness();
    const st = h.session.getState();
    await st.assembleAndLoad();
    await st.setDelay(0);
    await st.run();
    await vi.waitFor(() => expect(h.session.getState().status).toBe("halted"));
    expect(h.session.getState().snapshot?.regs.A).toBe(8n);
  });

  test("reset returns to the entry state", async () => {
    h = await createHarness();
    const st = h.session.getState();
    await st.assembleAndLoad();
    await st.step("into");
    await st.reset();
    expect(h.session.getState().snapshot?.steps).toBe(0);
    expect(h.session.getState().snapshot?.regs.A).toBe(0n);
  });

  test("setRegister, writeMemory and readMemory round-trip", async () => {
    h = await createHarness();
    const st = h.session.getState();
    await st.assembleAndLoad();
    await st.setRegister("B", 0x42n);
    expect(h.session.getState().snapshot?.regs.B).toBe(0x42n);
    await st.writeMemory(0x100, Uint8Array.of(1, 2, 3));
    expect(Array.from(await st.readMemory(0x100, 3))).toEqual([1, 2, 3]);
  });

  test("failed actions are logged, not thrown", async () => {
    h = await createHarness();
    await h.session.getState().step("into"); // nothing loaded
    expect(h.session.getState().log.at(-1)?.level).toBe("error");
  });

  test("memory watches are cached by id", async () => {
    h = await createHarness();
    const st = h.session.getState();
    await st.assembleAndLoad();
    await st.writeMemory(0x200, Uint8Array.of(9, 8));
    await st.setMemoryWatch({ id: "w", addr: 0x200, len: 2 });
    await vi.waitFor(() => expect(h.session.getState().memory.w?.bytes[0]).toBe(9));
    await st.removeMemoryWatch("w");
    expect(h.session.getState().memory.w).toBeUndefined();
  });
});
