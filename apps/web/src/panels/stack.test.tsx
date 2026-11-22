import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { seedX86Project } from "@/test/x86";

vi.mock("@/stores/sessionStore", async (orig) => {
  const actual = await orig<typeof import("@/stores/sessionStore")>();
  const { useProjectStore } = await import("@/stores/projectStore");
  const { createInProcessServices } = await import("@/workers/client");
  const { AssemblerService, EmulatorService } = await import("@webemu/workers");
  const session = actual.createSessionStore({
    project: useProjectStore,
    createServices: () => createInProcessServices(new EmulatorService(), new AssemblerService()),
    raf: (cb) => queueMicrotask(cb),
    lintDebounceMs: 5,
  });
  return { ...actual, useSessionStore: session };
});

import { useSessionStore } from "@/stores/sessionStore";
import { StackPanel } from "./StackPanel";

/** Step into until the pc reaches `symbol` (a proc/label address). */
async function stepUntil(addr: number, max = 60) {
  const s = useSessionStore.getState();
  for (let i = 0; i < max && useSessionStore.getState().snapshot?.pc !== addr; i++) {
    await s.step("into");
  }
}

beforeEach(async () => {
  seedX86Project("procs");
  await useSessionStore.getState().assembleAndLoad();
});
afterEach(() => {
  cleanup();
  useSessionStore.getState().dispose();
});

describe("StackPanel (x86 procs sample)", () => {
  test("shows SP, BP and the return address after stepping into a CALL", async () => {
    const st = useSessionStore.getState();
    const add3 = st.program?.symbols.find((s) => s.name === "add3")?.addr;
    expect(add3).toBeDefined();
    render(<StackPanel />);
    await stepUntil(add3 ?? 0);
    // push bp ; mov bp, sp
    await useSessionStore.getState().step("into");
    await useSessionStore.getState().step("into");

    await waitFor(() => expect(screen.getByTestId("stack-note-0").textContent).toContain("← SP"));
    // after "push bp; mov bp, sp" SP == BP
    expect(screen.getByTestId("stack-note-0").textContent).toContain("← BP");
    // slot above the saved BP holds the return address into `start`
    const ret = screen.getByTestId("stack-note-1");
    await waitFor(() => expect(ret.textContent).toMatch(/ret → start\+0x[0-9A-F]+/));
    expect(screen.getByTestId("stack-addr-0").textContent).toMatch(/^[0-9A-F]{4}:[0-9A-F]{4}$/);
    expect(screen.getByTestId("frame-0").textContent).toContain("add3");
  });

  test("toggles signed/unsigned and highlights slots changed by the last step", async () => {
    render(<StackPanel />);
    // mov ax,3 ; push ax
    await useSessionStore.getState().step("into");
    await useSessionStore.getState().step("into");
    await waitFor(() => expect(screen.getByTestId("stack-value-0").textContent).toBe("0003"));
    expect(screen.getByTestId("stack-slot-0").dataset.changed).toBe("true");
    expect(screen.getByTestId("stack-slot-1").dataset.changed).toBeUndefined();
    await useSessionStore.getState().step("into"); // mov ax,2
    await waitFor(() => expect(screen.getByTestId("stack-slot-0").dataset.changed).toBeUndefined());
    fireEvent.click(screen.getByTestId("stack-signed"));
    expect(screen.getByTestId("stack-dec-0").textContent).toBe("3");
  });

  test("editing a slot writes memory respecting endianness", async () => {
    render(<StackPanel />);
    await useSessionStore.getState().step("into");
    await useSessionStore.getState().step("into");
    await waitFor(() => expect(screen.getByTestId("stack-value-0").textContent).toBe("0003"));
    fireEvent.doubleClick(screen.getByTestId("stack-value-0"));
    const input = screen.getByTestId("stack-value-0-input");
    fireEvent.change(input, { target: { value: "1234" } });
    await act(async () => {
      fireEvent.keyDown(input, { key: "Enter" });
    });
    await waitFor(() => expect(screen.getByTestId("stack-value-0").textContent).toBe("1234"));
    const snap = useSessionStore.getState().snapshot;
    const bytes = await useSessionStore
      .getState()
      .readMemory((Number(snap?.regs.SS) << 4) + Number(snap?.regs.SP), 2);
    expect(Array.from(bytes)).toEqual([0x34, 0x12]);
  });
});
