import { type ArchPlugin, type Bus, type CpuCore, flatAddressModel } from "@webemu/emu-core";
import { ca65LiteDialect } from "./asm/dialect";
import { Cpu6502 } from "./cpu";
import { disassembler6502 } from "./disasm";
import { ARCH_6502_ID, MACHINE_6502_ID } from "./ids";
import { flags6502, registerLayout6502, regs6502 } from "./regs";

/** MOS 6502 (NMOS) architecture plugin. */
export const arch6502: ArchPlugin = {
  id: ARCH_6502_ID,
  name: "MOS 6502",
  wordBits: 8,
  addressBits: 16,
  endianness: "little",
  registers: regs6502,
  flags: flags6502,
  registerLayout: registerLayout6502,
  addressing: flatAddressModel(16),
  // The stack lives at $0100 + SP; SP addresses the next free slot; JSR pushes PC+2 (= return - 1).
  stack: {
    sp: "SP",
    slotBytes: 1,
    growsDown: true,
    base: 0x0100,
    returnAddress: { bytes: 2, bias: 1 },
    pointsToFree: true,
  },
  pcRegister: "PC",
  dialects: [ca65LiteDialect],
  disassembler: disassembler6502,
  createCpu: (bus: Bus): CpuCore => new Cpu6502(bus),
  machines: [MACHINE_6502_ID],
};
