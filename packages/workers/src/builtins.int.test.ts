import { X86_DIALECT_ID, x86Samples } from "@webemu/arch-x86";
import { getArch, getMachine, listMachinesForArch } from "@webemu/emu-core";
import { TOY8_ARCH_ID, TOY8_MACHINE_ID } from "@webemu/emu-core/testing";
import { beforeEach, describe, expect, it } from "vitest";
import type { WorkerEvent } from "./api";
import { AssemblerService } from "./assembler-service";
import { registerBuiltins } from "./builtins";
import { EmulatorService } from "./emulator-service";

beforeEach(() => registerBuiltins());

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor(cond: () => boolean, ms = 3000): Promise<void> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error("timeout");
    await sleep(5);
  }
}

interface ScreenView {
  screen: { cols: number; rows: number; cells: Uint8Array };
  console: { lines: string[] };
}
const text = (v: ScreenView) => {
  const { cols, rows, cells } = v.screen;
  const out: string[] = [];
  for (let r = 0; r < rows; r++)
    out.push(
      Array.from({ length: cols }, (_, c) => String.fromCharCode(cells[(r * cols + c) * 2] ?? 32))
        .join("")
        .trimEnd(),
    );
  return out.join("\n").trimEnd();
};

describe("registerBuiltins", () => {
  it("registers toy8, x86-8086 and the pc-dos machine", () => {
    expect(getArch(TOY8_ARCH_ID)).toBeDefined();
    expect(getMachine(TOY8_MACHINE_ID)).toBeDefined();
    const x86 = getArch("x86-8086");
    expect(x86?.dialects.map((d) => d.id)).toEqual([X86_DIALECT_ID]);
    expect(getMachine("pc-dos")?.archIds).toEqual(["x86-8086"]);
    expect(listMachinesForArch("x86-8086").map((m) => m.id)).toEqual(["pc-dos"]);
  });

  it("is idempotent", () => {
    registerBuiltins();
    registerBuiltins();
    expect(listMachinesForArch("x86-8086")).toHaveLength(1);
  });

  it("assembles and runs a sample end to end through the services", async () => {
    const sample = x86Samples.find((s) => s.id === "hello");
    const prog = await new AssemblerService().assemble("x86-8086", X86_DIALECT_ID, {
      files: { "main.asm": sample?.source ?? "" },
      entry: "main.asm",
    });
    expect(prog.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const svc = new EmulatorService();
    const events: WorkerEvent[] = [];
    await svc.subscribe((e) => {
      structuredClone(e);
      events.push(e);
    });
    await svc.init("x86-8086", "pc-dos");
    await svc.load(prog);
    await svc.run({ delayMs: 0 });
    await waitFor(() => events.some((e) => e.type === "stop"));
    const stop = events.find((e) => e.type === "stop");
    expect(stop?.type === "stop" && stop.info.reason).toBe("halt");
    expect(text((await svc.getViews()) as unknown as ScreenView)).toBe("Hello, World!");
  });

  it("stops with wait-input on a key read and resumes by itself after input()", async () => {
    const sample = x86Samples.find((s) => s.id === "keyecho");
    const prog = await new AssemblerService().assemble("x86-8086", X86_DIALECT_ID, {
      files: { "main.asm": sample?.source ?? "" },
      entry: "main.asm",
    });
    const svc = new EmulatorService();
    const events: WorkerEvent[] = [];
    await svc.subscribe((e) => events.push(e));
    await svc.init("x86-8086", "pc-dos");
    await svc.load(prog);
    await svc.run({ delayMs: 0 });
    await waitFor(() => events.some((e) => e.type === "stop"));
    const reasons = () => events.flatMap((e) => (e.type === "stop" ? [e.info.reason] : []));
    expect(reasons()).toEqual(["wait-input"]);
    await svc.input({
      key: "x",
      code: "KeyX",
      ascii: 0x78,
      scan: 0x2d,
      shift: false,
      ctrl: false,
      alt: false,
    });
    await waitFor(() => reasons().length > 1);
    expect(reasons()[1]).toBe("wait-input");
    expect(text((await svc.getViews()) as unknown as ScreenView)).toContain("x");
    await svc.input({
      key: "Escape",
      code: "Escape",
      ascii: 27,
      scan: 1,
      shift: false,
      ctrl: false,
      alt: false,
    });
    await waitFor(() => reasons().length > 2);
    expect(reasons()).toEqual(["wait-input", "wait-input", "halt"]);
  });
});
