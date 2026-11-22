/// <reference types="node" />
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { BasicBus, FlatMemory } from "@webemu/emu-core";
import { afterAll, describe, expect, it } from "vitest";
import { Cpu6502 } from "./cpu";
import { OP_MNEMONIC } from "./opcodes";

/**
 * SingleStepTests 65x02 (NMOS 6502). Data: `pnpm fetch-tests:6502` -> `.cache/singlestep/6502/`.
 * First 500 tests per opcode by default; `SST_ALL=1` runs every test present in the cache,
 * `SST_LIMIT=n` overrides the count.
 */
const CACHE = join(import.meta.dirname, "..", "..", "..", ".cache", "singlestep", "6502");
const LIMIT = process.env.SST_ALL ? Number.POSITIVE_INFINITY : Number(process.env.SST_LIMIT ?? 500);

interface State {
  pc: number;
  s: number;
  a: number;
  x: number;
  y: number;
  p: number;
  ram: [number, number][];
}
interface Test {
  name: string;
  initial: State;
  final: State;
  cycles: unknown[];
}

const hex2 = (n: number) => n.toString(16).padStart(2, "0");
const opcodes: number[] = [];
for (let op = 0; op < 256; op++) if ((OP_MNEMONIC[op] as number) >= 0) opcodes.push(op);
const available = existsSync(join(CACHE, "a9.json"));

if (!available) {
  describe("SingleStepTests 6502", () => {
    it.skip("cache missing: run `pnpm fetch-tests:6502` to download the suite", () => {});
  });
} else {
  describe(`SingleStepTests 6502 (${LIMIT === Number.POSITIVE_INFINITY ? "all" : LIMIT} per opcode)`, () => {
    const mem = new FlatMemory(0x10000);
    const bus = new BasicBus(mem, { endianness: "little", addressBits: 16 });
    const cpu = new Cpu6502(bus);
    let total = 0;
    let failed = 0;
    afterAll(() => {
      const pct = total === 0 ? 100 : (100 * (total - failed)) / total;
      console.log(
        `SingleStepTests 6502: ${total - failed}/${total} passed (${pct.toFixed(3)}%) over ${opcodes.length} documented opcodes`,
      );
    });
    for (const op of opcodes) {
      it(`opcode ${hex2(op)}`, () => {
        const file = join(CACHE, `${hex2(op)}.json`);
        if (!existsSync(file)) return;
        const tests = JSON.parse(readFileSync(file, "utf8")) as Test[];
        const n = Math.min(tests.length, LIMIT);
        let bad = 0;
        const samples: string[] = [];
        for (let i = 0; i < n; i++) {
          const t = tests[i] as Test;
          mem.data.fill(0);
          const s = t.initial;
          for (const [addr, v] of s.ram) mem.data[addr] = v;
          cpu.reset();
          cpu.a = s.a;
          cpu.x = s.x;
          cpu.y = s.y;
          cpu.sp = s.s;
          cpu.setReg("P", BigInt(s.p));
          cpu.pcv = s.pc;
          cpu.cycles = 0;
          const r = cpu.step();
          const f = t.final;
          let ok =
            r.kind === "ok" &&
            cpu.pcv === f.pc &&
            cpu.sp === f.s &&
            cpu.a === f.a &&
            cpu.x === f.x &&
            cpu.y === f.y &&
            cpu.p === f.p &&
            cpu.cycles === t.cycles.length;
          if (ok) for (const [addr, v] of f.ram) if (mem.data[addr] !== v) ok = false;
          if (!ok) {
            bad++;
            if (samples.length < 3)
              samples.push(
                `${t.name}: got pc=${cpu.pcv.toString(16)} s=${cpu.sp} a=${cpu.a} x=${cpu.x} y=${cpu.y} p=${cpu.p.toString(2)} cyc=${cpu.cycles}, want pc=${f.pc.toString(16)} s=${f.s} a=${f.a} x=${f.x} y=${f.y} p=${f.p.toString(2)} cyc=${t.cycles.length}`,
              );
          }
        }
        total += n;
        failed += bad;
        if (bad > 0) console.log(`FAIL ${hex2(op)}: ${bad}/${n}\n  ${samples.join("\n  ")}`);
        expect(bad).toBe(0);
      });
    }
  });
}
