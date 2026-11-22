import { afterEach, describe, expect, it } from "vitest";
import {
  clearRegistry,
  getArch,
  getMachine,
  listArchs,
  listMachinesForArch,
  registerArch,
  registerMachine,
} from "./registry";
import { toy8Arch, toy8MachineProfile } from "./testing";

afterEach(clearRegistry);

describe("registry", () => {
  it("registers and finds archs and machines", () => {
    expect(getArch("toy8")).toBeUndefined();
    registerArch(toy8Arch);
    registerMachine(toy8MachineProfile);
    expect(getArch("toy8")).toBe(toy8Arch);
    expect(listArchs()).toEqual([toy8Arch]);
    expect(getMachine("toy8-bare")).toBe(toy8MachineProfile);
    expect(listMachinesForArch("toy8")).toEqual([toy8MachineProfile]);
    expect(listMachinesForArch("other")).toEqual([]);
  });
});
