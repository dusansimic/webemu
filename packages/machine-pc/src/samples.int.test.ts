import { x86Samples } from "@webemu/arch-x86";
import { describe, expect, it } from "vitest";
import type { PcDosViews } from "./machine";
import { assemble, errorsOf, newMachine, run, screenRows, screenText } from "./test-helpers";

/** Keys typed (in order) when the sample waits for input, and the text expected on screen. */
const SCENARIOS: Record<string, { keys?: string; expect: string[] }> = {
  hello: { expect: ["Hello, World!"] },
  video: { expect: ["Direct video memory", "0123456789ABCDEF"] },
  loops: { expect: ["Sum of 5 numbers = 150", "5! = 120"] },
  procs: { expect: ["add3(1, 2, 3) = 6", "ABCDE reversed: EDCBA"] },
  arrays: {
    expect: ["Text:  hello, world 123", "Upper: HELLO, WORLD 123", "Squares: 0 1 4 9 16"],
  },
  strings: {
    expect: ["Copied:   HELLO", "Buffers are equal", "W found at index 6"],
  },
  keyecho: { keys: "hi\rok\x1b", expect: ["Type something (ESC quits):", "hi", "ok", "Bye!"] },
  lineinput: { keys: "Hello\r", expect: ["Enter text: Hello", "Reversed:   olleH"] },
  "led-chaser": { expect: [] },
  "seven-seg-counter": { expect: [] },
  "stdio-demo": {
    keys: "Ana\r",
    expect: [
      "What is your name? Ana",
      "Hello, Ana!",
      "n   n squared   hex",
      "1   1        0001",
      "7   49        0031",
      "8   64        0040",
      "-42",
    ],
  },
  flags: {
    expect: [
      "255 + 1   : CF=1  ZF=1  SF=0  OF=0",
      "127 + 1   : CF=0  ZF=0  SF=1  OF=1",
      "5 - 5     : CF=0  ZF=1  SF=0  OF=0",
      "cmp 3, 5  : CF=1  ZF=0  SF=1  OF=0",
      "cmp 10, 3 : CF=0  ZF=0  SF=0  OF=0",
      "-128 - 1  : CF=0  ZF=0  SF=0  OF=1",
    ],
  },
};

describe("sample programs", () => {
  it("has the full set with unique ids", () => {
    const ids = x86Samples.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.sort()).toEqual(Object.keys(SCENARIOS).sort());
  });

  for (const sample of x86Samples) {
    it(`${sample.id}: assembles cleanly and runs to completion`, () => {
      const prog = assemble(sample.source);
      expect(errorsOf(prog)).toEqual([]);
      expect(prog.format).toBe(sample.format);
      const m = newMachine();
      m.load(prog);
      const sc = SCENARIOS[sample.id];
      const r = run(m, sc?.keys ?? "");
      expect(r.last.kind).toBe("halt");
      const text = screenText(m);
      for (const line of sc?.expect ?? []) expect(text).toContain(line);
      const views = m.getViews() as PcDosViews;
      expect(views.console.lines.some((l) => l.includes("Program terminated"))).toBe(true);
      expect(views.console.lines.filter((l) => l.startsWith("warning"))).toEqual([]);
    });
  }

  it("led-chaser drives the LED bar through every single-LED pattern and ends all on", () => {
    const m = newMachine();
    m.load(assemble(x86Samples.find((s) => s.id === "led-chaser")?.source ?? ""));
    const seen = new Set<number>();
    for (let i = 0; i < 2_000_000; i++) {
      const r = m.step();
      const led = (m.getViews() as PcDosViews).devices.find((d) => d.id === "led-bar")?.view;
      if (i % 50 === 0 || r.kind !== "ok") seen.add((led as unknown as { value: number }).value);
      if (r.kind !== "ok") break;
    }
    const view = (m.getViews() as PcDosViews).devices.find((d) => d.id === "led-bar")?.view;
    expect(view).toMatchObject({ kind: "led-bar", leds: 16, value: 0xffff });
    for (let bit = 0; bit < 16; bit++) expect(seen.has(1 << bit)).toBe(true);
  });

  it("seven-seg-counter ends showing Cn99", () => {
    const m = newMachine();
    m.load(assemble(x86Samples.find((s) => s.id === "seven-seg-counter")?.source ?? ""));
    run(m);
    const view = (m.getViews() as PcDosViews).devices.find((d) => d.id === "seven-seg")?.view;
    expect(view).toMatchObject({ kind: "seven-seg", digits: [0x39, 0x54 + 0x80, 0x6f, 0x6f] });
  });

  it("video sample paints attributes into text memory", () => {
    const m = newMachine();
    m.load(assemble(x86Samples.find((s) => s.id === "video")?.source ?? ""));
    run(m);
    const cells = (m.getViews() as PcDosViews).screen.cells;
    const attr = (row: number, col: number) => cells[(row * 80 + col) * 2 + 1];
    expect(attr(1, 2)).toBe(0x1f);
    expect(attr(3, 2 + 1)).toBe(0x1f); // colour 1 background, white text
    expect(attr(3, 2 + 15)).toBe(0xff);
    expect(attr(5, 2 + 4)).toBe(4);
    expect(screenRows(m)[5]?.length).toBeGreaterThan(0);
  });
});
