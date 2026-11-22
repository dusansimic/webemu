import type { ArchPlugin, MachineProfile } from "./types";

const archs = new Map<string, ArchPlugin>();
const machines = new Map<string, MachineProfile>();

export function registerArch(plugin: ArchPlugin): void {
  archs.set(plugin.id, plugin);
}

export function getArch(id: string): ArchPlugin | undefined {
  return archs.get(id);
}

export function listArchs(): ArchPlugin[] {
  return [...archs.values()];
}

export function registerMachine(profile: MachineProfile): void {
  machines.set(profile.id, profile);
}

export function getMachine(id: string): MachineProfile | undefined {
  return machines.get(id);
}

export function listMachinesForArch(archId: string): MachineProfile[] {
  return [...machines.values()].filter((m) => m.archIds.includes(archId));
}

/** Test helper: forget everything registered. */
export function clearRegistry(): void {
  archs.clear();
  machines.clear();
}
