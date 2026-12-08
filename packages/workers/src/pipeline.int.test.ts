import { arch6502, DIALECT_6502_ID, samples6502 } from "@webemu/arch-6502";
import { X86_DIALECT_ID, x86Samples } from "@webemu/arch-x86";
import { beforeEach, describe, expect, it } from "vitest";
import type { WorkerEvent } from "./api";
import { AssemblerService } from "./assembler-service";
import { registerBuiltins } from "./builtins";
import { EmulatorService } from "./emulator-service";

beforeEach(() => registerBuiltins());

async function waitFor(cond: () => boolean, ms = 5000): Promise<void> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error("timeout");
    await new Promise((r) => setTimeout(r, 5));
  }
}

async function start(archId: string, dialect: string, machine: string, file: string, src: string) {
  const prog = await new AssemblerService().assemble(archId, dialect, {
    files: { [file]: src },
    entry: file,
  });
  expect(prog.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const svc = new EmulatorService();
  const events: WorkerEvent[] = [];
  await svc.subscribe((e) => {
    structuredClone(e);
    events.push(e);
  });
  await svc.init(archId, machine);
  const first = await svc.load(prog);
  return { svc, events, first };
}

const stops = (events: WorkerEvent[]) =>
  events.flatMap((e) => (e.type === "stop" ? [e.info.reason] : []));

describe("x86 through the worker services", () => {
  it("steps, steps back to the exact earlier state, then runs to halt", async () => {
    const src = x86Samples.find((s) => s.id === "loops")?.source ?? "";
    const { svc, events, first } = await start(
      "x86-8086",
      X86_DIALECT_ID,
      "pc-dos",
      "main.asm",
      src,
    );
    expect(first.steps).toBe(0);
    expect(first.canStepBack).toBe(false);

    const before = await svc.getSnapshot();
    for (let i = 0; i < 5; i++) expect((await svc.step("into")).reason).toBe("step");
    const after = await svc.getSnapshot();
    expect(after.steps).toBe(5);
    expect(after.canStepBack).toBe(true);
    expect(after.pc).not.toBe(before.pc);

    expect((await svc.stepBack(5)).reason).toBe("step");
    const back = await svc.getSnapshot();
    expect(back.pc).toBe(before.pc);
    expect(back.regs).toEqual(before.regs);
    expect(back.canStepBack).toBe(false);

    await svc.run({ delayMs: 0 });
    await waitFor(() => stops(events).includes("halt"));
    expect(stops(events).at(-1)).toBe("halt");
    expect((await svc.getSnapshot()).status).toBe("halted");
    expect(events.some((e) => e.type === "snapshot")).toBe(true);
    expect(events.some((e) => e.type === "views")).toBe(true);

    // History survives the halt: going back leaves the halted state
    expect((await svc.stepBack(1)).reason).toBe("step");
    expect((await svc.getSnapshot()).status).not.toBe("halted");
  });

  it("reset reloads the program and clears history", async () => {
    const src = x86Samples.find((s) => s.id === "hello")?.source ?? "";
    const { svc, first } = await start("x86-8086", X86_DIALECT_ID, "pc-dos", "main.asm", src);
    await svc.step("into");
    await svc.step("into");
    const reset = await svc.reset();
    expect(reset.pc).toBe(first.pc);
    expect(reset.steps).toBe(0);
    expect(reset.canStepBack).toBe(false);
  });
});

describe("6502 through the worker services", () => {
  it("runs the counter sample to halt, steps back and checks memory", async () => {
    const src = samples6502.find((s) => s.id === "counter")?.source ?? "";
    const { svc, events, first } = await start(
      arch6502.id,
      DIALECT_6502_ID,
      "bare-64k",
      "main.s",
      src,
    );
    await svc.run({ delayMs: 0 });
    await waitFor(() => stops(events).includes("halt"));
    const done = await svc.getSnapshot();
    expect(done.status).toBe("halted");
    expect(done.steps).toBeGreaterThan(10);
    const screen = await svc.readMemory(0x400, 10);
    expect(String.fromCharCode(...screen)).toBe("0123456789");

    expect((await svc.stepBack(1)).reason).toBe("step");
    const back = await svc.getSnapshot();
    expect(back.steps).toBe(done.steps - 1);
    expect(back.pc).not.toBe(first.pc);
  });
});
