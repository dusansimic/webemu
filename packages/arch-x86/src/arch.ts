import {
  type ArchPlugin,
  type AssemblerDialect,
  type Bus,
  type CpuCore,
  segmentedAddressModel,
} from "@webemu/emu-core";
import { X86Cpu } from "./cpu/cpu";
import { x86Disassembler } from "./disasm/disasm";
import { x86Flags, x86RegisterLayout, x86Registers } from "./regs";

export const X86_ARCH_ID = "x86-8086";

/** Register description bundle (also consumed by the assembler and the UI). */
export const x86RegisterInfo = {
  registers: x86Registers,
  flags: x86Flags,
  registerLayout: x86RegisterLayout,
  pcRegister: "IP",
  stack: { sp: "SP", bp: "BP", slotBytes: 2, growsDown: true },
} as const;

/** Build the 8086 arch plugin with the given assembler dialects. */
export function createX86Arch(dialects: AssemblerDialect[]): ArchPlugin {
  return {
    id: X86_ARCH_ID,
    name: "Intel 8086",
    wordBits: 16,
    addressBits: 20,
    endianness: "little",
    registers: x86Registers,
    flags: x86Flags,
    registerLayout: x86RegisterLayout,
    addressing: segmentedAddressModel({ shift: 4, segBits: 16, offBits: 16, addressBits: 20 }),
    stack: { sp: "SP", bp: "BP", slotBytes: 2, growsDown: true },
    pcRegister: "IP",
    segmentRoles: { code: "CS", data: "DS", stack: "SS", extra: "ES" },
    dialects,
    disassembler: x86Disassembler,
    createCpu: (bus: Bus): CpuCore => new X86Cpu(bus),
    machines: ["pc-dos"],
  };
}
