import { BasicBus, type BreakdownCtx, FlatMemory, type InstrBreakdown } from "@webemu/emu-core";
import { describe, expect, it } from "vitest";
import { INFO, IS_PREFIX, K } from "../decode/tables";
import { DESCRIPTIONS } from "./descriptions";
import { x86Disassembler } from "./disasm";

function mkBus() {
  const mem = new FlatMemory(1 << 20);
  return { mem, bus: new BasicBus(mem, { endianness: "little", addressBits: 20 }) };
}

interface Opts {
  cs?: number;
  ip?: number;
  regs?: Record<string, number>;
  sym?: Record<number, string>;
}

/** Break down `bytes` placed at cs:ip. */
function bd(bytes: number[], opts: Opts = {}): InstrBreakdown {
  const cs = opts.cs ?? 0x0700;
  const ip = opts.ip ?? 0x0100;
  const ctx: BreakdownCtx = { segment: cs };
  if (opts.regs) {
    const regs: Record<string, bigint> = {};
    for (const [k, v] of Object.entries(opts.regs)) regs[k] = BigInt(v);
    ctx.regs = regs;
  }
  const sym = opts.sym;
  if (sym) ctx.symbolFor = (a) => sym[a];
  return x86Disassembler.breakdown?.(Uint8Array.from(bytes), cs * 16 + ip, ctx) as InstrBreakdown;
}

const dis = (b: InstrBreakdown) => b.instr.text;

