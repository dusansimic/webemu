/// <reference types="node" />
import { describe, expect, it } from "vitest";
import { makeRig } from "./test-util";

/**
 * Tight-loop throughput benchmark; skipped unless `X86_BENCH=1`.
 * Run: `X86_BENCH=1 mise exec -- vitest run packages/arch-x86/src/cpu/cpu.bench.test.ts`
 */
describe.skipIf(!process.env.X86_BENCH)("X86Cpu benchmark", () => {
  it("runs a tight loop", () => {
    const rig = makeRig();
    // L: ADD AX,BX ; MOV [SI],AX ; INC SI ; AND SI,00FFh ; XOR DX,AX ; DEC CX ; JNZ L
    rig.load([0x01, 0xd8, 0x89, 0x04, 0x46, 0x81, 0xe6, 0xff, 0x00, 0x31, 0xc2, 0x49, 0x75, 0xf4]);
    const perIter = 7;
    const iters = 2_000_000;
    rig.cpu.setReg16("BX", 3);
    rig.cpu.setReg16("CX", 0);
    let total = 0;
    const t0 = performance.now();
    for (let i = 0; i < iters * perIter; i++) {
      rig.cpu.step();
      total++;
    }
    const dt = (performance.now() - t0) / 1000;
    console.log(
      `x86 core: ${(total / dt / 1e6).toFixed(1)} M instructions/s (${total} in ${dt.toFixed(2)}s)`,
    );
    expect(total).toBeGreaterThan(0);
  });
});
