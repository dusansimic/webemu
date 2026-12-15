import { x86Arch } from "@webemu/arch-x86";
import { describe, expect, it } from "vitest";
import { pcDosMachineProfile } from "./index";
import { BDA, STUB_LINEAR } from "./layout";
import type { PcDosViews } from "./machine";
import {
  assemble,
  com,
  key,
  loadSource,
  newMachine,
  reg,
  run,
  screenRows,
  screenText,
} from "./test-helpers";

/** Assemble `body` as a COM program, run it to halt (typing `keys` when asked). */
function exec(body: string, data = "", keys = "") {
  const m = loadSource(com(`${body}\n    hlt`, data));
  const r = run(m, keys);
  return { m, r };
}

describe("profile", () => {
  it("is registered for x86-8086 and creates a machine", () => {
    expect(pcDosMachineProfile.id).toBe("pc-dos");
    expect(pcDosMachineProfile.archIds).toEqual(["x86-8086"]);
    expect(x86Arch.machines).toContain("pc-dos");
    const m = pcDosMachineProfile.create(x86Arch);
    expect(m.memory.size).toBe(0x100000);
  });
});

describe("reset and load", () => {
  it("points every vector at an IRET stub in F000h", () => {
    const m = newMachine();
    for (let v = 0; v < 256; v++) {
      expect(m.bus.read16(v * 4 + 2)).toBe(0xf000);
      const off = m.bus.read16(v * 4);
      expect(0xf0000 + off).toBe(STUB_LINEAR + v);
      expect(m.bus.read8(0xf0000 + off)).toBe(0xcf);
    }
  });

  it("initialises the BIOS data area", () => {
    const m = newMachine();
    expect(m.bus.read16(0x400 + 0x10)).toBe(0x0021);
    expect(m.bus.read16(0x400 + 0x13)).toBe(640);
    expect(m.bus.read8(0x400 + 0x49)).toBe(3);
    expect(m.bus.read16(0x400 + 0x4a)).toBe(80);
    expect(m.bus.read16(0x400 + 0x1a)).toBe(0x1e);
    expect(m.bus.read16(0x400 + 0x1c)).toBe(0x1e);
    expect(m.bus.read16(0x400 + 0x80)).toBe(0x1e);
    expect(m.bus.read16(0x400 + 0x82)).toBe(0x3e);
    expect(m.bus.read8(0x400 + 0x62)).toBe(0);
  });

  it("unmapped ports read as open bus", () => {
    const m = newMachine();
    expect(m.bus.ioIn(0x1234, 8)).toBe(0xff);
    expect(m.bus.ioIn(0x1234, 16)).toBe(0xffff);
  });

  it("loads a COM program with PSP, stack word and IF set", () => {
    const m = loadSource(com("    ret"));
    expect(reg(m, "CS")).toBe(0x700);
    expect(reg(m, "IP")).toBe(0x100);
    expect(reg(m, "SP")).toBe(0xfffe);
    const psp = 0x7000;
    expect(m.bus.read8(psp)).toBe(0xcd);
    expect(m.bus.read8(psp + 1)).toBe(0x20);
    expect(m.bus.read16(psp + 2)).toBe(0xa000);
    expect(m.bus.read8(psp + 0x80)).toBe(0);
    expect(m.bus.read8(psp + 0x81)).toBe(0x0d);
    expect(m.bus.read16(0x7000 + 0xfffe)).toBe(0);
    expect(reg(m, "FLAGS") & 0x200).toBe(0x200);
  });

  it("a final RET in a COM program ends via INT 20h", () => {
    const m = loadSource(com("    nop\n    ret"));
    const r = run(m);
    expect(r.last.kind).toBe("halt");
    expect(reg(m, "IP")).toBe(0x0000);
    expect((m.getViews() as PcDosViews).console.lines).toContain("Program terminated (INT 20h).");
  });

  it("loads an EXE with the PSP at DS:0000", () => {
    const m = loadSource(`#MAKE_EXE#
data SEGMENT
 msg db 'EXE ok$'
data ENDS
stack SEGMENT STACK
 dw 64 dup(?)
stack ENDS
code SEGMENT
 ASSUME cs:code, ds:data, ss:stack
start:
 mov ax, data
 mov ds, ax
 mov dx, offset msg
 mov ah, 9
 int 21h
 mov ax, 4C07h
 int 21h
code ENDS
END start
`);
    const pspSeg = reg(m, "DS");
    expect(m.bus.read8(pspSeg * 16)).toBe(0xcd);
    expect(m.bus.read8(pspSeg * 16 + 1)).toBe(0x20);
    const r = run(m);
    expect(r.last.kind).toBe("halt");
    expect(screenText(m)).toBe("EXE ok");
    expect((m.getViews() as PcDosViews).console.lines).toContain(
      "Program terminated (exit code 7).",
    );
  });

  it("loads a BIN and a boot sector (DL=0)", () => {
    const boot = loadSource(`#MAKE_BOOT#
ORG 7C00h
start:
    mov si, offset msg
p:  lodsb
    or al, al
    jz d
    mov ah, 0Eh
    int 10h
    jmp p
d:  hlt
msg db 'Booted!', 0
db 510 - ($ - 7C00h) dup (0)
dw 0AA55h
`);
    expect(reg(boot, "DL")).toBe(0);
    expect(reg(boot, "CS")).toBe(0);
    expect(reg(boot, "IP")).toBe(0x7c00);
    expect(run(boot).last.kind).toBe("halt");
    expect(screenRows(boot)[0]).toBe("Booted!");
    const bin = loadSource(`#MAKE_BIN#
#LOAD_SEGMENT=0700h#
mov ax, 1234h
hlt
`);
    run(bin);
    expect(reg(bin, "AX")).toBe(0x1234);
  });

  it("reset clears memory and screen", () => {
    const m = loadSource(com("    mov dl, 'X'\n    mov ah, 2\n    int 21h\n    hlt"));
    run(m);
    expect(screenRows(m)[0]).toBe("X");
    m.reset();
    expect(screenText(m)).toBe("");
    expect((m.getViews() as PcDosViews).console.lines).toEqual([]);
  });
});

