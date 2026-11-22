/**
 * Debugger.runSlice throughput on toy8 and x86 in plain Node (journaling on).
 * Run: node --experimental-transform-types --no-warnings --import ./tools/bench/register.mjs tools/bench/debugger.bench.ts
 * Pin yourself to leave two cores free, e.g. `taskset -c 0-$(( $(nproc) - 3 ))`.
 */

import { X86Cpu } from "../../packages/arch-x86/src/cpu/cpu.ts";
import { BasicBus, Debugger, FlatMemory, type Machine } from "../../packages/emu-core/src/index.ts";
import { assembleToy8, createToy8Machine } from "../../packages/emu-core/src/testing/index.ts";

const N = Number(process.env.BENCH_INSTR ?? 20_000_000);
const now = () => performance.now();

function run(name: string, m: Machine, setup: () => void) {
  const dbg = new Debugger(m, { journalCapacity: 100_000 });
  setup();
  dbg.stepInto(); // leaves status paused; runSlice flips to running
  const t0 = now();
  let done = 0;
  while (done < N) {
    dbg.runSlice({ maxInstr: 100_000, deadlineMs: 1e9, now });
    done += 100_000;
  }
  const dt = (now() - t0) / 1000;
  console.log(`${name}: ${(done / dt / 1e6).toFixed(2)} MIPS (${done} instr, ${dt.toFixed(2)}s)`);
  return dbg;
}

if (!process.env.ONLY || process.env.ONLY === "toy8") {
  // toy8: counter loop with ALU + memory write + conditional branch (JZ never taken until wrap).
  {
    const m = createToy8Machine();
    const prog = assembleToy8({
      entry: "p.t8",
      files: {
        "p.t8": "start:\n  lda 1\nloop:\n  add 1\n  sta 0x2000\n  add 0\n  jz loop\n  jmp loop\n",
      },
    });
    run("toy8", m, () => {
      m.load(prog);
    });
  }
}

if (!process.env.ONLY || process.env.ONLY === "x86") {
  // x86: ADD AX,BX ; MOV [SI],AX ; INC SI ; AND SI,00FFh ; XOR DX,AX ; DEC CX ; JNZ L
  {
    const mem = new FlatMemory(1 << 20);
    const bus = new BasicBus(mem, { endianness: "little", addressBits: 20 });
    const cpu = new X86Cpu(bus);
    const arch = {
      stack: { sp: "SP", slotBytes: 2, growsDown: true },
      registers: [],
      disassembler: { decode: () => ({ flow: "next", len: 1, addr: 0 }) },
    };
    const m = {
      arch,
      bus,
      cpu,
      memory: mem,
      devices: [],
      load() {},
      reset() {},
      step: () => cpu.step(),
      input() {},
      getViews: () => ({}),
    } as unknown as Machine;
    run("x86", m, () => {
      mem.writeRange(
        0x10100,
        Uint8Array.of(
          0x01,
          0xd8,
          0x89,
          0x04,
          0x46,
          0x81,
          0xe6,
          0xff,
          0x00,
          0x31,
          0xc2,
          0x49,
          0x75,
          0xf4,
        ),
      );
      cpu.setReg16("CS", 0x1000);
      cpu.ip = 0x100;
      cpu.setReg16("SS", 0x2000);
      cpu.setReg16("SP", 0x1000);
      cpu.setReg16("DS", 0x3000);
      cpu.setReg16("BX", 3);
      cpu.setReg16("CX", 0);
    });
  }
}
