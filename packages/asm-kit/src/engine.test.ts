import { describe, expect, it } from "vitest";
import { runPasses } from "./engine";

/** A tiny layout "language": ["label:", "jmp X" (2 bytes short / 3 near), "pad N"]. */
function layout(prog: string[]) {
  return runPasses({
    caseSensitive: false,
    runPass(p) {
      let loc = 0x100;
      prog.forEach((line, i) => {
        p.out.beginLine("t", i + 1, line);
        const [op, arg] = line.split(" ") as [string, string];
        if (op.endsWith(":")) {
          p.symbols.set({
            name: op.slice(0, -1),
            kind: "label",
            value: BigInt(loc),
            addr: loc,
            elemBytes: 1,
            count: 1,
            file: "t",
            line: i + 1,
            col: 0,
          });
        } else if (op === "jmp") {
          const t = p.lookup(arg);
          const target = t ? Number(t.value) : loc;
          const near = !(target - (loc + 2) >= -128 && target - (loc + 2) <= 127);
          const size = p.size(`j${i}`, near ? 3 : 2);
          p.out.emit(loc, new Array(size).fill(size), {
            file: "t",
            line: i + 1,
            colFrom: 0,
            colTo: line.length,
          });
          loc += size;
        } else if (op === "pad") {
          const n = Number(arg);
          p.out.emit(loc, new Array(n).fill(0), { file: "t", line: i + 1, colFrom: 0, colTo: 1 });
          loc += n;
        }
        p.out.endLine();
      });
    },
  });
}

describe("runPasses", () => {
  it("finishes in one pass without forward references", () => {
    const r = layout(["a:", "pad 3", "jmp a"]);
    expect(r.passes).toBe(1);
    expect(r.converged).toBe(true);
  });

  it("converges on forward references", () => {
    const r = layout(["jmp end", "pad 10", "end:"]);
    expect(r.converged).toBe(true);
    expect(r.passes).toBe(2);
    expect(r.pass.out.chunkList[0]?.bytes.length).toBe(12);
  });

  it("never shrinks a size decision made in an earlier pass", () => {
    const seen: number[] = [];
    runPasses({
      caseSensitive: false,
      runPass(p) {
        p.lookup("never-defined"); // keep forwardUsed so a second pass runs
        seen.push(p.size("site", p.number === 1 ? 3 : 2));
        p.symbols.set({
          name: "x",
          kind: "const",
          value: 1n,
          elemBytes: 1,
          count: 1,
          file: "t",
          line: 1,
          col: 0,
        });
      },
    });
    expect(seen).toEqual([3, 3]);
  });

  it("gives up after maxPasses with converged=false", () => {
    const r = runPasses({
      caseSensitive: false,
      maxPasses: 4,
      runPass(p) {
        // value flips every pass -> never stable
        p.lookup("x");
        p.symbols.set({
          name: "x",
          kind: "const",
          value: BigInt(p.number),
          elemBytes: 1,
          count: 1,
          file: "t",
          line: 1,
          col: 0,
        });
      },
    });
    expect(r.converged).toBe(false);
    expect(r.passes).toBe(4);
  });

  it("merges contiguous bytes into chunks and keeps a gap as a new chunk", () => {
    const r = layout(["pad 2", "pad 3"]);
    expect(r.pass.out.chunkList).toEqual([{ loadAddr: 0x100, bytes: new Uint8Array(5) }]);
    expect(r.pass.out.sourceMap.map((e) => [e.addr, e.len, e.line])).toEqual([
      [0x100, 2, 1],
      [0x102, 3, 2],
    ]);
    expect(r.pass.out.listing.map((l) => l.bytes.length)).toEqual([2, 3]);
  });
});
