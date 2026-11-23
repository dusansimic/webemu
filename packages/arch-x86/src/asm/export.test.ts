import { describe, expect, it } from "vitest";
import { x86Templates } from "../templates";
import { x86EmuDialect } from "./dialect";
import { parseMz, relocateMz, toBinFile, toComFile, toExeFile } from "./export";

const asm = (src: string, loadSegment?: number) =>
  x86EmuDialect.assemble({
    files: { "main.asm": src },
    entry: "main.asm",
    ...(loadSegment !== undefined ? { options: { loadSegment } } : {}),
  });

const EXE_SRC = `#MAKE_EXE#
data SEGMENT
    msg db 'Hi$'
    slot dw 0
    far_ptr dd 0
data ENDS
extra SEGMENT
    pad db 20 dup (7)
    tail dw 1234h
extra ENDS
stack SEGMENT STACK
    dw 64 dup (?)
stack ENDS
code SEGMENT
    ASSUME cs:code, ds:data, ss:stack
start:
    mov  ax, data
    mov  ds, ax
    mov  ax, extra
    mov  es, ax
    mov  ax, SEG tail
    mov  bx, offset msg
    jmp  far ptr later
later:
    mov  ax, 4C00h
    int  21h
code ENDS
END start
`;

describe("toExeFile", () => {
  const prog = asm(EXE_SRC);
  const exe = toExeFile(prog);
  const mz = parseMz(exe);

  it("assembles without errors and records relocations", () => {
    expect(prog.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(prog.format).toBe("exe");
    // mov ax,data / mov ax,extra / mov ax,SEG tail / jmp far (segment word) = 4 words
    expect(((prog.metadata?.relocations ?? []) as number[]).length).toBe(4);
    expect(prog.metadata?.relocationsUnreliable).toBeUndefined();
  });

  it("writes a valid MZ header", () => {
    expect(mz).toBeDefined();
    if (!mz) return;
    expect(exe[0]).toBe(0x4d);
    expect(exe[1]).toBe(0x5a);
    expect(mz.relocationCount).toBe(4);
    expect(mz.relocTableOffset).toBe(0x1c);
    expect(mz.headerParagraphs * 16).toBeGreaterThanOrEqual(0x1c + 4 * 4);
    expect(mz.headerParagraphs * 16 + mz.image.length).toBe(exe.length);
    expect(mz.pages).toBe(Math.ceil(exe.length / 512));
    expect(mz.lastPageBytes).toBe(exe.length % 512);
    expect(mz.maxAlloc).toBe(0xffff);
    expect(mz.checksum).toBe(0);
    // relative entry/stack: data=0, extra=1 paragraph (msg+ptr+far_ptr = 9 -> 1), stack follows...
    const start = ((prog.metadata?.loadSegment as number) + 0x10) & 0xffff;
    expect(mz.cs).toBe(Number(prog.entry.regs?.CS) - start);
    expect(mz.ip).toBe(Number(prog.entry.regs?.IP));
    expect(mz.ss).toBe(Number(prog.entry.regs?.SS) - start);
    expect(mz.sp).toBe(Number(prog.entry.regs?.SP));
    expect(mz.sp).toBe(128); // 64 words
    for (const r of mz.relocations) expect(r + 2).toBeLessThanOrEqual(mz.image.length);
  });

  it("relocated at a different segment equals assembling there", () => {
    if (!mz) throw new Error("no mz");
    for (const seg of [0x0700, 0x1234, 0x2000]) {
      const target = asm(EXE_SRC, seg);
      const base = ((seg + 0x10) & 0xffff) * 16;
      const loaded = relocateMz(mz, (seg + 0x10) & 0xffff);
      const expected = new Uint8Array(loaded.length);
      for (const c of target.chunks) expected.set(c.bytes, c.loadAddr - base);
      expect(Array.from(loaded)).toEqual(Array.from(expected));
      const rel = parseMz(toExeFile(target));
      expect(rel?.cs).toBe(mz.cs); // the file itself is position independent
      expect(Array.from(rel?.image ?? [])).toEqual(Array.from(mz.image));
    }
  });

  it("works for the built-in EXE template and has no relocations for plain code", () => {
    const t = x86Templates.find((x) => x.id === "exe");
    const p = asm(t?.source ?? "");
    expect(parseMz(toExeFile(p))?.relocationCount).toBe(1);
    const q = asm(
      "#MAKE_EXE#\ncode SEGMENT\nstart:\n nop\n mov ax, 4C00h\n int 21h\ncode ENDS\nEND start\n",
    );
    expect(parseMz(toExeFile(q))?.relocationCount).toBe(0);
  });
});

describe("toComFile / toBinFile", () => {
  it("returns the raw program bytes", () => {
    const p = asm("#MAKE_COM#\nORG 100h\nmov ax, 1234h\nret\nmsg db 'ab'\n");
    expect(Array.from(toComFile(p))).toEqual([0xb8, 0x34, 0x12, 0xc3, 0x61, 0x62]);
    const b = asm("#MAKE_BIN#\nnop\nhlt\n");
    expect(Array.from(toBinFile(b))).toEqual([0x90, 0xf4]);
  });
});

describe("exportBinary dispatch", () => {
  const arts = (src: string) => x86EmuDialect.exportBinary?.(asm(src)) ?? [];

  it("com -> .com equal to toComFile", () => {
    const src = "#MAKE_COM#\nORG 100h\nmov ax, 1\nret\n";
    const [a] = arts(src);
    expect(arts(src)).toHaveLength(1);
    expect(a?.ext).toBe("com");
    expect([...(a?.bytes ?? [])]).toEqual([...toComFile(asm(src))]);
  });

  it("bin -> .bin", () => {
    const [a] = arts("#MAKE_BIN#\nmov ax, 1\n");
    expect(a?.ext).toBe("bin");
  });

  it("exe -> .exe that round-trips through parseMz + relocateMz", () => {
    const prog = asm(EXE_SRC);
    const [a] = x86EmuDialect.exportBinary?.(prog) ?? [];
    expect(a?.ext).toBe("exe");
    const mz = parseMz(a?.bytes as Uint8Array);
    expect(mz).toBeDefined();
    if (!mz) return;
    const startSeg = (((prog.metadata?.loadSegment as number) ?? 0x0700) + 0x10) & 0xffff;
    const base = startSeg * 16;
    const out = relocateMz(mz, startSeg);
    for (const c of prog.chunks) {
      const at = c.loadAddr - base;
      if (at < 0) continue;
      expect([...out.subarray(at, at + c.bytes.length)]).toEqual([...c.bytes]);
    }
  });

  it("boot -> padded to 512 without injecting 55AA, label notes the missing signature", () => {
    const [a] = arts("#MAKE_BOOT#\nmov ax, 1\n");
    expect(a?.ext).toBe("bin");
    expect(a?.bytes.length).toBe(512);
    expect(a?.bytes[510]).toBe(0);
    expect(a?.label).toMatch(/^Boot sector/);
    expect(a?.label).toContain("55AA");
  });

  it("boot with signature has a plain label", () => {
    const [a] = arts("#MAKE_BOOT#\nmov ax, 1\ndb 507 dup (0)\ndw 0AA55h\n");
    expect(a?.bytes.length).toBe(512);
    expect(a?.label).toBe("Boot sector");
  });

  it("returns [] on errors", () => {
    expect(arts("#MAKE_COM#\nbogus ax\n")).toEqual([]);
  });
});
