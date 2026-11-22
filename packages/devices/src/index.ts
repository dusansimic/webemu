import { LedBar } from "./ledBar";
import type { PortDevice } from "./plugin";
import { SevenSeg } from "./sevenSeg";
import { Switches } from "./switches";

export const devicesPackage = "@webemu/devices";

export * from "./ledBar";
export * from "./plugin";
export * from "./sevenSeg";
export * from "./switches";

/** The virtual devices every PC machine starts with. */
export function createDefaultDevices(): PortDevice[] {
  return [new LedBar(), new SevenSeg(), new Switches()];
}
