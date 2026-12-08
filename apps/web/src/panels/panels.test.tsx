import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Snapshot } from "@webemu/emu-core";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ensureBuiltins } from "@/lib/arch";
import { useEditorStore } from "@/stores/editorStore";
import { useInspectorStore } from "@/stores/inspectorStore";
import { useProjectStore } from "@/stores/projectStore";
import { useSessionStore } from "@/stores/sessionStore";
import { toyRecord } from "@/test/harness";
import { FlagsPanel } from "./FlagsPanel";
import { InspectorPanel } from "./InspectorPanel";
import { ProblemsPanel } from "./ProblemsPanel";
import { RegistersPanel } from "./RegistersPanel";

const snap = (regs: Record<string, bigint>, extra: Partial<Snapshot> = {}): Snapshot => ({
  regs,
  changedRegs: [],
  pc: 0,
  steps: 0,
  status: "paused",
  callStack: [],
  canStepBack: false,
  ...extra,
});

const setRegister = vi.fn(async () => {});
const writeMemory = vi.fn(async () => {});
const readMemory = vi.fn(async (_a: number, len: number) => new Uint8Array(len));

beforeEach(() => {
  ensureBuiltins();
  const rec = toyRecord();
  useProjectStore.setState({
    loaded: true,
    id: rec.id,
    name: rec.name,
    archId: rec.archId,
    dialectId: rec.dialectId,
    files: rec.files,
    entry: rec.entry,
  });
  useInspectorStore.setState({ target: null });
  useSessionStore.setState({
    snapshot: snap({ A: 0x12n, B: 0n, PC: 0x100n, SP: 0xfffen, F: 0n }),
    prevSnapshot: null,
    setRegister,
    writeMemory,
    readMemory,
    diagnostics: [],
    views: {},
    log: [],
  });
  setRegister.mockClear();
  writeMemory.mockClear();
});
afterEach(cleanup);

const wrap = (ui: React.ReactNode) => render(<TooltipProvider>{ui}</TooltipProvider>);

