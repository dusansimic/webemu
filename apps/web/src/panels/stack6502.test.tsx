import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { arch6502 } from "@webemu/arch-6502";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { stackPointerLinear } from "@/lib/memoryView";
import { computeStackWindow, frameForSlot, stackBase } from "@/lib/stackLayout";
import { seed6502Project } from "@/test/mos6502";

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

describe("stack layout helpers (6502)", () => {
  const regs = { SP: 0xfdn, PC: 0x600n };
  test("page-1 base for windows and the SP marker", () => {
    expect(stackBase(arch6502, regs)).toBe(0x100);
    expect(stackPointerLinear(arch6502, regs)).toBe(0x1fd);
    const w = computeStackWindow(arch6502, regs, 2, 4);
    expect(w?.spLinear).toBe(0x1fd);
    // offsets above $FF do not exist: the window is clipped at $01FF
    expect(w?.slots.map((s) => s.linear)).toEqual([0x1fb, 0x1fc, 0x1fd, 0x1fe, 0x1ff]);
    expect(w?.watchAddr).toBe(0x1fb);
    expect(w?.watchLen).toBe(5);
  });
  test("return address spans two slots and holds return - 1", () => {
    const frame = { callerPc: 0x602, returnAddr: 0x605, target: 0x60a, sp: 0xfb };
    const read = (off: number, n: number) => (off === 0xfc && n === 2 ? 0x0604n : undefined);
    expect(frameForSlot(arch6502, regs, [frame], 0xfc, read)).toBe(frame);
    expect(frameForSlot(arch6502, regs, [frame], 0xfb, read)).toBeUndefined();
    expect(frameForSlot(arch6502, regs, [frame], 0xfd, read)).toBeUndefined();
  });
});

beforeEach(async () => {
  seed6502Project("calls");
  await useSessionStore.getState().assembleAndLoad();
});
afterEach(() => {
  cleanup();
  useSessionStore.getState().dispose();
});

describe("StackPanel (6502 calls sample)", () => {
  test("shows $01xx addresses, the SP marker and the JSR return annotation", async () => {
    render(<StackPanel />);
    const st = useSessionStore.getState();
    for (let i = 0; i < 3; i++) await st.step("into"); // ldx, lda, jsr put
    await waitFor(() => expect(screen.getByTestId("stack-note-0").textContent).toContain("← SP"));
    expect(screen.getByTestId("stack-addr-0").textContent).toBe("01FB");
    const ret = screen.getByTestId("stack-note-1");
    await waitFor(() => expect(ret.textContent).toMatch(/ret → start\+0x[0-9A-F]+/));
    expect(screen.getByTestId("stack-addr-1").textContent).toBe("01FC");
    expect(screen.getByTestId("frame-0").textContent).toContain("put");
  });
});
