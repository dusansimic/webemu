// biome-ignore-all lint/style/noNonNullAssertion: tests assert fixtures exist
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { InstructionDialog } from "@/ide/InstructionDialog";
import { ensureBuiltins } from "@/lib/arch";
import { useEditorStore } from "@/stores/editorStore";
import { useInstructionStore } from "@/stores/instructionStore";
import { useLayoutStore } from "@/stores/layoutStore";
import { useMemoryViewStore } from "@/stores/memoryViewStore";
import { useProjectStore } from "@/stores/projectStore";
import { useSessionStore } from "@/stores/sessionStore";
import { mockLayout, mockScroll } from "@/test/memoryLayout";
import { seed6502Project } from "@/test/mos6502";
import { DisasmPanel } from "./DisasmPanel";
import { ExplainPanel } from "./ExplainPanel";
import { MemoryPanel } from "./MemoryPanel";

vi.mock("@/workers/client", async (orig) => {
  const m = await orig<typeof import("@/workers/client")>();
  const { EmulatorService, AssemblerService } = await import("@webemu/workers");
  return {
    ...m,
    createWorkerServices: () =>
      m.createInProcessServices(new EmulatorService(), new AssemblerService()),
  };
});

const ACCEPTANCE = `org 100h
start: jmp fwd
nop
fwd: mov ax, [bx+si+4]
mov al, msg
je start
jmp far ptr start
int 21h
mov word ptr es:[di-2], 1234h
msg db 65
`;

const STARTUP =
  ".model small\n.stack 100h\n.data\nmsg db 'x'\n.code\nmain proc\n .startup\n mov dx, offset msg\n .exit\nmain endp\nend main\n";

beforeAll(() => {
  mockLayout();
  mockScroll();
});

async function load(source: string) {
  ensureBuiltins();
  useProjectStore.setState({
    loaded: true,
    id: "p-test",
    name: "x86 test",
    archId: "x86-8086",
    dialectId: "emu8086",
    files: { "main.asm": source },
    entry: "main.asm",
  });
  expect(await useSessionStore.getState().assembleAndLoad()).toBe(true);
  return useSessionStore.getState().program!;
}

beforeEach(() => {
  useEditorStore.setState({ activeFile: "main.asm", jump: null, cursor: null });
  useInstructionStore.getState().close();
  useMemoryViewStore.setState({ request: null });
});
afterEach(() => {
  cleanup();
  useInstructionStore.getState().close();
  useSessionStore.getState().dispose();
});

const rowFor = (text: RegExp) =>
  screen.getAllByTestId("listing-row").find((r) => text.test(r.textContent ?? ""))!;

describe("instruction dialog from the listing", () => {
  test("clicking the bytes opens the dialog and does not move the editor", async () => {
    await load(ACCEPTANCE);
    const jump = vi.spyOn(useEditorStore.getState(), "jumpTo");
    render(
      <>
        <DisasmPanel />
        <InstructionDialog />
      </>,
    );
    const row = rowFor(/jmp fwd/i);
    const btn = within(row).getByRole("button", { name: "Explain EB 01" });
    fireEvent.click(btn);
    expect(jump).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("JMP 0103h")).toBeTruthy();
    expect(dialog.textContent).toContain("0102h + 01h = 0103h");
    expect(within(dialog).getByTestId("instr-address-link").textContent).toBe("0700:0103");
    expect(within(dialog).getByTestId("instr-label").textContent).toBe("fwd");
    // other row areas still move the editor
    fireEvent.click(within(row).getAllByText(/jmp fwd/i)[0]!);
    expect(jump).toHaveBeenCalled();
  });

  test("clicking one byte highlights its part", async () => {
    await load(ACCEPTANCE);
    render(
      <>
        <DisasmPanel />
        <InstructionDialog />
      </>,
    );
    const row = rowFor(/je start/i);
    const second = row.querySelector<HTMLElement>('[data-byte="1"]')!;
    fireEvent.click(second, { detail: 1 });
    const dialog = await screen.findByRole("dialog");
    const active = within(dialog)
      .getAllByTestId("instr-part")
      .filter((p) => p.dataset.active === "true");
    expect(active).toHaveLength(1);
    expect(active[0]?.dataset.kind).toBe("distance");
  });

  test("keyboard activation highlights no part", async () => {
    await load(ACCEPTANCE);
    render(
      <>
        <DisasmPanel />
        <InstructionDialog />
      </>,
    );
    fireEvent.click(within(rowFor(/je start/i)).getByTestId("instr-bytes"));
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog)
        .queryAllByTestId("instr-part")
        .some((p) => p.dataset.active),
    ).toBe(false);
  });

  test("a data row has no button", async () => {
    await load(ACCEPTANCE);
    render(<DisasmPanel />);
    const row = rowFor(/msg db 65/i);
    expect(within(row).queryByRole("button", { name: /Explain/ })).toBeNull();
    expect(row.textContent).toContain("41");
  });

  test(".STARTUP and .EXIT rows show one section for each instruction", async () => {
    const program = await load(STARTUP);
    render(
      <>
        <DisasmPanel />
        <InstructionDialog />
      </>,
    );
    const line = program.listing.find((l) => /\.startup/i.test(l.text))!;
    expect(line.code).toBeDefined();
    const row = screen
      .getAllByTestId("listing-row")
      .find((r) => r.dataset.addr === String(line.addr) && /startup/i.test(r.textContent ?? ""))!;
    fireEvent.click(within(row).getByTestId("instr-bytes"));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getAllByTestId("instr-section").length).toBeGreaterThan(1);
  });

  test("an instruction at PC does not say it uses current registers", async () => {
    await load(ACCEPTANCE);
    render(
      <>
        <DisasmPanel />
        <InstructionDialog />
      </>,
    );
    // PC is at the first instruction (jmp). mov ax,[bx+si+4] is not at PC.
    fireEvent.click(within(rowFor(/mov ax/i)).getByTestId("instr-bytes"));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByTestId("instr-live-note").textContent).toContain("BX, SI, DS");
  });
});

