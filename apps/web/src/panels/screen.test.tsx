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
import { ScreenPanel } from "./ScreenPanel";

const styles: string[] = [];
const ctx = {
  font: "",
  set fillStyle(v: string) {
    styles.push(v);
  },
  textBaseline: "",
  fillRect: vi.fn(),
  fillText: vi.fn(),
  measureText: vi.fn(() => ({ width: 9 })),
};

beforeEach(() => {
  styles.length = 0;
  ctx.fillRect.mockClear();
  ctx.fillText.mockClear();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    () => ctx as unknown as CanvasRenderingContext2D,
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useSessionStore.getState().dispose();
});

async function load(sample: string) {
  seedX86Project(sample);
  const st = useSessionStore.getState();
  await st.setDelay(0);
  await st.assembleAndLoad();
  await st.run();
  await waitFor(() => expect(useSessionStore.getState().status).not.toBe("running"));
  useSessionStore.getState().flush();
}

describe("ScreenPanel", () => {
  test("says so when the machine has no screen", () => {
    seedX86Project("hello");
    useSessionStore.setState({ views: {} });
    render(<ScreenPanel />);
    expect(screen.getByText("This machine has no screen")).toBeTruthy();
  });

  test("draws the hello sample text on the canvas", async () => {
    await load("hello");
    render(<ScreenPanel />);
    await waitFor(() => {
      const texts = ctx.fillText.mock.calls.map((c) => String(c[0]));
      expect(texts.some((t) => t.includes("Hello"))).toBe(true);
    });
  });

  test("video sample draws coloured cells", async () => {
    await load("video");
    render(<ScreenPanel />);
    await waitFor(() => expect(ctx.fillRect.mock.calls.length).toBeGreaterThan(2));
    expect(ctx.fillText).toHaveBeenCalled();
    // several distinct CGA colours are used
    expect(new Set(styles).size).toBeGreaterThan(3);
  });

  test("machine log is collapsed by default and expands", async () => {
    await load("hello");
    useSessionStore.setState({
      views: { ...useSessionStore.getState().views, console: { lines: ["boot ok"] } },
    });
    render(<ScreenPanel />);
    expect(screen.queryByTestId("screen-log-lines")).toBeNull();
    fireEvent.click(screen.getByText(/Machine log/));
    expect(screen.getByTestId("screen-log-lines").textContent).toContain("boot ok");
  });

  test("keystrokes reach the machine and resume a program waiting for input", async () => {
    seedX86Project("keyecho");
    const st = useSessionStore.getState();
    await st.setDelay(0);
    await st.assembleAndLoad();
    await st.run();
    await waitFor(() => expect(useSessionStore.getState().status).toBe("waiting-input"));
    render(<ScreenPanel />);
    expect(screen.getByTestId("screen-waiting").textContent).toContain("click the screen and type");
    const focus = screen.getByTestId("screen-focus");
    expect(focus.getAttribute("tabindex")).toBe("0");

    // F5 belongs to the IDE: not consumed
    expect(fireEvent.keyDown(focus, { key: "F5", code: "F5" })).toBe(true);
    // typed keys are consumed (preventDefault)
    let notPrevented = true;
    await act(async () => {
      notPrevented = fireEvent.keyDown(focus, { key: "q", code: "KeyQ" });
    });
    expect(notPrevented).toBe(false);
    await waitFor(() => {
      const view = useSessionStore.getState().views.screen as { cells: Uint8Array };
      expect(Array.from(view.cells.slice(0, 600)).includes(0x71)).toBe(true);
    });
    // program consumed the key and is waiting again
    await waitFor(() => expect(useSessionStore.getState().status).toBe("waiting-input"));

    // ESC ends the program
    await act(async () => {
      fireEvent.keyDown(focus, { key: "Escape", code: "Escape" });
    });
    await waitFor(() => expect(useSessionStore.getState().status).toBe("halted"));
  });

  test("paste dialog types text one character at a time", async () => {
    seedX86Project("keyecho");
    const st = useSessionStore.getState();
    await st.setDelay(0);
    await st.assembleAndLoad();
    await st.run();
    await waitFor(() => expect(useSessionStore.getState().status).toBe("waiting-input"));
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
    render(<ScreenPanel />);
    await act(async () => {
      fireEvent.click(screen.getByTestId("screen-paste"));
    });
    const ta = await screen.findByTestId("paste-text");
    fireEvent.change(ta, { target: { value: "xyz" } });
    await act(async () => {
      fireEvent.click(screen.getByTestId("paste-send"));
    });
    await waitFor(() => {
      const view = useSessionStore.getState().views.screen as { cells: Uint8Array };
      const chars = Array.from(view.cells).filter((_, i) => i % 2 === 0);
      const s = String.fromCharCode(...chars);
      expect(s).toContain("xyz");
    });
    // let the paste loop finish (button re-enabled) so its final setState can't outlive jsdom
    await waitFor(() =>
      expect((screen.getByTestId("screen-paste") as HTMLButtonElement).disabled).toBe(false),
    );
  });
});
