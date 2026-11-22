import { describe, expect, it } from "vitest";
import { forEachWriteReverse, Journal, type JournalEntry } from "./journal";

const regs = (n: number) => Uint8Array.of(n);

describe("Journal", () => {
  it("records and undoes newest first", () => {
    const j = new Journal(10);
    expect(j.canUndo).toBe(false);
    for (let i = 1; i <= 3; i++) {
      j.begin(regs(i));
      j.recordWrite(i, i * 10);
      j.commit();
    }
    expect(j.size).toBe(3);
    const seen: number[] = [];
    while (j.undo((e) => seen.push(e.regs[0] ?? -1))) {}
    expect(seen).toEqual([3, 2, 1]);
    expect(j.canUndo).toBe(false);
    expect(j.undo(() => {})).toBe(false);
  });
  it("undo order restores overlapping writes correctly", () => {
    const mem = [0, 0];
    const j = new Journal();
    j.begin(regs(0));
    // two writes to the same byte in one step: 0 -> 5 -> 7
    j.recordWrite(0, mem[0] ?? 0);
    mem[0] = 5;
    j.recordWrite(0, mem[0]);
    mem[0] = 7;
    j.commit();
    j.undo((e) =>
      forEachWriteReverse(e, (a, old) => {
        mem[a] = old;
      }),
    );
    expect(mem[0]).toBe(0);
  });
  it("forEachWriteReverse visits newest first", () => {
    const e: JournalEntry = { regs: regs(0), writes: [1, 10, 2, 20, 3, 30] };
    const out: number[][] = [];
    forEachWriteReverse(e, (a, o) => out.push([a, o]));
    expect(out).toEqual([
      [3, 30],
      [2, 20],
      [1, 10],
    ]);
  });
  it("ring overflow drops oldest", () => {
    const j = new Journal(3);
    for (let i = 1; i <= 5; i++) {
      j.begin(regs(i));
      j.commit();
    }
    expect(j.size).toBe(3);
    expect(j.dropped).toBe(2);
    const seen: number[] = [];
    while (j.undo((e) => seen.push(e.regs[0] ?? -1))) {}
    expect(seen).toEqual([5, 4, 3]);
  });
  it("keeps working after wrap-around and partial undo", () => {
    const j = new Journal(3);
    for (let i = 1; i <= 4; i++) {
      j.begin(regs(i));
      j.commit();
    }
    j.undo(() => {});
    j.begin(regs(9));
    j.commit();
    const seen: number[] = [];
    while (j.undo((e) => seen.push(e.regs[0] ?? -1))) {}
    expect(seen).toEqual([9, 3, 2]);
  });
  it("cancel discards the open entry; writes outside an entry are ignored", () => {
    const j = new Journal(3);
    j.recordWrite(1, 1);
    j.begin(regs(1));
    j.recordWrite(1, 1);
    expect(j.isOpen).toBe(true);
    j.cancel();
    j.commit();
    expect(j.size).toBe(0);
    expect(j.isOpen).toBe(false);
  });
  it("stores extra and clear resets", () => {
    const j = new Journal(2);
    j.begin(regs(1), { k: 1 });
    j.commit();
    let extra: unknown;
    j.undo((e) => {
      extra = e.extra;
    });
    expect(extra).toEqual({ k: 1 });
    j.begin(regs(1));
    j.commit();
    j.clear();
    expect(j.size).toBe(0);
    expect(j.dropped).toBe(0);
  });
  it("rejects bad capacity", () => {
    expect(() => new Journal(0)).toThrow();
  });
  it("handles large capacity churn", () => {
    const j = new Journal(1000);
    for (let i = 0; i < 5000; i++) {
      j.begin(regs(i & 255));
      j.recordWrite(i, i);
      j.commit();
    }
    expect(j.size).toBe(1000);
    let last = -1;
    j.undo((e) => {
      last = e.writes[0] ?? -1;
    });
    expect(last).toBe(4999);
  });
  it("keeps the oldest entry when an open entry is cancelled on a full ring", () => {
    const j = new Journal(2);
    for (let i = 1; i <= 2; i++) {
      j.begin(regs(i));
      j.recordWrite(i, i);
      j.commit();
    }
    j.begin(regs(9));
    j.recordWrite(9, 9);
    j.cancel();
    expect(j.size).toBe(2);
    expect(j.dropped).toBe(0);
    const seen: number[] = [];
    while (j.undo((e) => seen.push(e.regs[0] ?? -1, ...e.writes))) {}
    expect(seen).toEqual([2, 2, 2, 1, 1, 1]);
  });
  it("open() hands out a slot to fill in place", () => {
    const j = new Journal(4);
    const off = j.open(3);
    j.regsBuffer.set([7, 8, 9], off);
    j.setExtra("x");
    j.commit();
    let got: number[] = [];
    let extra: unknown;
    j.undo((e) => {
      got = [...e.regs];
      extra = e.extra;
    });
    expect(got).toEqual([7, 8, 9]);
    expect(extra).toBe("x");
  });
  it("many writes per step survive log growth and ring drops", () => {
    const j = new Journal(8);
    const perStep = 700; // forces the write log to grow past its initial size
    for (let i = 0; i < 30; i++) {
      j.begin(regs(i));
      for (let k = 0; k < perStep; k++) j.recordWrite(k * 3 + i, (k + i) & 255);
      j.commit();
    }
    expect(j.size).toBe(8);
    expect(j.dropped).toBe(22);
    for (let i = 29; i >= 22; i--) {
      let ok = false;
      j.undo((e) => {
        expect(e.regs[0]).toBe(i);
        expect(e.writes.length).toBe(perStep * 2);
        ok = e.writes.every((v, n) =>
          n % 2 === 0 ? v === (n / 2) * 3 + i : v === (((n - 1) / 2 + i) & 255),
        );
      });
      expect(ok).toBe(true);
    }
    expect(j.canUndo).toBe(false);
  });
  it("openWrites and openRegsEqual describe the open entry", () => {
    const j = new Journal(2);
    expect(j.openWrites).toBe(0);
    j.begin(regs(5));
    expect(j.openRegsEqual(regs(5))).toBe(true);
    expect(j.openRegsEqual(regs(6))).toBe(false);
    j.recordWrite(1, 1);
    expect(j.openWrites).toBe(1);
    expect(j.peek()?.writes).toEqual([1, 1]);
  });
});
