// biome-ignore-all lint/style/noNonNullAssertion: tests assert fixtures exist
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { x86Samples } from "@webemu/arch-x86";
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { archById, ensureBuiltins } from "@/lib/arch";
import { resolveAddress } from "@/lib/memoryView";
import { useEditorStore } from "@/stores/editorStore";
import { useInspectorStore } from "@/stores/inspectorStore";
import { useProjectStore } from "@/stores/projectStore";
import { useSessionStore } from "@/stores/sessionStore";
import { mockLayout, mockScroll } from "@/test/memoryLayout";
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

const WRITE_SRC = `#MAKE_COM#
ORG 100h
start:
    mov al, 5
    mov [val], al
    mov ah, 4Ch
    int 21h
val db 0
`;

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
  const ok = await useSessionStore.getState().assembleAndLoad();
  expect(ok).toBe(true);
  return useSessionStore.getState().program!;
}

beforeEach(() => {
  useEditorStore.setState({ activeFile: "main.asm", jump: null, cursor: null });
  useInspectorStore.setState({ target: null });
});
afterEach(() => {
  cleanup();
  useSessionStore.getState().dispose();
});

const sample = (id: string) => x86Samples.find((s) => s.id === id)?.source ?? "";
const step = async (n = 1) => {
  for (let i = 0; i < n; i++) await act(() => useSessionStore.getState().step("into"));
};

describe("address goto parsing (x86)", () => {
  const arch = () => {
    ensureBuiltins();
    return archById("x86-8086")!;
  };
  const regs = { CS: 0x700n, DS: 0x700n, SI: 0x20n, SS: 0x700n, SP: 0xfffen };
  const symbols = [
    {
      name: "start",
      kind: "label" as const,
      addr: 0x7100,
      elemBytes: 1,
      count: 1,
      file: "main.asm",
      line: 3,
    },
  ];
  test("seg:off, hex, register expression and symbols", () => {
    expect(resolveAddress(arch(), "0700:0100", regs, symbols)).toEqual({ ok: true, addr: 0x7100 });
    expect(resolveAddress(arch(), "100h", regs, symbols)).toEqual({ ok: true, addr: 0x100 });
    expect(resolveAddress(arch(), "DS:SI", regs, symbols)).toEqual({ ok: true, addr: 0x7020 });
    expect(resolveAddress(arch(), "ds:si+4", regs, symbols)).toEqual({ ok: true, addr: 0x7024 });
    expect(resolveAddress(arch(), "start", regs, symbols)).toEqual({ ok: true, addr: 0x7100 });
    expect(resolveAddress(arch(), "DS:start", regs, symbols)).toEqual({ ok: true, addr: 0x7100 });
  });
  test("errors are reported", () => {
    expect(resolveAddress(arch(), "", regs, symbols).ok).toBe(false);
    expect(resolveAddress(arch(), "nope!", regs, symbols).ok).toBe(false);
  });
});

