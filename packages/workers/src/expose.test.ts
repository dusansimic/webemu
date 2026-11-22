import { assembleToy8, TOY8_ARCH_ID, TOY8_MACHINE_ID } from "@webemu/emu-core/testing";
import type * as Comlink from "comlink";
import { describe, expect, it } from "vitest";
import type { WorkerEvent } from "./api";
import { exposeAssembler, exposeEmulator, subscribe, wrapAssembler, wrapEmulator } from "./expose";

describe("expose / wrap over MessageChannel", () => {
  it("round-trips emulator calls and events", async () => {
    const { port1, port2 } = new MessageChannel();
    exposeEmulator(port1 as unknown as Comlink.Endpoint);
    const remote = wrapEmulator(port2 as unknown as Comlink.Endpoint);
    const events: WorkerEvent[] = [];
    await subscribe(remote, (e) => events.push(e));
    await remote.init(TOY8_ARCH_ID, TOY8_MACHINE_ID);
    const prog = assembleToy8({ files: { "m.t8": "start: lda 5\n hlt\n" }, entry: "m.t8" });
    const snap = await remote.load(prog);
    expect(snap.regs.A).toBe(0n);
    const info = await remote.step("into");
    expect(info.reason).toBe("step");
    expect((await remote.getSnapshot()).regs.A).toBe(5n);
    await new Promise((r) => setTimeout(r, 20));
    expect(events.some((e) => e.type === "stop")).toBe(true);
    port1.close();
    port2.close();
  });

  it("assembler over a channel", async () => {
    const { port1, port2 } = new MessageChannel();
    exposeAssembler(port1 as unknown as Comlink.Endpoint);
    const remote = wrapAssembler(port2 as unknown as Comlink.Endpoint);
    const p = await remote.assemble(TOY8_ARCH_ID, "toy8-asm", {
      files: { "m.t8": "hlt" },
      entry: "m.t8",
    });
    expect(p.chunks[0]?.bytes).toEqual(Uint8Array.of(7));
    port1.close();
    port2.close();
  });
});
