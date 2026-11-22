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
import { DevicesPanel } from "./DevicesPanel";

beforeEach(async () => {
  seedX86Project("hello");
  await useSessionStore.getState().assembleAndLoad();
});
afterEach(() => {
  cleanup();
  useSessionStore.getState().dispose();
});

describe("DevicesPanel with a live pc-dos machine", () => {
  test("clicking a switch reaches the machine and the view updates", async () => {
    render(<DevicesPanel />);
    await waitFor(() => expect(screen.getByTestId("switch-0").dataset.on).toBe("false"));
    await act(async () => {
      fireEvent.click(screen.getByTestId("switch-0"));
    });
    await waitFor(() => expect(screen.getByTestId("switch-0").dataset.on).toBe("true"));
    await act(async () => {
      fireEvent.click(screen.getByTestId("switch-3"));
    });
    await waitFor(() => expect(screen.getByTestId("switch-3").dataset.on).toBe("true"));
    expect(screen.getByTestId("switch-0").dataset.on).toBe("true");
    await act(async () => {
      fireEvent.click(screen.getByTestId("switch-0"));
    });
    await waitFor(() => expect(screen.getByTestId("switch-0").dataset.on).toBe("false"));
  });
});
