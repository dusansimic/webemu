import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { MemoryProjectRepository, setProjectRepository } from "@/persistence";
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

import { useInspectorStore } from "@/stores/inspectorStore";
import { useProjectStore } from "@/stores/projectStore";
import { useSessionStore } from "@/stores/sessionStore";
import { VariablesPanel } from "./VariablesPanel";

let repo: MemoryProjectRepository;

beforeEach(async () => {
  repo = new MemoryProjectRepository();
  setProjectRepository(repo);
  seedX86Project("arrays");
  useInspectorStore.setState({ target: null });
  await useSessionStore.getState().assembleAndLoad();
});
afterEach(() => {
  cleanup();
  setProjectRepository(null);
  useSessionStore.getState().dispose();
});

const value = (name: string) => screen.getByTestId(`var-value-${name}`).textContent;

describe("VariablesPanel (x86 arrays sample)", () => {
  test("lists variables with address, type and default element counts", async () => {
    render(<VariablesPanel />);
    expect(screen.getByTestId("var-row-text").textContent).toContain("byte");
    expect(screen.getByTestId("var-row-words").textContent).toContain("word");
    expect(screen.getByTestId("var-addr-words").textContent).toMatch(/^[0-9A-F]{4}:[0-9A-F]{4}$/);
    // 16 chars + '$' = 17 elements, capped at 16; squares has 5
    expect((screen.getByTestId("var-elements-text") as HTMLInputElement).value).toBe("16");
    expect((screen.getByTestId("var-elements-squares") as HTMLInputElement).value).toBe("5");
    await waitFor(() => expect(value("words")).toBe("03E8, 07D0, 0BB8"));
    expect(value("squares")).toBe("00, 00, 00, 00, 00");
  });

  test("format select re-renders the value and persists to project prefs", async () => {
    render(<VariablesPanel />);
    await waitFor(() => expect(value("words")).toBe("03E8, 07D0, 0BB8"));
    fireEvent.change(screen.getByTestId("var-format-words"), { target: { value: "udec" } });
    expect(value("words")).toBe("1000, 2000, 3000");
    fireEvent.change(screen.getByTestId("var-format-text"), { target: { value: "ascii" } });
    expect(value("text")).toBe('"hello, world 123"');
    fireEvent.change(screen.getByTestId("var-format-words"), { target: { value: "bin" } });
    expect(value("words")).toContain("0000 0011 1110 1000");
    expect(useProjectStore.getState().prefs.vars.words).toMatchObject({ format: "bin" });
    await act(async () => {
      await useProjectStore.getState().flush();
    });
    expect((await repo.get("x86"))?.prefs.vars.text?.format).toBe("ascii");
  });

  test("elements count limits the displayed values and persists", async () => {
    render(<VariablesPanel />);
    await waitFor(() => expect(value("words")).toBe("03E8, 07D0, 0BB8"));
    fireEvent.change(screen.getByTestId("var-elements-words"), { target: { value: "2" } });
    await waitFor(() => expect(value("words")).toBe("03E8, 07D0"));
    expect(useProjectStore.getState().prefs.vars.words?.count).toBe(2);
  });

  test("editing writes memory (string, list and expression) and highlights the change", async () => {
    render(<VariablesPanel />);
    await waitFor(() => expect(value("words")).toBe("03E8, 07D0, 0BB8"));

    fireEvent.click(screen.getByTestId("var-edit-words"));
    const input = screen.getByTestId("var-edit-input") as HTMLInputElement;
    expect(input.value).toBe("0x03E8, 0x07D0, 0x0BB8");
    fireEvent.change(input, { target: { value: "5 + 2, 0FFFFh, -1" } });
    await act(async () => {
      fireEvent.click(screen.getByTestId("var-edit-ok"));
    });
    await waitFor(() => expect(value("words")).toBe("0007, FFFF, FFFF"));

    fireEvent.doubleClick(screen.getByTestId("var-value-buffer"));
    const dlg = screen.getByTestId("var-edit-dialog");
    fireEvent.change(within(dlg).getByTestId("var-edit-input"), {
      target: { value: "'hi', 0" },
    });
    await act(async () => {
      fireEvent.click(within(dlg).getByTestId("var-edit-ok"));
    });
    await waitFor(() => expect(value("buffer")).toMatch(/^68, 69, 00|^68, 69/));
  });

  test("invalid input shows an error and writes nothing", async () => {
    render(<VariablesPanel />);
    await waitFor(() => expect(value("squares")).toBe("00, 00, 00, 00, 00"));
    fireEvent.click(screen.getByTestId("var-edit-squares"));
    fireEvent.change(screen.getByTestId("var-edit-input"), { target: { value: "300" } });
    fireEvent.click(screen.getByTestId("var-edit-ok"));
    expect(screen.getByTestId("var-edit-error").textContent).toContain("out of range");
    expect(value("squares")).toBe("00, 00, 00, 00, 00");
  });

  test("clicking a variable selects its address in the inspector", async () => {
    render(<VariablesPanel />);
    fireEvent.click(screen.getByTestId("var-row-words"));
    const t = useInspectorStore.getState().target;
    const addr = useSessionStore.getState().program?.symbols.find((s) => s.name === "words")?.addr;
    expect(t).toEqual({ kind: "memory", addr, bits: 16 });
  });

  test("values changed by a step are highlighted", async () => {
    render(<VariablesPanel />);
    await waitFor(() => expect(value("text")).toBeTruthy());
    const st = useSessionStore.getState();
    const upper = st.program?.symbols.find((s) => s.name === "upper_loop")?.addr;
    expect(upper).toBeDefined();
    // run until the first character is upper-cased in memory
    for (let i = 0; i < 400; i++) {
      await useSessionStore.getState().step("into");
      if (screen.getByTestId("var-row-text").dataset.changed) break;
    }
    await waitFor(() => expect(screen.getByTestId("var-row-text").dataset.changed).toBe("true"));
  });
});