describe("address link", () => {
  test("closes the dialog and selects the bytes in the Memory panel", async () => {
    await load(ACCEPTANCE);
    render(
      <StrictMode>
        <DisasmPanel />
        <InstructionDialog />
        <MemoryPanel />
      </StrictMode>,
    );
    fireEvent.click(within(rowFor(/int 21h/i)).getByTestId("instr-bytes"));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByTestId("instr-address-link").textContent).toBe("0000:0084");
    fireEvent.click(within(dialog).getByTestId("instr-address-link"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.querySelector('[data-testid="mem-132"]')).toBeTruthy());
    const cells = () => [...document.querySelectorAll<HTMLElement>('[data-selected="true"]')];
    await waitFor(() =>
      expect(cells().map((c) => c.dataset.addr)).toEqual(["132", "133", "134", "135"]),
    );
    expect(document.querySelector<HTMLElement>('[data-cursor="true"]')?.dataset.addr).toBe("132");
    expect(useMemoryViewStore.getState().request).toBeNull();
    expect(document.activeElement?.getAttribute("role")).toBe("grid");
  });

  test("a handled request does not replay on a remount", async () => {
    await load(ACCEPTANCE);
    const first = render(<MemoryPanel />);
    act(() => useMemoryViewStore.getState().show(0x7110, 2));
    await waitFor(() => expect(useMemoryViewStore.getState().request).toBeNull());
    first.unmount();
    render(<MemoryPanel />);
    // The panel starts at the loaded image again: the cursor is the image start, not 7110h.
    await waitFor(() =>
      expect(document.querySelector<HTMLElement>('[data-cursor="true"]')?.dataset.addr).toBe(
        String(0x7100),
      ),
    );
  });

  test("show() opens the Memory panel", () => {
    const openPanel = vi.spyOn(useLayoutStore.getState(), "openPanel");
    useMemoryViewStore.getState().show(5, 1);
    expect(openPanel).toHaveBeenCalledWith("memory", "Memory");
    expect(useLayoutStore.getState().mobilePanel).toBe("memory");
  });
});

describe("Explain panel", () => {
  test("bytes open the dialog with the values from before the step", async () => {
    await load(ACCEPTANCE);
    render(
      <>
        <ExplainPanel />
        <InstructionDialog />
      </>,
    );
    await act(() => useSessionStore.getState().step("into"));
    const btn = await screen.findByRole("button", { name: "Explain EB 01" });
    fireEvent.click(btn);
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("0700:0103");
    expect(within(dialog).queryByTestId("instr-live-note")).toBeNull();
  });
});

describe("6502", () => {
  test("bytes stay plain text", async () => {
    seed6502Project("calls");
    await useSessionStore.getState().assembleAndLoad();
    render(<DisasmPanel />);
    const rows = await screen.findAllByTestId("listing-row");
    expect(rows.length).toBeGreaterThan(0);
    expect(screen.queryAllByTestId("instr-bytes")).toHaveLength(0);
  });
});
