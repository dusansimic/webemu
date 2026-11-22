import { describe, expect, it } from "vitest";
import { assembleToy8, createToy8Machine, toy8Arch, toy8Disassembler } from "./toy8";

const asm = (src: string) => assembleToy8({ files: { "a.t8": src }, entry: "a.t8" });

describe("toy8 assembler", () => {
  it("assembles with labels, comments and source map", () => {
    const p = asm("; hi\nstart: lda 5\n  jmp end ; x\nend:\n  hlt\n");
    expect(p.diagnostics).toEqual([]);
    expect([...(p.chunks[0]?.bytes ?? [])]).toEqual([0x01, 5, 0x03, 5, 0, 0x07]);
    expect(p.symbols.map((s) => [s.name, s.addr])).toEqual([
      ["start", 0],
      ["end", 5],
    ]);
    expect(p.sourceMap.map((s) => [s.line, s.addr, s.len])).toEqual([
      [2, 0, 2],
      [3, 2, 3],
      [5, 5, 1],
    ]);
    expect(p.sourceMap[0]).toMatchObject({ file: "a.t8", colFrom: 7, colTo: 12 });
    expect(p.entry.pc).toBe(0);
  });
  it("ORG, DB vars and multiple chunks", () => {
    const p = asm("org 0x100\nstart: hlt\norg 0x200\nmsg: db 1, 2, 0x10\n");
    expect(p.chunks.map((c) => c.loadAddr)).toEqual([0x100, 0x200]);
    expect(p.entry.pc).toBe(0x100);
    const msg = p.symbols.find((s) => s.name === "msg");
    expect(msg).toMatchObject({ kind: "var", addr: 0x200, count: 3, elemBytes: 1 });
    expect([...(p.chunks[1]?.bytes ?? [])]).toEqual([1, 2, 16]);
  });
  it("reports diagnostics with positions", () => {
    const p = asm("  foo 1\n  jmp nowhere\nx:\nx:\n");
    const got = p.diagnostics.map((d) => `${d.line}:${d.col} ${d.message}`).sort();
    expect(got).toEqual(
      [
        '1:2 unknown mnemonic "FOO"',
        '2:6 unknown label "nowhere"',
        '4:0 duplicate label "x"',
      ].sort(),
    );
  });
});

describe("toy8 disassembler", () => {
  it("decodes flow and targets", () => {
    const m = createToy8Machine();
    m.memory.writeRange(0, Uint8Array.of(0x05, 0x34, 0x12, 0x06, 0x0a, 0x10, 0x99));
    const d = toy8Disassembler;
    expect(d.decode(m.bus, 0)).toMatchObject({
      text: "CALL 1234",
      flow: "call",
      target: 0x1234,
      len: 3,
    });
    expect(d.decode(m.bus, 3)).toMatchObject({ flow: "ret", len: 1 });
    expect(d.decode(m.bus, 4)).toMatchObject({ flow: "int", text: "INT 10" });
    expect(d.decode(m.bus, 6)).toMatchObject({ mnemonic: "DB", len: 1 });
    expect(d.decode(m.bus, 0, { symbolFor: () => "sub" }).text).toBe("CALL sub");
  });
});

describe("toy8 cpu", () => {
  it("runs a program", () => {
    const m = createToy8Machine();
    m.load(asm("lda 0xFF\nadd 1\nhlt"));
    expect(m.step().kind).toBe("ok");
    expect(m.step().kind).toBe("ok");
    expect(m.cpu.getReg("A")).toBe(0n);
    expect(m.cpu.getReg("F")).toBe(3n);
    expect(m.step().kind).toBe("halt");
  });
  it("registers all described ids", () => {
    const m = createToy8Machine();
    for (const r of toy8Arch.registers) expect(typeof m.cpu.getReg(r.id)).toBe("bigint");
  });
  it("faults on illegal opcode", () => {
    const m = createToy8Machine();
    m.memory.write8(0, 0xee);
    expect(m.step()).toEqual({ kind: "fault", message: "illegal opcode ee" });
  });
  it("waits for input without advancing, then consumes the key", () => {
    const m = createToy8Machine();
    m.memory.write8(0, 0x0b);
    expect(m.step().kind).toBe("wait-input");
    expect(m.cpu.pc()).toBe(0);
    m.input({
      key: "x",
      code: "KeyX",
      ascii: 0x78,
      scan: 0,
      shift: false,
      ctrl: false,
      alt: false,
    });
    expect(m.step().kind).toBe("ok");
    expect(m.cpu.getReg("A")).toBe(0x78n);
    expect(m.cpu.pc()).toBe(1);
  });
});