describe("breakdown: general", () => {
  it("covers all opcodes with all ModRM values", () => {
    const { mem, bus } = mkBus();
    const tail = [0x34, 0x12, 0x78, 0x56, 0x9a, 0xbc];
    const cs = 0x0700;
    const base = cs * 16 + 0x100;
    const problems: string[] = [];
    for (let op = 0; op < 256; op++) {
      for (let m = 0; m < 256; m++) {
        const bytes = [op, m, ...tail];
        mem.writeRange(base, Uint8Array.from(bytes));
        const ref = x86Disassembler.decode(bus, base, { segment: cs });
        const b = x86Disassembler.breakdown?.(Uint8Array.from(bytes), base, {
          segment: cs,
        }) as InstrBreakdown;
        const tag = `${op.toString(16)} ${m.toString(16)}`;
        if (b.instr.text !== ref.text || b.instr.len !== ref.len) problems.push(`${tag}: instr`);
        let pos = 0;
        for (const p of b.parts) {
          if (p.start !== pos || p.len < 1) problems.push(`${tag}: gap at ${p.start}`);
          pos = p.start + p.len;
          if (!p.title || !p.meaning) problems.push(`${tag}: empty text`);
          let top = 8;
          for (const bit of p.bits ?? []) {
            if (bit.hi < bit.lo || bit.hi >= top || !bit.name || !bit.meaning)
              problems.push(`${tag}: bad bits ${bit.name}`);
            top = bit.lo;
          }
        }
        if (pos !== b.instr.len) problems.push(`${tag}: parts cover ${pos} of ${b.instr.len}`);
        if (!b.summary) problems.push(`${tag}: no summary`);
        for (const a of b.addresses) {
          if (a.offset < 0 || a.offset > 0xffff) problems.push(`${tag}: offset`);
          if (a.linear !== undefined && (a.linear < 0 || a.linear > 0xfffff))
            problems.push(`${tag}: linear`);
          if (a.size < 1) problems.push(`${tag}: address shape`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it("has a description for each mnemonic in the tables", () => {
    const missing = new Set<string>();
    for (const i of INFO) if (!DESCRIPTIONS[i.mnemonic]) missing.add(i.mnemonic);
    expect([...missing]).toEqual([]);
  });

  it("w, d, s, v, reg, sr and cond bit fields match the decoder tables", () => {
    const problems: string[] = [];
    const BYTE = new Set<number>([K.Eb, K.Gb, K.AL, K.Rb, K.Ob]);
    const WORD = new Set<number>([K.Ev, K.Gv, K.AX, K.Rv, K.Ov, K.Ed]);
    for (let op = 0; op < 256; op++) {
      if (IS_PREFIX[op]) continue;
      const bytes = [op, 0x40, 0x34, 0x12, 0x78, 0x56];
      const b = bd(bytes);
      const bits = b.parts.find((p) => p.kind === "opcode")?.bits ?? [];
      const w = bits.find((x) => x.name === "w");
      const info = INFO[(op << 3) | 1];
      if (w && info) {
        const word = w.hi === 3 ? (op & 8) !== 0 : (op & 1) !== 0;
        const isStr = info.str || info.mnemonic === "IN" || info.mnemonic === "OUT";
        const kinds = info.ops;
        const hasByte = kinds.some((k) => BYTE.has(k));
        const hasWord = kinds.some((k) => WORD.has(k));
        if (!isStr && (word ? !hasWord : !hasByte)) problems.push(`w at ${op.toString(16)}`);
        if (isStr && info.mnemonic.endsWith(word ? "B" : "W")) problems.push(`w str ${op}`);
      }
      const d = bits.find((x) => x.name === "d");
      const dOps = op < 0x3c ? (op & 7) < 4 : op >= 0x88 && op <= 0x8b;
      if (!!d !== dOps) problems.push(`d at ${op.toString(16)}`);
      if (bits.some((x) => x.name === "s") !== (op >= 0x80 && op <= 0x83))
        problems.push(`s at ${op.toString(16)}`);
      if (bits.some((x) => x.name === "v") !== (op >= 0xd0 && op <= 0xd3))
        problems.push(`v at ${op.toString(16)}`);
      if (bits.some((x) => x.name === "cond") !== (op >= 0x60 && op <= 0x7f))
        problems.push(`cond at ${op.toString(16)}`);
      const reg =
        (op >= 0x40 && op <= 0x5f) || (op >= 0x91 && op <= 0x97) || (op >= 0xb0 && op <= 0xbf);
      if (bits.some((x) => x.name === "reg") !== reg) problems.push(`reg at ${op.toString(16)}`);
      const sr = [0x06, 0x07, 0x0e, 0x0f, 0x16, 0x17, 0x1e, 0x1f].includes(op);
      if (bits.some((x) => x.name === "sr") !== sr) problems.push(`sr at ${op.toString(16)}`);
    }
    expect(problems).toEqual([]);
  });

  it("explains an invalid instruction with one part and no addresses", () => {
    const b = bd(new Array(15).fill(0x26));
    expect(b.parts).toHaveLength(1);
    expect(b.parts[0]).toMatchObject({ start: 0, len: b.instr.len });
    expect(b.addresses).toEqual([]);
  });

  it("uses symbols through decode()", () => {
    const b = bd([0xeb, 0x01], { sym: { 28931: "fwd" } });
    expect(dis(b)).toBe("JMP fwd");
  });
});

describe("breakdown: parts", () => {
  it("explains MOV WORD PTR ES:[DI-02h], 1234h", () => {
    const b = bd([0x26, 0xc7, 0x45, 0xfe, 0x34, 0x12], { ip: 0x0112 });
    expect(dis(b)).toBe("MOV WORD PTR ES:[DI-02h], 1234h");
    expect(b.parts.map((p) => [p.kind, p.start, p.len])).toEqual([
      ["prefix", 0, 1],
      ["opcode", 1, 1],
      ["modrm", 2, 1],
      ["displacement", 3, 1],
      ["immediate", 4, 2],
    ]);
    expect(b.parts[0]?.meaning).toContain("ES");
    expect(b.parts[1]?.bits).toEqual([{ hi: 0, lo: 0, name: "w", meaning: "16-bit operation" }]);
    const modrm = b.parts[2]?.bits;
    expect(modrm?.map((x) => [x.hi, x.lo, x.name])).toEqual([
      [7, 6, "mod"],
      [5, 3, "reg"],
      [2, 0, "r/m"],
    ]);
    expect(modrm?.[0]?.meaning).toContain("8-bit displacement");
    expect(modrm?.[2]?.meaning).toBe("memory [DI + displacement]");
    expect(b.parts[3]?.meaning).toContain("-2");
    expect(b.parts[4]?.meaning).toContain("1234h");
  });

  it("describes opcode fields", () => {
    expect(bd([0x74, 0x05]).summary).toBe("Jump if ZF = 1");
    expect(bd([0x74, 0x05]).parts[0]?.bits).toEqual([
      { hi: 3, lo: 0, name: "cond", meaning: "ZF = 1" },
    ]);
    expect(bd([0x01, 0xd8]).parts[0]?.bits?.map((x) => x.name)).toEqual(["d", "w"]);
    expect(bd([0x83, 0xc0, 0xff]).parts[0]?.bits?.map((x) => x.name)).toEqual(["s", "w"]);
    expect(bd([0xd3, 0xe0]).parts[0]?.bits?.map((x) => x.name)).toEqual(["v", "w"]);
    expect(bd([0x43]).parts[0]?.bits?.[0]).toMatchObject({ name: "reg", meaning: "register BX" });
    expect(bd([0xb4, 0x01]).parts[0]?.bits?.[1]).toMatchObject({ meaning: "register AH" });
    expect(bd([0x1e]).parts[0]?.bits?.[0]).toMatchObject({
      name: "sr",
      meaning: "segment register DS",
    });
    expect(bd([0x90]).parts[0]?.bits).toBeUndefined();
  });

  it("uses a distance part for jumps and an address part for far pointers", () => {
    expect(bd([0xeb, 0x01]).parts.map((p) => p.kind)).toEqual(["opcode", "distance"]);
    expect(bd([0xea, 0, 1, 0, 7]).parts.map((p) => [p.kind, p.len])).toEqual([
      ["opcode", 1],
      ["address", 4],
    ]);
    expect(bd([0x8b, 0x1e, 0x34, 0x12]).parts.map((p) => p.kind)).toEqual([
      "opcode",
      "modrm",
      "address",
    ]);
  });

  it("notes REP on a string instruction", () => {
    const b = bd([0xf3, 0xa4]);
    expect(b.summary).toContain("repeated while CX is not 0");
    expect(b.parts[0]?.meaning).toContain("REP");
  });
});

describe("breakdown: addresses", () => {
  it("short jump forward", () => {
    const [a] = bd([0xeb, 0x01]).addresses;
    expect(a).toMatchObject({
      role: "target",
      offset: 0x103,
      segment: 0x700,
      segmentName: "CS",
      linear: 0x7103,
      usesRegisters: false,
    });
    expect(a?.terms).toEqual([
      { label: "Next IP", value: 0x102 },
      { label: "Distance", value: 1 },
    ]);
  });

  it("negative distance and conditional jump", () => {
    const [a] = bd([0x74, 0xf5], { ip: 0x0109 }).addresses;
    expect(a?.offset).toBe(0x100);
    expect(a?.terms[1]?.value).toBe(-11);
    expect(a?.linear).toBe(0x7100);
  });

  it("wraps the target offset in 16 bits", () => {
    const [a] = bd([0xeb, 0x05], { ip: 0xfffe }).addresses;
    expect(a?.offset).toBe(5);
    const [n] = bd([0xe9, 0xff, 0xff], { ip: 0x0000 }).addresses;
    expect(n?.offset).toBe(2);
  });

  it("wraps the linear address in 20 bits", () => {
    const [a] = bd([0xeb, 0x1e], { cs: 0xffff, ip: 0x0000 }).addresses;
    expect(a?.offset).toBe(0x20);
    expect(a?.linear).toBe(0x10);
  });

  it("near call and far jump", () => {
    const [c] = bd([0xe8, 0x10, 0x00]).addresses;
    expect(c).toMatchObject({ role: "target", offset: 0x113, linear: 0x7113 });
    const [f] = bd([0xea, 0x00, 0x01, 0x00, 0x07]).addresses;
    expect(f).toMatchObject({ role: "target", offset: 0x100, segment: 0x700, linear: 0x7100 });
    expect(f?.terms).toEqual([{ label: "Offset in the instruction", value: 0x100 }]);
  });

  it("direct memory operand uses DS or the prefix", () => {
    const regs = { DS: 0x0700, ES: 0x0800 };
    const [a] = bd([0x8b, 0x1e, 0x34, 0x12], { regs }).addresses;
    expect(a).toMatchObject({
      role: "operand",
      offset: 0x1234,
      segment: 0x700,
      segmentName: "DS",
      linear: 0x8234,
      size: 2,
      usesRegisters: true,
    });
    const [e] = bd([0x26, 0x8b, 0x1e, 0x34, 0x12], { regs }).addresses;
    expect(e).toMatchObject({ segmentName: "ES", linear: 0x9234 });
    const [m] = bd([0xa0, 0x18, 0x01], { regs }).addresses;
    expect(m).toMatchObject({ offset: 0x118, size: 1, linear: 0x7118 });
  });

  it("register based operand with displacement", () => {
    const regs = { DS: 0x0700, BX: 0x10, SI: 0x20 };
    const [a] = bd([0x8b, 0x40, 0x04], { regs }).addresses;
    expect(a?.terms).toEqual([
      { label: "BX", value: 0x10 },
      { label: "SI", value: 0x20 },
      { label: "Displacement", value: 4 },
    ]);
    expect(a?.offset).toBe(0x34);
    expect(a?.linear).toBe(0x7034);
  });

  it("negative displacement and 16-bit offset wrap", () => {
    const regs = { ES: 0x0700, DI: 0x0200 };
    const [a] = bd([0x26, 0xc7, 0x45, 0xfe, 0x34, 0x12], { regs }).addresses;
    expect(a?.terms).toEqual([
      { label: "DI", value: 0x200 },
      { label: "Displacement", value: -2 },
    ]);
    expect(a?.offset).toBe(0x1fe);
    expect(a?.linear).toBe(0x71fe);
    const [w] = bd([0x8b, 0x00], { regs: { DS: 0x700, BX: 0xffff, SI: 6 } }).addresses;
    expect(w?.offset).toBe(5);
  });

  it("BP based operands use SS, a prefix has priority", () => {
    const regs = { DS: 0x1000, SS: 0x2000, ES: 0x3000, BP: 0x10, SI: 1 };
    const [a] = bd([0x8b, 0x46, 0xfe], { regs }).addresses;
    expect(a).toMatchObject({ segmentName: "SS", offset: 0x0e, linear: 0x2000 * 16 + 0x0e });
    const [b] = bd([0x8b, 0x02], { regs }).addresses;
    expect(b?.segmentName).toBe("SS");
    const [c] = bd([0x26, 0x8b, 0x46, 0xfe], { regs }).addresses;
    expect(c?.segmentName).toBe("ES");
    const [d] = bd([0x8b, 0x04], { regs }).addresses;
    expect(d?.segmentName).toBe("DS");
  });

  it("CS prefix falls back to the instruction segment", () => {
    const [a] = bd([0x2e, 0x8b, 0x07], { regs: { BX: 0x20 } }).addresses;
    expect(a).toMatchObject({ segmentName: "CS", segment: 0x700, linear: 0x7020 });
  });

  it("has no linear address when register values are unknown", () => {
    const [a] = bd([0x8b, 0x40, 0x04]).addresses;
    expect(a).toMatchObject({ role: "operand", usesRegisters: true, segmentName: "DS" });
    expect(a?.linear).toBeUndefined();
    const [b] = bd([0x8b, 0x40, 0x04], { regs: { DS: 0x700, BX: 1 } }).addresses;
    expect(b?.linear).toBeUndefined();
    const [c] = bd([0x8b, 0x1e, 0x34, 0x12], { regs: { BX: 1 } }).addresses;
    expect(c?.linear).toBeUndefined();
    expect(c?.offset).toBe(0x1234);
  });

  it("JMP and CALL through memory give the pointer address", () => {
    const regs = { DS: 0x0700, BX: 0x40 };
    const [j] = bd([0xff, 0x26, 0x00, 0x02], { regs }).addresses;
    expect(j).toMatchObject({ role: "pointer", offset: 0x200, size: 2, linear: 0x7200 });
    const [c] = bd([0xff, 0x17], { regs }).addresses;
    expect(c).toMatchObject({ role: "pointer", size: 2, offset: 0x40 });
    const [f] = bd([0xff, 0x2f], { regs }).addresses;
    expect(f).toMatchObject({ role: "pointer", size: 4 });
  });

  it("INT gives the vector address", () => {
    const [a] = bd([0xcd, 0x21]).addresses;
    expect(a).toMatchObject({
      role: "vector",
      offset: 0x84,
      segment: 0,
      linear: 0x84,
      size: 4,
      usesRegisters: false,
    });
    expect(a?.terms).toHaveLength(1);
    expect(bd([0xcc]).addresses[0]?.offset).toBe(12);
  });

  it("operand size follows the operand kind", () => {
    const regs = { DS: 0x700, BX: 0 };
    expect(bd([0x8a, 0x07], { regs }).addresses[0]?.size).toBe(1);
    expect(bd([0x8b, 0x07], { regs }).addresses[0]?.size).toBe(2);
    expect(bd([0xc4, 0x07], { regs }).addresses[0]?.size).toBe(4);
  });

  it("has no address for LEA, register operands, register jumps and IN/OUT", () => {
    expect(bd([0x8d, 0x40, 0x04]).addresses).toEqual([]);
    expect(bd([0x8b, 0xc3]).addresses).toEqual([]);
    expect(bd([0xff, 0xe3]).addresses).toEqual([]);
    expect(bd([0xff, 0xd3]).addresses).toEqual([]);
    expect(bd([0xe4, 0x60]).addresses).toEqual([]);
    expect(bd([0xee]).addresses).toEqual([]);
    expect(bd([0x90]).addresses).toEqual([]);
  });

  it("terms add up to the offset before the wrap", () => {
    const regs = { DS: 0x700, BX: 0x10, SI: 0x20 };
    const [a] = bd([0x8b, 0x80, 0x00, 0x01], { regs }).addresses;
    expect((a?.terms.reduce((n, t) => n + t.value, 0) ?? 0) & 0xffff).toBe(a?.offset);
  });
});