describe("RegistersPanel (toy8 plugin)", () => {
  test("renders every register of the layout padded to its width", () => {
    wrap(<RegistersPanel />);
    expect(screen.getByTestId("reg-A-value").textContent).toBe("12");
    expect(screen.getByTestId("reg-B-value").textContent).toBe("00");
    expect(screen.getByTestId("reg-PC-value").textContent).toBe("0100");
    expect(screen.getByTestId("reg-SP-value").textContent).toBe("FFFE");
    expect(screen.getByTestId("reg-F-value").textContent).toBe("00");
  });

  test("changed registers are marked", () => {
    useSessionStore.setState({
      snapshot: snap({ A: 1n, B: 0n, PC: 2n, SP: 0n, F: 0n }, { changedRegs: ["A", "PC"] }),
    });
    wrap(<RegistersPanel />);
    expect(screen.getByTestId("reg-A").dataset.changed).toBe("true");
    expect(screen.getByTestId("reg-PC").dataset.changed).toBe("true");
    expect(screen.getByTestId("reg-B").dataset.changed).toBeUndefined();
  });

  test("double-click edits with parseValue syntax and commits on Enter", () => {
    wrap(<RegistersPanel />);
    fireEvent.doubleClick(screen.getByTestId("reg-B-value"));
    const input = screen.getByTestId("reg-B-value-input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "0x2A" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(setRegister).toHaveBeenCalledWith("B", 0x2an);
  });

  test("invalid input is rejected and keeps the editor open", () => {
    wrap(<RegistersPanel />);
    fireEvent.doubleClick(screen.getByTestId("reg-A-value"));
    const input = screen.getByTestId("reg-A-value-input");
    fireEvent.change(input, { target: { value: "zz!" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(setRegister).not.toHaveBeenCalled();
    expect(screen.getByTestId("reg-A-value-input")).toBeTruthy();
  });

  test("click selects the register in the inspector", () => {
    wrap(<RegistersPanel />);
    fireEvent.click(screen.getByTestId("reg-SP-value"));
    expect(useInspectorStore.getState().target).toEqual({ kind: "register", id: "SP" });
  });

  test("label click selects the register without halves", () => {
    wrap(<RegistersPanel />);
    fireEvent.click(screen.getByTestId("reg-SP-label"));
    expect(useInspectorStore.getState().target).toEqual({ kind: "register", id: "SP" });
  });
});

describe("RegistersPanel (x86 halves)", () => {
  beforeEach(() => {
    useProjectStore.setState({ archId: "x86-8086", dialectId: "emu8086" });
    useSessionStore.setState({
      snapshot: snap({
        AX: 0x1234n,
        BX: 0x5678n,
        CX: 0x9abcn,
        DX: 0xdef0n,
        SP: 0xfffen,
        BP: 0n,
        SI: 0n,
        DI: 0n,
        CS: 0n,
        DS: 0n,
        SS: 0n,
        ES: 0n,
        IP: 0n,
        FLAGS: 0n,
      }),
    });
  });

  test("label opens the full register", () => {
    wrap(<RegistersPanel />);
    fireEvent.click(screen.getByTestId("reg-AX-label"));
    expect(useInspectorStore.getState().target).toEqual({ kind: "register", id: "AX" });
  });

  test("halves open the halves", () => {
    wrap(<RegistersPanel />);
    fireEvent.click(screen.getByTestId("reg-AH"));
    expect(useInspectorStore.getState().target).toEqual({ kind: "register", id: "AH" });
    fireEvent.click(screen.getByTestId("reg-AL"));
    expect(useInspectorStore.getState().target).toEqual({ kind: "register", id: "AL" });
  });

  test.each(["A", "B", "C", "D"])("%sX label and halves open their targets", (l) => {
    wrap(<RegistersPanel />);
    fireEvent.click(screen.getByTestId(`reg-${l}X-label`));
    expect(useInspectorStore.getState().target).toEqual({ kind: "register", id: `${l}X` });
    fireEvent.click(screen.getByTestId(`reg-${l}H`));
    expect(useInspectorStore.getState().target).toEqual({ kind: "register", id: `${l}H` });
    fireEvent.click(screen.getByTestId(`reg-${l}L`));
    expect(useInspectorStore.getState().target).toEqual({ kind: "register", id: `${l}L` });
  });

  test("label of a register without halves opens it", () => {
    wrap(<RegistersPanel />);
    fireEvent.click(screen.getByTestId("reg-SP-label"));
    expect(useInspectorStore.getState().target).toEqual({ kind: "register", id: "SP" });
  });

  test("inspector shows the full register after a label click", () => {
    wrap(
      <>
        <RegistersPanel />
        <InspectorPanel />
      </>,
    );
    fireEvent.click(screen.getByTestId("reg-AX-label"));
    expect(screen.getByTestId("inspector-title").textContent).toBe("AX");
    expect(screen.getByTestId("inspector-hex").textContent).toBe("1234");
  });

  test("selection ring and data-selected follow the target", () => {
    wrap(<RegistersPanel />);
    fireEvent.click(screen.getByTestId("reg-AX-label"));
    expect(screen.getByTestId("reg-AX").dataset.selected).toBe("true");
    expect(screen.getByTestId("reg-AH").dataset.selected).toBeUndefined();
    fireEvent.click(screen.getByTestId("reg-AH"));
    expect(screen.getByTestId("reg-AH").dataset.selected).toBe("true");
    expect(screen.getByTestId("reg-AL").dataset.selected).toBeUndefined();
    expect(screen.getByTestId("reg-AX").dataset.selected).toBeUndefined();
  });
});

describe("FlagsPanel", () => {
  test("shows flag bits and toggles via setRegister on the flags register", () => {
    useSessionStore.setState({ snapshot: snap({ A: 0n, B: 0n, PC: 0n, SP: 0n, F: 1n }) });
    wrap(<FlagsPanel />);
    expect(screen.getByTestId("flag-Z").dataset.value).toBe("1");
    expect(screen.getByTestId("flag-C").dataset.value).toBe("0");
    fireEvent.click(screen.getByTestId("flag-C"));
    expect(setRegister).toHaveBeenCalledWith("F", 3n);
    fireEvent.click(screen.getByTestId("flag-Z"));
    expect(setRegister).toHaveBeenCalledWith("F", 0n);
  });

  test("flag changes versus the previous snapshot are highlighted", () => {
    useSessionStore.setState({
      prevSnapshot: snap({ A: 0n, B: 0n, PC: 0n, SP: 0n, F: 0n }),
      snapshot: snap({ A: 0n, B: 0n, PC: 0n, SP: 0n, F: 1n }),
    });
    wrap(<FlagsPanel />);
    expect(screen.getByTestId("flag-Z").dataset.changed).toBe("true");
    expect(screen.getByTestId("flag-C").dataset.changed).toBeUndefined();
  });
});

describe("InspectorPanel", () => {
  const select = (id: string) =>
    act(() => useInspectorStore.getState().setTarget({ kind: "register", id }));

  test("formats every representation", () => {
    useSessionStore.setState({ snapshot: snap({ A: 0xfbn, B: 0n, PC: 0n, SP: 0n, F: 0n }) });
    wrap(<InspectorPanel />);
    select("A");
    expect(screen.getByTestId("inspector-title").textContent).toBe("A");
    expect(screen.getByTestId("inspector-hex").textContent).toBe("FB");
    expect(screen.getByTestId("inspector-udec").textContent).toBe("251");
    expect(screen.getByTestId("inspector-sdec").textContent).toBe("-5");
    expect(screen.getByTestId("inspector-oct").textContent).toBe("373");
    expect(screen.getByTestId("inspector-bin").textContent).toBe("1111 1011");
    expect(screen.getByTestId("bit-0").dataset.on).toBe("1");
    expect(screen.getByTestId("bit-2").dataset.on).toBe("0");
  });

  test("editing a field writes the parsed value", () => {
    wrap(<InspectorPanel />);
    select("B");
    fireEvent.doubleClick(screen.getByTestId("inspector-sdec"));
    const input = screen.getByTestId("inspector-sdec-input");
    fireEvent.change(input, { target: { value: "-1" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(setRegister).toHaveBeenCalledWith("B", 0xffn);
  });

  test("clicking a bit toggles it", () => {
    wrap(<InspectorPanel />);
    select("A"); // 0x12 = 0001 0010
    fireEvent.click(screen.getByTestId("bit-7"));
    expect(setRegister).toHaveBeenCalledWith("A", 0x92n);
  });

  test("previous value is shown when the register changed", () => {
    useSessionStore.setState({
      prevSnapshot: snap({ A: 0x01n, B: 0n, PC: 0n, SP: 0n, F: 0n }),
    });
    wrap(<InspectorPanel />);
    select("A");
    expect(screen.getByTestId("inspector-previous").textContent).toContain("01");
  });

  test("memory word target reads and writes through the session", async () => {
    readMemory.mockResolvedValueOnce(Uint8Array.of(0x34, 0x12));
    wrap(<InspectorPanel />);
    act(() => useInspectorStore.getState().setTarget({ kind: "memory", addr: 0x200, bits: 16 }));
    await screen.findByText("1234");
    expect(readMemory).toHaveBeenCalledWith(0x200, 2);
    fireEvent.doubleClick(screen.getByTestId("inspector-hex"));
    const input = screen.getByTestId("inspector-hex-input");
    fireEvent.change(input, { target: { value: "beef" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(writeMemory).toHaveBeenCalledWith(0x200, Uint8Array.of(0xef, 0xbe));
  });
});

describe("ProblemsPanel", () => {
  test("clicking a diagnostic jumps the editor to its line", () => {
    useSessionStore.setState({
      diagnostics: [{ severity: "error", file: "main.t8", line: 4, col: 2, message: "boom" }],
    });
    render(<ProblemsPanel />);
    fireEvent.click(screen.getByText("boom"));
    expect(useEditorStore.getState().jump).toMatchObject({ file: "main.t8", line: 4, col: 2 });
  });

  test("console tab shows machine console lines and session log", async () => {
    useSessionStore.setState({
      views: { console: { lines: ["hello"] } },
      log: [{ id: 1, level: "info", message: "Stopped: halt @ 0006", time: 0 }],
    });
    render(<ProblemsPanel />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Console" }));
    fireEvent.click(screen.getByRole("tab", { name: "Console" }));
    expect(await screen.findByText("hello")).toBeTruthy();
    expect(screen.getByText("Stopped: halt @ 0006")).toBeTruthy();
  });
});
