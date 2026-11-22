import { arch6502, bare64kMachineProfile } from "@webemu/arch-6502";
import { x86Arch } from "@webemu/arch-x86";
import { registerArch, registerMachine } from "@webemu/emu-core";
import { toy8Arch, toy8MachineProfile } from "@webemu/emu-core/testing";
import { pcDosMachineProfile } from "@webemu/machine-pc";

/**
 * Registers every arch/machine/dialect the workers know about. Idempotent
 * (registry writes are keyed by id). Add further architectures here with one line each.
 */
export function registerBuiltins(): void {
  registerArch(toy8Arch);
  registerMachine(toy8MachineProfile);
  registerArch(x86Arch);
  registerMachine(pcDosMachineProfile);
  registerArch(arch6502);
  registerMachine(bare64kMachineProfile);
}