describe("INT 10h", () => {
  it("set mode 03h clears the screen and homes the cursor; 00h gives 40 columns", () => {
    const { m } = exec(
      `
    mov ah, 9
    mov dx, offset msg
    int 21h
    mov ax, 0003h
    int 10h`,
      "msg db 'dirty$'",
    );
    const v = m.getViews() as PcDosViews;
    expect(screenText(m)).toBe("");
    expect(v.screen.cursor).toMatchObject({ row: 0, col: 0 });
    expect(v.screen.mode).toBe(3);
    const m2 = exec("    mov ax, 0000h\n    int 10h").m;
    const v2 = m2.getViews() as PcDosViews;
    expect(v2.screen.cols).toBe(40);
    expect(v2.screen.cells.length).toBe(40 * 25 * 2);
    expect(v2.screen.mode).toBe(0);
  });

  it("sets and gets the cursor, and the cursor shape", () => {
    const { m } = exec(`
    mov ah, 2
    mov bh, 0
    mov dh, 5
    mov dl, 7
    int 10h
    mov ah, 1
    mov cx, 0A0Bh
    int 10h
    mov ah, 3
    mov bh, 0
    int 10h`);
    expect(reg(m, "DX")).toBe(0x0507);
    expect(reg(m, "CX")).toBe(0x0a0b);
    expect((m.getViews() as PcDosViews).screen.cursor).toMatchObject({
      row: 5,
      col: 7,
      visible: true,
    });
  });

  it("hides the cursor with start line bit 5", () => {
    const { m } = exec("    mov ah, 1\n    mov cx, 2000h\n    int 10h");
    expect((m.getViews() as PcDosViews).screen.cursor.visible).toBe(false);
  });

  it("scrolls windows up and down, and clears with AL=0", () => {
    const { m } = exec(
      `
    mov ah, 2
    xor bh, bh
    mov dx, 0000h
    int 10h
    mov dx, offset text
    mov ah, 9
    int 21h
    mov ax, 0601h       ; scroll up one line
    mov bh, 70h
    mov cx, 0000h
    mov dx, 184Fh
    int 10h`,
      "text db 'one', 0Dh, 0Ah, 'two', 0Dh, 0Ah, 'three$'",
    );
    const rows = screenRows(m);
    expect(rows.slice(0, 3)).toEqual(["two", "three", ""]);
    const cells = (m.getViews() as PcDosViews).screen.cells;
    expect(cells[24 * 80 * 2 + 1]).toBe(0x70); // vacated line uses BH
    const down = exec(
      `
    mov dx, offset text
    mov ah, 9
    int 21h
    mov ax, 0701h
    mov bh, 07h
    mov cx, 0000h
    mov dx, 184Fh
    int 10h`,
      "text db 'one', 0Dh, 0Ah, 'two$'",
    ).m;
    expect(screenRows(down).slice(0, 3)).toEqual(["", "one", "two"]);
    const cleared = exec(
      `
    mov dx, offset text
    mov ah, 9
    int 21h
    mov ax, 0600h
    mov bh, 07h
    mov cx, 0000h
    mov dx, 184Fh
    int 10h`,
      "text db 'junk$'",
    ).m;
    expect(screenText(cleared)).toBe("");
  });

  it("writes char+attribute with 09h (no cursor move), char only with 0Ah, reads with 08h", () => {
    const { m } = exec(`
    mov ah, 9
    mov al, 'A'
    mov bh, 0
    mov bl, 1Eh
    mov cx, 3
    int 10h
    mov ah, 0Ah
    mov al, 'z'
    mov cx, 1
    int 10h
    mov ah, 8
    mov bh, 0
    int 10h`);
    const v = m.getViews() as PcDosViews;
    expect(screenRows(m)[0]).toBe("zAA");
    expect(v.screen.cells[1]).toBe(0x1e);
    expect(v.screen.cells[0]).toBe("z".charCodeAt(0));
    expect(v.screen.cursor).toMatchObject({ row: 0, col: 0 });
    expect(reg(m, "AX")).toBe((0x1e << 8) | "z".charCodeAt(0));
  });

  it("teletype handles CR LF BS BEL TAB, wrapping and scrolling", () => {
    const body = `
    mov ah, 0Eh
    mov si, offset text
l:  mov al, [si]
    cmp al, '$'
    je fin
    int 10h
    inc si
    jmp l
fin:`;
    const { m } = exec(body, "text db 'ab', 7, 8, 'X', 9, 'T', 0Dh, 0Ah, 'next$'");
    const rows = screenRows(m);
    expect(rows[0]).toBe("aX      T");
    expect(rows[1]).toBe("next");
    // wrap at column 80 and scroll after 25 lines
    const wrap = exec(`
    mov ah, 0Eh
    mov al, 'w'
    mov cx, 85
w:  int 10h
    loop w`);
    expect(screenRows(wrap.m)[0]).toBe("w".repeat(80));
    expect(screenRows(wrap.m)[1]).toBe("w".repeat(5));
    const scroll = exec(`
    mov ah, 0Eh
    mov cx, 26
w:  mov al, 'x'
    int 10h
    mov al, 0Dh
    int 10h
    mov al, 0Ah
    int 10h
    loop w`);
    const sv = scroll.m.getViews() as PcDosViews;
    expect(sv.screen.cursor.row).toBe(24);
    expect(screenRows(scroll.m)[0]).toBe("x");
    expect(screenRows(scroll.m)[23]).toBe("x");
    expect(screenRows(scroll.m)[24]).toBe("");
  });

  it("works with pages: output goes to the active page, view follows it", () => {
    const { m } = exec(`
    mov ax, 0501h
    int 10h
    mov ah, 0Eh
    mov al, 'P'
    int 10h
    mov ah, 0Fh
    int 10h`);
    const v = m.getViews() as PcDosViews;
    expect(v.screen.page).toBe(1);
    expect(screenRows(m)[0]).toBe("P");
    expect(m.bus.read8(0xb8000)).toBe(0x20); // page 0 untouched
    expect(m.bus.read8(0xb9000)).toBe("P".charCodeAt(0));
    expect(reg(m, "AX") >> 8).toBe(80);
    expect(reg(m, "AX") & 0xff).toBe(3);
    expect(reg(m, "BX") >> 8).toBe(1);
  });

  it("writes strings with 13h in modes 0..3", () => {
    const { m } = exec(
      `
    mov ax, 1301h        ; mode 1: attr in BL, cursor moves
    mov bh, 0
    mov bl, 2Fh
    mov cx, 5
    mov dx, 0203h
    mov bp, offset s
    int 10h
    mov ax, 1303h        ; mode 3: chars and attributes, cursor moves
    mov cx, 2
    mov dx, 0400h
    mov bp, offset pairs
    int 10h
    mov ax, 1300h        ; mode 0: cursor stays
    mov bl, 07h
    mov cx, 1
    mov dx, 0600h
    mov bp, offset s
    int 10h`,
      "s db 'hello'\npairs db 'A', 11h, 'B', 22h",
    );
    const rows = screenRows(m);
    expect(rows[2]).toBe("   hello");
    expect(rows[4]).toBe("AB");
    expect(rows[6]).toBe("h");
    const cells = (m.getViews() as PcDosViews).screen.cells;
    expect(cells[(2 * 80 + 3) * 2 + 1]).toBe(0x2f);
    expect(cells[(4 * 80 + 1) * 2 + 1]).toBe(0x22);
    expect((m.getViews() as PcDosViews).screen.cursor).toMatchObject({ row: 4, col: 2 });
  });

  it("ignores AX=1003h and warns once about graphics modes", () => {
    const { m } = exec(
      "    mov ax, 1003h\n    int 10h\n    mov ax, 0013h\n    int 10h\n    mov ax, 0013h\n    int 10h",
    );
    const lines = (m.getViews() as PcDosViews).console.lines.filter((l) => l.startsWith("warning"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("not supported");
  });
});

describe("INT 11h/12h/13h/15h/1Ah", () => {
  it("returns the equipment word and memory size", () => {
    const { m } = exec("    int 11h\n    mov bx, ax\n    int 12h");
    expect(reg(m, "BX")).toBe(0x0021);
    expect(reg(m, "AX")).toBe(640);
  });

  it("INT 13h: reset succeeds, reads fail with CF=1 AH=1", () => {
    const { m } = exec(
      "    mov ah, 0\n    int 13h\n    pushf\n    pop bx\n    mov ah, 2\n    int 13h",
    );
    expect(reg(m, "BX") & 1).toBe(0);
    expect(reg(m, "FLAGS") & 1).toBe(1);
    expect(reg(m, "AX") >> 8).toBe(1);
  });

  it("INT 15h/86h succeeds without changing registers", () => {
    const { m } = exec("    stc\n    mov ah, 86h\n    mov cx, 1\n    mov dx, 0\n    int 15h");
    expect(reg(m, "FLAGS") & 1).toBe(0);
    expect(reg(m, "CX")).toBe(1);
  });

  it("INT 1Ah/00 returns ticks since midnight from the clock", () => {
    const now = new Date(2024, 4, 17, 1, 0, 0, 0); // 01:00:00
    const m = loadSource(com("    mov ah, 0\n    int 1Ah\n    mov ax, 4C00h\n    int 21h"), now);
    run(m);
    const ticks = (reg(m, "CX") << 16) + reg(m, "DX");
    expect(ticks).toBe(Math.floor(3_600_000 * 0.0182065));
    expect(reg(m, "AX") & 0xff).toBe(0);
  });

  it("INT 1Ah/02 and 04 return BCD time and date", () => {
    const now = new Date(2024, 4, 17, 13, 45, 9);
    const m = loadSource(
      com(
        "    mov ah, 2\n    int 1Ah\n    mov bx, cx\n    mov si, dx\n    mov ah, 4\n    int 1Ah\n    mov ax, 4C00h\n    int 21h",
      ),
      now,
    );
    run(m);
    expect(reg(m, "BX")).toBe(0x1345);
    expect(reg(m, "SI") >> 8).toBe(0x09);
    expect(reg(m, "CX")).toBe(0x2024);
    expect(reg(m, "DX")).toBe(0x0517);
  });
});

describe("INT 21h", () => {
  it("02h writes DL, 09h prints until $", () => {
    const { m } = exec(
      "    mov dl, 'Q'\n    mov ah, 2\n    int 21h\n    mov dx, offset s\n    mov ah, 9\n    int 21h",
      "s db 'rest', 0Dh, 0Ah, 'line2$ignored'",
    );
    expect(screenRows(m).slice(0, 2)).toEqual(["Qrest", "line2"]);
  });

  it("01h reads with echo, 07h/08h without echo", () => {
    const { m, r } = exec(
      "    mov ah, 1\n    int 21h\n    mov bl, al\n    mov ah, 7\n    int 21h\n    mov bh, al\n    mov ah, 8\n    int 21h",
      "",
      "abc",
    );
    expect(r.last.kind).toBe("halt");
    expect(reg(m, "BX")).toBe(("b".charCodeAt(0) << 8) | "a".charCodeAt(0));
    expect(reg(m, "AX") & 0xff).toBe("c".charCodeAt(0));
    expect(screenRows(m)[0]).toBe("a");
  });

  it("06h outputs for DL!=FFh and polls for DL=FFh", () => {
    const m = loadSource(
      com(`
    mov ah, 6
    mov dl, 0FFh
    int 21h
    pushf
    pop bx          ; ZF set, AL=0 when no key
    mov ah, 6
    mov dl, 'Z'
    int 21h
    hlt`),
    );
    run(m);
    expect(reg(m, "BX") & 0x40).toBe(0x40);
    expect(screenRows(m)[0]).toBe("Z");
    const m2 = loadSource(com("    mov ah, 6\n    mov dl, 0FFh\n    int 21h\n    hlt"));
    m2.input(key("k"));
    run(m2);
    expect(reg(m2, "AX") & 0xff).toBe("k".charCodeAt(0));
    expect(reg(m2, "FLAGS") & 0x40).toBe(0);
  });

  it("0Ah reads a line with backspace editing, count in byte 1, CR stored", () => {
    const { m, r } = exec(
      "    mov dx, offset buf\n    mov ah, 0Ah\n    int 21h",
      "buf db 6, 0, 8 dup('.')",
      "abX\bc\rignored",
    );
    expect(r.last.kind).toBe("halt");
    const buf = 0x7000 + 0x100 + 0; // locate via symbol-free read below
    // find buffer: first byte 6 after code
    let base = -1;
    for (let a = buf; a < buf + 0x80; a++)
      if (m.bus.read8(a) === 6 && m.bus.read8(a + 2) === "a".charCodeAt(0)) base = a;
    expect(base).toBeGreaterThan(0);
    expect(m.bus.read8(base + 1)).toBe(3);
    expect(String.fromCharCode(...m.bus.readBytes(base + 2, 3))).toBe("abc");
    expect(m.bus.read8(base + 5)).toBe(13);
    expect(screenRows(m)[0]).toBe("abc");
    expect(m.bus.read32(BDA.lineInputMarker)).toBe(0);
  });

  it("0Ah limits the line to max-1 characters", () => {
    const { m } = exec(
      "    mov dx, offset buf\n    mov ah, 0Ah\n    int 21h",
      "buf db 4, 0, 6 dup(0)",
      "abcdef\r",
    );
    expect(screenRows(m)[0]).toBe("abc");
  });

  it("0Ah can be called twice with the same buffer (fresh line each time)", () => {
    const { m } = exec(
      "    mov dx, offset buf\n    mov ah, 0Ah\n    int 21h\n    mov ah, 0Ah\n    int 21h",
      "buf db 10, 0, 12 dup(0)",
      "one\rtwo\r",
    );
    expect(screenRows(m).slice(0, 2)).toEqual(["one", "two"]);
  });

  it("0Ah reports partial progress as incomplete and completion as complete", () => {
    const m = loadSource(
      com("    mov dx, offset buf\n    mov ah, 0Ah\n    int 21h\n    hlt", "buf db 6, 0, 8 dup(0)"),
    );
    m.step();
    m.step();
    expect(m.step()).toEqual({ kind: "wait-input" });
    m.input(key("a"));
    expect(m.step()).toEqual({ kind: "ok", incomplete: true });
    expect(m.step()).toEqual({ kind: "wait-input" });
    m.input(key("\r"));
    expect(m.step()).toEqual({ kind: "ok" });
    expect(m.step().kind).toBe("halt");
  });

  it("0Ah with a buffer size of 0 warns and reads nothing", () => {
    const { m, r } = exec(
      "    mov dx, offset buf\n    mov ah, 0Ah\n    int 21h",
      "buf db 0, 0, 4 dup(0)",
    );
    expect(r.last.kind).toBe("halt");
    const lines = (m.getViews() as PcDosViews).console.lines.filter((l) => l.includes("AH=0Ah"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("buffer size");
  });

  it("2Ah/2Ch return date and time, 30h the DOS version", () => {
    const now = new Date(2023, 11, 25, 7, 8, 9, 450); // Monday
    const m = loadSource(
      com(
        "    mov ah, 2Ah\n    int 21h\n    mov di, cx\n    mov si, dx\n    mov ah, 2Ch\n    int 21h\n    mov bp, dx\n    push cx\n    mov ah, 30h\n    int 21h\n    pop bx\n    hlt",
      ),
      now,
    );
    run(m);
    expect(reg(m, "DI")).toBe(2023);
    expect(reg(m, "SI")).toBe((12 << 8) | 25);
    expect(reg(m, "BX")).toBe((7 << 8) | 8);
    expect(reg(m, "BP")).toBe((9 << 8) | 45);
    expect(reg(m, "AX")).toBe(5);
  });

  it("25h/35h set and get vectors in the real IVT", () => {
    const m = loadSource(
      com(`
    mov ax, 3560h
    int 21h
    mov si, bx
    mov di, es
    mov dx, 1234h
    push cs
    pop ds
    mov ax, 2560h
    int 21h
    mov ax, 3560h
    int 21h
    hlt`),
    );
    run(m);
    expect(reg(m, "SI")).toBe(0x0160);
    expect(reg(m, "DI")).toBe(0xf000);
    expect(m.bus.read16(0x60 * 4)).toBe(0x1234);
    expect(m.bus.read16(0x60 * 4 + 2)).toBe(0x0700);
    expect(reg(m, "BX")).toBe(0x1234);
    expect(reg(m, "ES")).toBe(0x0700);
  });

  it("4Ch halts with the exit code in the console; INT 20h and INT 19h halt too", () => {
    const m = loadSource(com("    mov ax, 4C2Ah\n    int 21h\n    nop"));
    expect(run(m).last.kind).toBe("halt");
    expect((m.getViews() as PcDosViews).console.lines).toContain(
      "Program terminated (exit code 42).",
    );
    const m2 = loadSource(com("    int 19h"));
    expect(run(m2).last.kind).toBe("halt");
    expect((m2.getViews() as PcDosViews).console.lines.join("\n")).toContain("INT 19h");
  });

  it("unknown functions warn once and behave as a no-op", () => {
    const m = loadSource(
      com("    mov ah, 77h\n    mov bx, 5\n    int 21h\n    int 21h\n    mov cx, 9\n    hlt"),
    );
    expect(run(m).last.kind).toBe("halt");
    expect(reg(m, "BX")).toBe(5);
    expect(reg(m, "CX")).toBe(9);
    const warnings = (m.getViews() as PcDosViews).console.lines.filter((l) => l.includes("AH=77h"));
    expect(warnings).toHaveLength(1);
  });
});

describe("INT 16h and keyboard", () => {
  it("16h/01 peeks (ZF) and 16h/00 consumes", () => {
    const m = loadSource(
      com(`
    mov ah, 1
    int 16h
    pushf
    pop bx
    mov ah, 0
    int 16h
    mov si, ax
    mov ah, 1
    int 16h
    hlt`),
    );
    run(m);
    expect(reg(m, "BX") & 0x40).toBe(0x40);
    const m2 = loadSource(
      com(
        "    mov ah, 1\n    int 16h\n    mov si, ax\n    mov ah, 0\n    int 16h\n    mov ah, 1\n    int 16h\n    hlt",
      ),
    );
    m2.input({ key: "a", code: "KeyA", ascii: 0, scan: 0, shift: false, ctrl: false, alt: false });
    run(m2);
    expect(reg(m2, "SI")).toBe(0x1e61);
    expect(reg(m2, "FLAGS") & 0x40).toBe(0x40);
  });

  it("translates keys to scan+ascii", () => {
    const m = newMachine();
    const ev = (key: string, code: string, extra: Partial<Parameters<typeof m.input>[0]> = {}) =>
      m.input({ key, code, ascii: 0, scan: 0, shift: false, ctrl: false, alt: false, ...extra });
    ev("Enter", "Enter");
    ev("Backspace", "Backspace");
    ev("Escape", "Escape");
    ev("Tab", "Tab");
    ev("ArrowUp", "ArrowUp");
    ev("F1", "F1");
    ev("F10", "F10");
    ev("A", "KeyA", { shift: true });
    ev("1", "Digit1");
    ev("-", "Minus");
    ev("c", "KeyC", { ctrl: true });
    ev("Shift", "ShiftLeft"); // dropped
    ev("x", "", { ascii: 0x78, scan: 0x2d });
    const words: number[] = [];
    for (let i = 0; i < 13; i++) {
      const head = m.memory.read8(BDA.kbHead) | (m.memory.read8(BDA.kbHead + 1) << 8);
      if (head === (m.memory.read8(BDA.kbTail) | (m.memory.read8(BDA.kbTail + 1) << 8))) break;
      words.push(m.memory.read8(0x400 + head) | (m.memory.read8(0x400 + head + 1) << 8));
      const nh = head + 2 >= 0x3e ? 0x1e : head + 2;
      m.memory.write8(BDA.kbHead, nh & 0xff);
      m.memory.write8(BDA.kbHead + 1, nh >> 8);
    }
    expect(words).toEqual([
      0x1c0d, 0x0e08, 0x011b, 0x0f09, 0x4800, 0x3b00, 0x4400, 0x1e41, 0x0231, 0x0c2d, 0x2e03,
      0x2d78,
    ]);
  });

  it("drops keys when the buffer is full (15 slots)", () => {
    const m = newMachine();
    for (let i = 0; i < 30; i++) m.input(key("a"));
    const head = m.memory.read8(BDA.kbHead);
    expect(head).toBe(0x1e);
    let n = 0;
    let t = m.memory.read8(BDA.kbTail);
    while (t !== 0x1e) {
      t = t - 2 < 0x1e ? 0x3c : t - 2;
      n++;
    }
    expect(n).toBe(15);
  });
});

describe("wait-input semantics", () => {
  it("returns wait-input without touching any state, then resumes when a key arrives", () => {
    const m = loadSource(com("    mov ah, 0\n    int 16h\n    mov bx, ax\n    hlt"));
    expect(m.step().kind).toBe("ok"); // mov ah, 0
    const before = m.memory.data.slice();
    const regs = m.cpu.saveRegs();
    for (let i = 0; i < 3; i++) expect(m.step()).toEqual({ kind: "wait-input" });
    expect(m.memory.data).toEqual(before);
    expect(m.cpu.saveRegs()).toEqual(regs);
    m.input(key("q"));
    expect(m.step().kind).toBe("ok");
    expect(reg(m, "AX") & 0xff).toBe("q".charCodeAt(0));
    expect(run(m).last.kind).toBe("halt");
    expect(reg(m, "BX") & 0xff).toBe("q".charCodeAt(0));
  });

  it("buffered input waits without state change, makes per-step progress and finishes on Enter", () => {
    const m = loadSource(
      com(
        "    mov dx, offset buf\n    mov ah, 0Ah\n    int 21h\n    hlt",
        "buf db 8, 0, 10 dup(0)",
      ),
    );
    m.step();
    m.step();
    const before = m.memory.data.slice();
    expect(m.step()).toEqual({ kind: "wait-input" });
    expect(m.memory.data).toEqual(before);
    m.input(key("h"));
    m.input(key("i"));
    expect(m.step().kind).toBe("ok"); // progress, INT still pending
    expect(screenRows(m)[0]).toBe("hi");
    const ip = reg(m, "IP");
    expect(m.step()).toEqual({ kind: "wait-input" });
    expect(reg(m, "IP")).toBe(ip);
    m.input(key("\r"));
    expect(m.step().kind).toBe("ok");
    expect(reg(m, "IP")).toBe(ip + 2);
  });

  it("logs the wait reason once", () => {
    const m = loadSource(com("    mov ah, 0\n    int 16h\n    hlt"));
    run(m);
    run(m);
    const waits = (m.getViews() as PcDosViews).console.lines.filter((l) => l.startsWith("Waiting"));
    expect(waits).toEqual(["Waiting for keyboard input (INT 16h AH=00h)"]);
  });
});

describe("vector hooking", () => {
  it("a user handler installed with 25h replaces the HLE service", () => {
    const m = loadSource(
      com(`
    jmp start
handler:
    mov ax, 1234h
    iret
start:
    mov dx, offset handler
    mov ax, 2560h
    int 21h
    int 60h
    mov bx, ax
    hlt`),
    );
    expect(run(m).last.kind).toBe("halt");
    expect(reg(m, "BX")).toBe(0x1234);
  });

  it("hooking INT 21h and chaining via the old vector reaches the HLE service", () => {
    const src = com(`
    jmp start
old dd 0
count dw 0
hook:
    inc word ptr cs:[count]
    jmp dword ptr cs:[old]
start:
    mov ax, 3521h
    int 21h
    mov word ptr [old], bx
    mov word ptr [old+2], es
    mov dx, offset hook
    mov ax, 2521h
    int 21h
    mov dl, 'H'
    mov ah, 2
    int 21h
    mov dl, 'i'
    mov ah, 2
    int 21h
    mov ah, 30h
    int 21h
    mov bx, ax
    mov ax, 4C00h
    int 21h`);
    const m = loadSource(src);
    expect(run(m).last.kind).toBe("halt");
    expect(screenRows(m)[0]).toBe("Hi");
    expect(reg(m, "BX")).toBe(5);
    const countAddr = assemble(src).symbols.find((x) => x.name === "count")?.addr ?? 0;
    // hooked calls after installation: 2 x putchar, 30h, 4Ch
    expect(m.bus.read16(countAddr)).toBe(4);
  });

  it("flags returned by chained services propagate through the stub IRET", () => {
    const m = loadSource(
      com(`
    jmp start
old dd 0
hook:
    jmp dword ptr cs:[old]
start:
    mov ax, 3516h
    int 21h
    mov word ptr [old], bx
    mov word ptr [old+2], es
    mov dx, offset hook
    mov ax, 2516h
    int 21h
    mov ah, 1
    int 16h          ; no key: ZF=1 through the hook
    pushf
    pop bx
    hlt`),
    );
    run(m);
    expect(reg(m, "BX") & 0x40).toBe(0x40);
  });
});
