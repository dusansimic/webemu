import { arch6502, DIALECT_6502_ID, templates6502 } from "@webemu/arch-6502";
import { getArch, getMachine, listMachinesForArch } from "@webemu/emu-core";
import { beforeEach, describe, expect, it } from "vitest";
import type { WorkerEvent } from "./api";
import { AssemblerService } from "./assembler-service";
import { registerBuiltins } from "./builtins";
import { EmulatorService } from "./emulator-service";

beforeEach(() => registerBuiltins());

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("6502 through the worker services", () => {
  it("registers the arch and the bare-64k machine", () => {
    expect(getArch(arch6502.id)).toBe(arch6502);
    expect(getMachine("bare-64k")?.archIds).toEqual([arch6502.id]);
    expect(listMachinesForArch(arch6502.id).map((m) => m.id)).toEqual(["bare-64k"]);
  });

  it("assembles, runs and disassembles the hello template", async () => {
    const hello = templates6502.find((t) => t.id === "hello")?.source ?? "";
    const prog = await new AssemblerService().assemble(arch6502.id, DIALECT_6502_ID, {
      files: { "main.s": hello },
      entry: "main.s",
    });
    expect(prog.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const svc = new EmulatorService();
    const events: WorkerEvent[] = [];
    await svc.subscribe((e) => {
      structuredClone(e); // events must be clone-safe
      events.push(e);
    });
    await svc.init(arch6502.id, "bare-64k");
    const snap = await svc.load(prog);
    expect(snap.pc).toBe(0x600);
    expect(snap.regs.SP).toBe(0xfdn);
    const dis = await svc.disassemble(0x600, 3);
    expect(dis.map((d) => d.text)).toEqual(["LDX #$00", "LDA $060F,X", "BEQ $060D"]);
    await svc.run({ delayMs: 0 });
    for (let i = 0; i < 200 && !events.some((e) => e.type === "stop"); i++) await sleep(5);
    const stop = events.find((e) => e.type === "stop");
    expect(stop?.type === "stop" && stop.info.reason).toBe("halt");
    const views = (await svc.getViews()) as { screen: { cells: Uint8Array } };
    const first = Array.from(views.screen.cells.subarray(0, 24).filter((_, i) => i % 2 === 0));
    expect(String.fromCharCode(...first)).toBe("Hello, 6502!");
    expect((await svc.readMemory(0x400, 5)).length).toBe(5);
    expect((await svc.stepBack(1)).reason).toBe("step");
  });
});
