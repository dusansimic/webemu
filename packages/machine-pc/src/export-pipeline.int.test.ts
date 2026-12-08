import { parseMz, relocateMz, x86EmuDialect, x86Samples } from "@webemu/arch-x86";
import type { AssembledProgram } from "@webemu/emu-core";
import { describe, expect, it } from "vitest";
import { assemble, errorsOf, newMachine, run, screenText } from "./test-helpers";

/**
 * Pipeline: assemble -> export a downloadable image -> load ONLY the exported bytes into a fresh
 * machine at a segment of our choosing (like DOS would) -> run -> check the screen.
 * This proves that the export output itself is runnable, not only the assembler's in-memory output.
 */

const SEG = 0x1000; // differs from the assembler's default load segment on purpose

function image(arch: AssembledProgram, format: "com" | "exe", p: Partial<AssembledProgram>) {
  return {
    arch: arch.arch,
    dialect: arch.dialect,
    format,
    chunks: [],
    entry: { pc: 0 },
    sourceMap: [],
    symbols: [],
    listing: [],
    diagnostics: [],
    ...p,
  } satisfies AssembledProgram;
}

function exportAs(prog: AssembledProgram, ext: string): Uint8Array {
  const art = x86EmuDialect.exportBinary?.(prog)?.find((a) => a.ext === ext);
  if (!art) throw new Error(`no .${ext} artifact for ${prog.format}`);
  return art.bytes;
}

/** Like DOS: PSP at SEG:0000, COM code at SEG:0100. */
function loadCom(bytes: Uint8Array) {
  const m = newMachine();
  m.load(
    image({ arch: "x86-8086", dialect: "x86-emu" } as AssembledProgram, "com", {
      chunks: [{ loadAddr: SEG * 16 + 0x100, bytes }],
      entry: {
        pc: SEG * 16 + 0x100,
        regs: {
          CS: BigInt(SEG),
          IP: 0x100n,
          DS: BigInt(SEG),
          ES: BigInt(SEG),
          SS: BigInt(SEG),
          SP: 0xfffen,
        },
      },
    }),
  );
  return m;
}

/** Like DOS: PSP at SEG:0000, MZ image relocated to SEG+10h. */
function loadExe(file: Uint8Array) {
  const mz = parseMz(file);
  if (!mz) throw new Error("not an MZ file");
  const start = SEG + 0x10;
  const m = newMachine();
  m.load(
    image({ arch: "x86-8086", dialect: "x86-emu" } as AssembledProgram, "exe", {
      chunks: [{ loadAddr: start * 16, bytes: relocateMz(mz, start) }],
      entry: {
        pc: ((mz.cs + start) << 4) + mz.ip,
        regs: {
          CS: BigInt(mz.cs + start),
          IP: BigInt(mz.ip),
          DS: BigInt(SEG),
          ES: BigInt(SEG),
          SS: BigInt(mz.ss + start),
          SP: BigInt(mz.sp),
        },
      },
    }),
  );
  return m;
}

const COM_SCENARIOS: Record<string, { keys?: string; expect: string[] }> = {
  hello: { expect: ["Hello, World!"] },
  loops: { expect: ["Sum of 5 numbers = 150", "5! = 120"] },
  procs: { expect: ["add3(1, 2, 3) = 6", "ABCDE reversed: EDCBA"] },
  lineinput: { keys: "Hello\r", expect: ["Enter text: Hello", "Reversed:   olleH"] },
};

describe("x86: exported .com runs from its own bytes", () => {
  for (const [id, sc] of Object.entries(COM_SCENARIOS)) {
    it(`${id}`, () => {
      const sample = x86Samples.find((s) => s.id === id);
      expect(sample?.format).toBe("com");
      const prog = assemble(sample?.source ?? "");
      expect(errorsOf(prog)).toEqual([]);
      const com = exportAs(prog, "com");
      expect(com.length).toBeGreaterThan(0);
      const m = loadCom(com);
      expect(run(m, sc.keys ?? "").last.kind).toBe("halt");
      const text = screenText(m);
      for (const line of sc.expect) expect(text).toContain(line);
    });
  }
});

const EXE_SRC = `#MAKE_EXE#
data SEGMENT
    msg db 'Hello from EXE$'
data ENDS
stack SEGMENT STACK
    dw 64 dup (?)
stack ENDS
code SEGMENT
    ASSUME cs:code, ds:data, ss:stack
start:
    mov  ax, data
    mov  ds, ax
    mov  dx, offset msg
    mov  ah, 9
    int  21h
    mov  ax, 4C00h
    int  21h
code ENDS
END start
`;

describe("x86: exported .exe runs from its own bytes", () => {
  it("relocates segment words and prints through DOS", () => {
    const prog = assemble(EXE_SRC);
    expect(errorsOf(prog)).toEqual([]);
    expect(prog.format).toBe("exe");
    const file = exportAs(prog, "exe");
    expect(String.fromCharCode(file[0] as number, file[1] as number)).toBe("MZ");
    expect(parseMz(file)?.relocationCount).toBeGreaterThan(0);
    const m = loadExe(file);
    expect(run(m).last.kind).toBe("halt");
    expect(screenText(m)).toBe("Hello from EXE");
  });

  it("is not runnable without relocation (guards the test itself)", () => {
    const file = exportAs(assemble(EXE_SRC), "exe");
    const mz = parseMz(file);
    expect(mz).toBeDefined();
    // File segment words are image relative, so the raw image differs from the relocated one.
    if (mz) expect(relocateMz(mz, SEG + 0x10)).not.toEqual(mz.image);
  });
});