describe("DisasmPanel", () => {
  test("listing rows come from the assembled sample", async () => {
    const program = await load(sample("hello"));
    render(<DisasmPanel />);
    const rows = await screen.findAllByTestId("listing-row");
    expect(rows.length).toBeGreaterThan(5);
    const first = program.listing.find((l) => l.bytes.length > 0)!;
    const row = rows.filter((r) => r.dataset.addr === String(first.addr)).pop()!;
    expect(row.textContent).toContain(
      Array.from(first.bytes, (b) => b.toString(16).toUpperCase().padStart(2, "0")).join(" "),
    );
    expect(row.textContent).toContain(first.text.trim());
    expect(row.textContent).toContain("0700:0100");
    expect(row.dataset.pc).toBe("true");
  });

  test("clicking a row jumps the editor to its source line", async () => {
    const program = await load(sample("hello"));
    render(<DisasmPanel />);
    const first = program.listing.find((l) => l.bytes.length > 0)!;
    const rows = await screen.findAllByTestId("listing-row");
    fireEvent.click(rows.filter((r) => r.dataset.addr === String(first.addr)).pop()!);
    expect(useEditorStore.getState().jump).toMatchObject({ file: first.file, line: first.line });
    await waitFor(() => {
      const cur = screen.getAllByTestId("listing-row").find((r) => r.dataset.current === "true");
      expect(cur?.dataset.addr).toBe(String(first.addr));
    });
  });

  test("editor cursor line highlights the matching row", async () => {
    const program = await load(sample("hello"));
    render(<DisasmPanel />);
    const second = program.listing.filter((l) => l.bytes.length > 0)[1]!;
    act(() => useEditorStore.getState().setCursor({ file: second.file, line: second.line }));
    await waitFor(() => {
      const cur = screen.getAllByTestId("listing-row").find((r) => r.dataset.current === "true");
      expect(cur?.dataset.addr).toBe(String(second.addr));
    });
  });

  test("live mode follows the PC while stepping", async () => {
    await load(sample("hello"));
    render(<DisasmPanel />);
    fireEvent.click(screen.getByTestId("mode-live"));
    const pcRow = async () => {
      const rows = await screen.findAllByTestId("live-row");
      return rows.find((r) => r.dataset.pc === "true");
    };
    await waitFor(async () => expect(await pcRow()).toBeTruthy());
    const pc0 = (await pcRow())!.dataset.addr;
    expect(pc0).toBe(String(useSessionStore.getState().snapshot!.pc));
    await step(2);
    await waitFor(async () => {
      const row = await pcRow();
      expect(row?.dataset.addr).toBe(String(useSessionStore.getState().snapshot!.pc));
      expect(row?.dataset.addr).not.toBe(pc0);
    });
    // labels from the symbol table are shown inline
    expect(screen.getAllByTestId("live-label").some((l) => l.textContent === "start:")).toBe(true);
  });

  test("live mode shows jump targets as offsets in the code segment", async () => {
    await load("org 100h\nstart: jmp fwd\nnop\nfwd: nop\nhlt\n");
    render(<DisasmPanel />);
    fireEvent.click(screen.getByTestId("mode-live"));
    await waitFor(async () => {
      const rows = await screen.findAllByTestId("live-row");
      expect(rows[0]?.textContent).toContain("JMP 0103h");
    });
  });

  test("live breakpoint toggle writes a source-line breakpoint", async () => {
    const program = await load(sample("hello"));
    render(<DisasmPanel />);
    fireEvent.click(screen.getByTestId("mode-live"));
    const rows = await screen.findAllByTestId("live-row");
    fireEvent.click(within(rows[0]!).getByTestId("bp-toggle"));
    const line = program.sourceMap.find((e) => e.addr === Number(rows[0]!.dataset.addr))!.line;
    expect(useProjectStore.getState().prefs.breakpoints["main.asm"]).toContain(line);
  });

  test("live goto accepts a symbol and stops following", async () => {
    const program = await load(sample("arrays"));
    render(<DisasmPanel />);
    fireEvent.click(screen.getByTestId("mode-live"));
    await screen.findAllByTestId("live-row");
    const sym = program.symbols.find((s) => s.kind === "label" && s.addr !== program.entry.pc)!;
    const input = screen.getByTestId("disasm-goto");
    fireEvent.change(input, { target: { value: sym.name } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(async () => {
      const rows = await screen.findAllByTestId("live-row");
      expect(rows[0]?.dataset.addr).toBe(String(sym.addr));
    });
  });

  test("goto rejects unknown input", async () => {
    await load(sample("hello"));
    render(<DisasmPanel />);
    const input = screen.getByTestId("disasm-goto");
    fireEvent.change(input, { target: { value: "no such!" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input.dataset.error).toBeTruthy();
  });
});

describe("MemoryPanel", () => {
  const cell = (addr: number) => screen.findByTestId(`mem-${addr}`);

  test("renders hex rows for the watched window starting at the image", async () => {
    const program = await load(WRITE_SRC);
    render(<MemoryPanel />);
    const base = program.chunks[0]!.loadAddr;
    const first = program.chunks[0]!.bytes[0]!;
    await waitFor(async () =>
      expect((await cell(base)).textContent).toBe(
        first.toString(16).toUpperCase().padStart(2, "0"),
      ),
    );
    const row = (await cell(base)).closest("[data-testid=memory-row]")!;
    expect(row.textContent).toContain("0700:0100");
    expect((await cell(base)).dataset.pc).toBe("true");
    // ASCII column keeps non-printables as dots
    expect(row.textContent).toContain("·");
    // variable range marker
    const val = program.symbols.find((s) => s.name === "val")!;
    expect((await cell(val.addr!)).dataset.symbol).toBe("val");
  });

  test("changes after a step that writes memory are highlighted", async () => {
    const program = await load(WRITE_SRC);
    render(<MemoryPanel />);
    const val = program.symbols.find((s) => s.name === "val")!.addr!;
    await waitFor(async () => expect((await cell(val)).textContent).toBe("00"));
    expect((await cell(val)).dataset.changed).toBeUndefined();
    await step(2);
    await waitFor(async () => {
      const c = await cell(val);
      expect(c.textContent).toBe("05");
      expect(c.dataset.changed).toBe("true");
    });
    expect((await cell(val + 1)).dataset.changed).toBeUndefined();
  });

  test("typing two hex digits writes the byte", async () => {
    const program = await load(WRITE_SRC);
    render(<MemoryPanel />);
    const val = program.symbols.find((s) => s.name === "val")!.addr!;
    fireEvent.mouseDown(await cell(val));
    const grid = screen.getByTestId("memory-scroll");
    fireEvent.keyDown(grid, { key: "a" });
    fireEvent.keyDown(grid, { key: "B" });
    await waitFor(async () => expect((await cell(val)).textContent).toBe("AB"));
    expect(Array.from(await useSessionStore.getState().readMemory(val, 1))).toEqual([0xab]);
  });

  test("arrow keys move the cursor and Enter opens the inspector", async () => {
    const program = await load(WRITE_SRC);
    render(<MemoryPanel />);
    const val = program.symbols.find((s) => s.name === "val")!.addr!;
    fireEvent.mouseDown(await cell(val));
    const grid = screen.getByTestId("memory-scroll");
    fireEvent.keyDown(grid, { key: "ArrowLeft" });
    fireEvent.keyDown(grid, { key: "Enter" });
    expect(useInspectorStore.getState().target).toEqual({
      kind: "memory",
      addr: val - 1,
      bits: 16,
    });
    fireEvent.change(screen.getByTestId("inspector-bits"), { target: { value: "32" } });
    fireEvent.doubleClick(await cell(val));
    expect(useInspectorStore.getState().target).toEqual({ kind: "memory", addr: val, bits: 32 });
  });

  test("shift-click selects a range shown in the status line", async () => {
    const program = await load(WRITE_SRC);
    render(<MemoryPanel />);
    const base = program.chunks[0]!.loadAddr;
    fireEvent.mouseDown(await cell(base));
    fireEvent.mouseDown(await cell(base + 3), { shiftKey: true });
    expect(screen.getByTestId("memory-selection").textContent).toContain("length 4");
  });

  test("goto moves the cursor to seg:off and register expressions", async () => {
    await load(WRITE_SRC);
    render(<MemoryPanel />);
    const input = screen.getByTestId("memory-goto");
    fireEvent.change(input, { target: { value: "DS:0010" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() =>
      expect(screen.getByTestId("memory-cursor").textContent).toContain("0700:0010"),
    );
  });

  test("editing is disabled while running", async () => {
    const program = await load(WRITE_SRC);
    render(<MemoryPanel />);
    const base = program.chunks[0]!.loadAddr;
    fireEvent.mouseDown(await cell(base));
    act(() => useSessionStore.setState({ status: "running" }));
    const grid = screen.getByTestId("memory-scroll");
    fireEvent.keyDown(grid, { key: "F" });
    fireEvent.keyDown(grid, { key: "F" });
    expect(screen.getByTestId("memory-status").textContent).toContain("disabled while");
    expect(Array.from(await useSessionStore.getState().readMemory(base, 1))[0]).not.toBe(0xff);
  });
});

describe("ExplainPanel", () => {
  test("disassembles the executed instruction with the code segment from before the step", async () => {
    await load("org 100h\nstart: db 0EAh, 0, 0, 0, 9\n");
    const orig = useSessionStore.getState().disassemble;
    const spy = vi.fn(orig);
    useSessionStore.setState({ disassemble: spy });
    render(<ExplainPanel />);
    const pc0 = useSessionStore.getState().snapshot!.pc;
    await step(1); // far jump: CS changes to 0900h
    expect(useSessionStore.getState().snapshot!.regs.CS).toBe(0x900n);
    await waitFor(() => expect(spy).toHaveBeenCalledWith(pc0, 1, 0x700));
  });
});
