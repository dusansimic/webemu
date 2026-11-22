import { describe, expect, it } from "vitest";
import { assemble, errorsOf, newMachine, reg, run, screenText } from "./test-helpers";

function exec(body: string, data = "", keys = "") {
  const src = `#MAKE_COM#\nORG 100h\nINCLUDE 'stdio.inc'\nstart:\n${body}\n    EXIT 0\n${data}\n`;
  const p = assemble(src);
  expect(errorsOf(p)).toEqual([]);
  const m = newMachine();
  m.load(p);
  const r = run(m, keys);
  expect(r.last.kind).toBe("halt");
  return Object.assign(m, { prog: p });
}

describe("stdio.inc", () => {
  it("is available without being part of the project", () => {
    const p = assemble("INCLUDE 'stdio.inc'\nPRINT 'x'\n");
    expect(errorsOf(p)).toEqual([]);
  });

  it("a project file named stdio.inc overrides the built-in one", () => {
    const p = assembleWith({
      "stdio.inc": "mine EQU 7\n",
      "main.asm": "INCLUDE 'stdio.inc'\nmov al, mine\n",
    });
    expect(errorsOf(p)).toEqual([]);
    expect([...(p.chunks[0]?.bytes ?? [])]).toEqual([0xb0, 7]);
  });

  it("PRINT / PRINTLN / NEWLINE / PUTC", () => {
    const m = exec(
      `PRINT 'Cost: $5, ok'\nNEWLINE\nPRINTLN 'line two'\nPUTC 'A'\nPUTC 66\nMOV DL, 'C'\nPUTC DL`,
    );
    expect(screenText(m)).toBe("Cost: $5, ok\nline two\nABC");
  });

  it("PRINT_NUM prints signed decimals", () => {
    const m = exec(
      `MOV AX, 0\nPRINT_NUM AX\nPUTC ' '\nMOV BX, -123\nPRINT_NUM BX\nPUTC ' '\nPRINT_NUM 32767\nPUTC ' '\nPRINT_NUM 8000h\nPUTC ' '\nPRINT_NUM val`,
      "val DW 4321",
    );
    expect(screenText(m)).toBe("0 -123 32767 -32768 4321");
  });

  it("PRINT_UNUM and PRINT_HEX", () => {
    const m = exec(
      `MOV CX, -1\nPRINT_UNUM CX\nPUTC ' '\nPRINT_HEX 0BEEFh\nPUTC ' '\nMOV SI, 2Ah\nPRINT_HEX SI`,
    );
    expect(screenText(m)).toBe("65535 BEEF 002A");
  });

  it("preserves registers and flags", () => {
    const m = exec(
      `MOV AX, 1111h\nMOV BX, 2222h\nMOV CX, 3333h\nMOV DX, 4444h\nMOV SI, 5555h\nMOV DI, 6666h\nSTC\nPRINT 'a'\nPRINTLN 'b'\nPRINT_NUM AX\nPRINT_UNUM BX\nPRINT_HEX CX\nPUTC 'z'\nNEWLINE\nMOV [axsave], AX\nMOV BP, 0\nJC carry\nMOV BP, 1\ncarry:`,
      "axsave DW 0",
    );
    expect(["BX", "CX", "DX", "SI", "DI"].map((r) => reg(m, r))).toEqual([
      0x2222, 0x3333, 0x4444, 0x5555, 0x6666,
    ]);
    expect(reg(m, "BP")).toBe(0); // carry flag survived
    const ax = m.prog.symbols.find((x) => x.name === "axsave")?.addr ?? 0;
    expect(m.memory.read8(ax) | (m.memory.read8(ax + 1) << 8)).toBe(0x1111);
    expect(reg(m, "SP")).toBe(0xfffe);
  });

  it("GET_CHAR returns the key in AL and keeps AH", () => {
    const m = exec(`MOV AH, 77h\nGET_CHAR\nMOV BL, AL\nMOV BH, AH`, "", "Q");
    expect(reg(m, "BX")).toBe(0x7751);
    expect(screenText(m)).toBe("Q");
  });

  it("GET_LINE reads a zero-terminated line", () => {
    const m = exec(
      `GET_LINE buf\nPRINT 'got: '\nMOV SI, OFFSET buf + 2\nMOV CL, [buf+1]\nXOR CH, CH\nPRINT_UNUM CX\nPUTC ' '\nPRINT_HEX word ptr [buf+2]`,
      "LINE_BUFFER buf, 20",
      "hello\r",
    );
    expect(screenText(m)).toBe("hello\ngot: 5 6568");
  });

  it("two uses of the same macro do not clash (LOCAL labels)", () => {
    const m = exec(`PRINT 'a'\nPRINT 'b'\nPRINT_NUM 12\nPRINT_NUM 34`);
    expect(screenText(m)).toBe("ab1234");
  });

  it("EXIT sets the exit code", () => {
    const p = assemble(`INCLUDE 'stdio.inc'\nEXIT 7\n`);
    const m = newMachine();
    m.load(p);
    run(m);
    expect(m.getViews().console.lines.join("\n")).toContain("exit code 7");
  });
});

function assembleWith(files: Record<string, string>) {
  return x86.assemble({ files, entry: "main.asm" });
}

import { x86Arch } from "@webemu/arch-x86";

const x86 = x86Arch.dialects[0] as NonNullable<(typeof x86Arch.dialects)[0]>;
