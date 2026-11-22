import { Debugger } from "@webemu/emu-core";
import { describe, expect, it } from "vitest";
import type { PcDosViews } from "./machine";
import { assemble, com, errorsOf, loadSource, newMachine, run } from "./test-helpers";

const view = (m: { getViews(): unknown }, id: string) =>
  (m.getViews() as PcDosViews).devices.find((d) => d.id === id)?.view;

describe("devices on the PC machine", () => {
  it("exposes devices in getViews with id, name and a kind-tagged view", () => {
    const m = newMachine();
    const devs = (m.getViews() as PcDosViews).devices;
    expect(devs.map((d) => [d.id, d.view.kind])).toEqual([
      ["led-bar", "led-bar"],
      ["seven-seg", "seven-seg"],
      ["switches", "switches"],
    ]);
    expect(devs.every((d) => d.name.length > 0)).toBe(true);
  });

  it("OUT/IN reach the devices", () => {
    const m = loadSource(
      com(
        `mov ax, 0F00Fh\nout 10h, ax\nmov al, 0Eh\nout 22h, al\nin ax, 10h\nmov bx, ax\nin al, 30h\nmov cl, al\nint 20h`,
      ),
    );
    m.setDeviceInput("switches", 0x5a);
    run(m);
    expect(view(m, "led-bar")).toMatchObject({ value: 0xf00f });
    expect(view(m, "seven-seg")).toMatchObject({ digits: [0, 0, 0x0e, 0] });
    expect(Number(m.cpu.getReg("BX"))).toBe(0xf00f);
    expect(Number(m.cpu.getReg("CL"))).toBe(0x5a);
  });

  it("reset darkens LEDs and display", () => {
    const m = loadSource(com("mov ax, 1\nout 10h, ax\nmov al, 7\nout 20h, al\nint 20h"));
    run(m);
    expect(view(m, "led-bar")).toMatchObject({ value: 1 });
    m.reset();
    expect(view(m, "led-bar")).toMatchObject({ value: 0 });
    expect(view(m, "seven-seg")).toMatchObject({ digits: [0, 0, 0, 0] });
  });

  it("device registers are journal-safe: step back restores them", () => {
    const p = assemble(
      com("mov ax, 1\nout 10h, ax\nmov ax, 2\nout 10h, ax\nmov al, 5\nout 21h, al\nint 20h"),
    );
    expect(errorsOf(p)).toEqual([]);
    const m = newMachine();
    const dbg = new Debugger(m, { journalCapacity: 10_000 });
    dbg.load(p);
    const seen: unknown[] = [];
    let n = 0;
    for (; n < 100; n++) {
      seen.push([view(m, "led-bar"), view(m, "seven-seg")]);
      if (dbg.stepInto().reason === "halt") break;
    }
    expect(view(m, "led-bar")).toMatchObject({ value: 2 });
    for (let i = n - 1; i >= 0; i--) {
      dbg.stepBack(1);
      expect([view(m, "led-bar"), view(m, "seven-seg")]).toEqual(seen[i]);
    }
  });

  it("saveExtraState does not allocate while devices are quiet", () => {
    const m = newMachine();
    const a = m.saveExtraState();
    expect(m.saveExtraState()).toBe(a);
    m.setDeviceInput("switches", 1);
    expect(m.saveExtraState()).not.toBe(a);
  });

  it("switch input is part of the journal too", () => {
    const m = newMachine();
    m.setDeviceInput("switches", 3);
    const snap = m.saveExtraState();
    m.setDeviceInput("switches", 9);
    m.restoreExtraState(snap);
    expect(view(m, "switches")).toMatchObject({ value: 3 });
  });
});
