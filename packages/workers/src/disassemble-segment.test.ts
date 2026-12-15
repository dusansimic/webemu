import { X86_DIALECT_ID } from "@webemu/arch-x86";
import { beforeEach, describe, expect, it } from "vitest";
import { AssemblerService } from "./assembler-service";
import { registerBuiltins } from "./builtins";
import { EmulatorService } from "./emulator-service";

beforeEach(() => registerBuiltins());

async function load(source: string) {
  const prog = await new AssemblerService().assemble("x86-8086", X86_DIALECT_ID, {
    files: { "main.asm": source },
    entry: "main.asm",
  });
  expect(prog.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const svc = new EmulatorService();
  await svc.init("x86-8086", "pc-dos");
  const snap = await svc.load(prog);
  return { svc, snap, prog };
}

const COM = "org 100h\nstart: jmp fwd\nnop\nfwd: je start\nhlt\n";
const EXE =
  "#MAKE_EXE#\nseg1 segment\nstart: jmp fwd\nnop\nfwd: je start\nhlt\nseg1 ends\nstack segment stack\n dw 16 dup (?)\nstack ends\nend start\n";

describe("disassemble with the code segment", () => {
  it("a COM program shows offsets, not linear values", async () => {
    const { svc, snap } = await load(COM);
    expect(snap.pc).toBe(0x7100);
    const d = await svc.disassemble(snap.pc, 3);
    expect(d.map((x) => x.text)).toEqual(["JMP 0103h", "NOP", "JZ 0100h"]);
    expect(d[0]?.target).toBe(0x7103);
  });

  it("an EXE program shows offsets, not linear values", async () => {
    const { svc, snap } = await load(EXE);
    expect(snap.regs.CS).not.toBe(0x700n);
    const d = await svc.disassemble(snap.pc, 3);
    expect(d.map((x) => x.text)).toEqual(["JMP 0003h", "NOP", "JZ 0000h"]);
  });

  it("uses the segment from the caller", async () => {
    const { svc, snap } = await load(COM);
    await svc.setRegister("CS", 0x900n);
    const old = await svc.disassemble(snap.pc, 1, 0x700);
    expect(old[0]?.text).toBe("JMP 0103h");
  });

  it("uses the fallback when the address is outside the segment", async () => {
    const { svc, snap } = await load(COM);
    // CS = 0700h does not contain 0x7100 + 64 KiB; neither does 0x1234 contain 0x7100
    const far = await svc.disassemble(snap.pc, 1, 0x1234);
    expect(far[0]?.text).toBe("JMP 7103h");
    // after CS changes the default segment (current CS) cannot contain the old address
    await svc.setRegister("CS", 0x900n);
    const moved = await svc.disassemble(snap.pc, 1);
    expect(moved[0]?.text).toBe("JMP 7103h");
  });
});
