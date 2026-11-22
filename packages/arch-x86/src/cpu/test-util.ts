import { BasicBus, FlatMemory } from "@webemu/emu-core";
import { X86Cpu } from "./cpu";

/** 1 MiB little-endian PC-style bus + CPU for tests. */
export function makeRig() {
  const mem = new FlatMemory(1 << 20);
  const bus = new BasicBus(mem, { endianness: "little", addressBits: 20 });
  const cpu = new X86Cpu(bus);
  return {
    mem,
    bus,
    cpu,
    /** Place `bytes` at cs:ip and point the CPU there (SS:SP = 0x2000:0x1000, DS=ES=0x3000). */
    load(bytes: number[], cs = 0x1000, ip = 0x0100) {
      mem.writeRange(cs * 16 + ip, Uint8Array.from(bytes));
      cpu.setReg16("CS", cs);
      cpu.ip = ip;
      cpu.setReg16("SS", 0x2000);
      cpu.setReg16("SP", 0x1000);
      cpu.setReg16("DS", 0x3000);
      cpu.setReg16("ES", 0x3000);
    },
  };
}
