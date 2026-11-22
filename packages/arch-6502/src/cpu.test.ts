import { BasicBus, FlatMemory } from "@webemu/emu-core";
import { describe, expect, it } from "vitest";
import { Cpu6502, FLAG_B, FLAG_C, FLAG_I, FLAG_N, FLAG_U, FLAG_V, FLAG_Z } from "./cpu";

function rig(code: number[], at = 0x0200, opts?: ConstructorParameters<typeof Cpu6502>[1]) {
  const mem = new FlatMemory(0x10000);
  const bus = new BasicBus(mem, { endianness: "little", addressBits: 16 });
  mem.writeRange(at, Uint8Array.from(code));
  const cpu = new Cpu6502(bus, opts);
  cpu.pcv = at;
  return { mem, bus, cpu };
}

describe("cpu basics", () => {
  it("resets from the vector at $FFFC with SP=$FD and I set", () => {
    const mem = new FlatMemory(0x10000);
    mem.data[0xfffc] = 0x34;
    mem.data[0xfffd] = 0x12;
    const cpu = new Cpu6502(new BasicBus(mem, { endianness: "little", addressBits: 16 }));
    expect(cpu.pc()).toBe(0x1234);
    expect(cpu.getReg("SP")).toBe(0xfdn);
    expect(cpu.p).toBe(FLAG_I | FLAG_U);
  });

  it("masks register writes", () => {
    const { cpu } = rig([]);
    cpu.setReg("A", 0x1ffn);
    cpu.setReg("PC", 0x12345n);
    cpu.setReg("P", 0xffn);
    expect(cpu.getReg("A")).toBe(0xffn);
    expect(cpu.getReg("PC")).toBe(0x2345n);
    expect(cpu.getReg("P")).toBe(0xefn); // B is never stored
    expect(() => cpu.getReg("Q")).toThrow();
  });

  it("round-trips the register blob", () => {
    const { cpu } = rig([]);
    cpu.a = 1;
    cpu.x = 2;
    cpu.y = 3;
    cpu.sp = 4;
    cpu.pcv = 0xabcd;
    cpu.p = 0xa5 | FLAG_U;
    cpu.irqLine = true;
    cpu.nmiPending = true;
    const blob = cpu.saveRegs();
    const into = new Uint8Array(12);
    cpu.saveRegsInto(into, 2);
    expect([...into.subarray(2, 10)]).toEqual([...blob]);
    cpu.reset();
    cpu.loadRegs(blob);
    expect([...cpu.saveRegs()]).toEqual([...blob]);
  });

  it("faults on undocumented opcodes by default and can treat them as NOP", () => {
    expect(rig([0x02]).cpu.step()).toMatchObject({ kind: "fault" });
    const { cpu } = rig([0x02, 0xea], 0x200, { illegal: "nop" });
    expect(cpu.step()).toEqual({ kind: "ok" });
    expect(cpu.pc()).toBe(0x201);
  });

  it("counts cycles", () => {
    const { cpu } = rig([0xa9, 0x01, 0x8d, 0x00, 0x03, 0xea]);
    cpu.cycles = 0;
    cpu.step();
    cpu.step();
    cpu.step();
    expect(cpu.cycles).toBe(2 + 4 + 2);
  });
});

describe("JMP indirect page-wrap bug", () => {
  it("reads the high byte from the start of the same page", () => {
    const { cpu, mem } = rig([0x6c, 0xff, 0x10]);
    mem.data[0x10ff] = 0x34;
    mem.data[0x1100] = 0x99; // would be the high byte on a 65C02
    mem.data[0x1000] = 0x12;
    cpu.step();
    expect(cpu.pc()).toBe(0x1234);
  });
});

describe("decimal mode", () => {
  const run = (code: number[], a: number, p = 0) => {
    const { cpu } = rig(code);
    cpu.a = a;
    cpu.p = FLAG_U | p;
    cpu.step();
    return cpu;
  };
  const D = 0x08;

  it("adds BCD with carry", () => {
    expect(run([0x69, 0x01], 0x19, D).a).toBe(0x20);
    const c = run([0x69, 0x01], 0x99, D);
    expect(c.a).toBe(0x00);
    expect(c.p & FLAG_C).toBe(FLAG_C);
    expect(run([0x69, 0x00], 0x58, D | FLAG_C).a).toBe(0x59);
  });

  it("subtracts BCD with borrow", () => {
    expect(run([0xe9, 0x01], 0x20, D | FLAG_C).a).toBe(0x19);
    const c = run([0xe9, 0x01], 0x00, D | FLAG_C);
    expect(c.a).toBe(0x99);
    expect(c.p & FLAG_C).toBe(0);
  });

  it("derives Z from the binary result on NMOS (0x99+0x01 leaves Z clear)", () => {
    expect(run([0x69, 0x01], 0x99, D).p & FLAG_Z).toBe(0);
  });

  it("adds in binary when D is clear and sets V on signed overflow", () => {
    const c = run([0x69, 0x50], 0x50);
    expect(c.a).toBe(0xa0);
    expect(c.p & (FLAG_V | FLAG_N)).toBe(FLAG_V | FLAG_N);
  });
});

describe("stack, BRK, RTI, interrupts", () => {
  it("JSR/RTS use page 1 and return after the call", () => {
    const { cpu, mem } = rig([0x20, 0x00, 0x03]);
    mem.data[0x300] = 0x60;
    cpu.sp = 0xff;
    cpu.step();
    expect(cpu.pc()).toBe(0x300);
    expect(cpu.sp).toBe(0xfd);
    expect(mem.data[0x1ff]).toBe(0x02); // high byte of $0202 (address of the last JSR byte)
    expect(mem.data[0x1fe]).toBe(0x02);
    cpu.step();
    expect(cpu.pc()).toBe(0x203);
    expect(cpu.sp).toBe(0xff);
  });

  it("BRK pushes pc+2 and P with B, sets I, jumps via $FFFE; RTI returns", () => {
    const { cpu, mem } = rig([0x00, 0xaa, 0xea]);
    mem.data[0xfffe] = 0x00;
    mem.data[0xffff] = 0x04;
    mem.data[0x400] = 0x40; // RTI
    cpu.sp = 0xff;
    cpu.p = FLAG_U | FLAG_C;
    cpu.step();
    expect(cpu.pc()).toBe(0x400);
    expect(cpu.p & FLAG_I).toBe(FLAG_I);
    expect(mem.data[0x1ff]).toBe(0x02);
    expect(mem.data[0x1fe]).toBe(0x02);
    expect(mem.data[0x1fd]).toBe(FLAG_U | FLAG_B | FLAG_C);
    cpu.step();
    expect(cpu.pc()).toBe(0x202);
    expect(cpu.p).toBe(FLAG_U | FLAG_C);
    expect(cpu.sp).toBe(0xff);
  });

  it("takes an IRQ only while I is clear, pushing P without B", () => {
    const { cpu, mem } = rig([0xea, 0xea]);
    mem.data[0xfffe] = 0x00;
    mem.data[0xffff] = 0x05;
    cpu.sp = 0xff;
    cpu.p = FLAG_U | FLAG_I;
    cpu.setIrq(true);
    cpu.step(); // masked: runs the NOP
    expect(cpu.pc()).toBe(0x201);
    cpu.p = FLAG_U;
    cpu.step();
    expect(cpu.pc()).toBe(0x500);
    expect(mem.data[0x1ff]).toBe(0x02);
    expect(mem.data[0x1fe]).toBe(0x01);
    expect((mem.data[0x1fd] as number) & FLAG_B).toBe(0);
    expect(cpu.p & FLAG_I).toBe(FLAG_I);
  });

  it("takes an NMI regardless of I, once", () => {
    const { cpu, mem } = rig([0xea, 0xea]);
    mem.data[0xfffa] = 0x00;
    mem.data[0xfffb] = 0x06;
    mem.data[0x600] = 0x40;
    cpu.sp = 0xff;
    cpu.p = FLAG_U | FLAG_I;
    cpu.nmi();
    cpu.step();
    expect(cpu.pc()).toBe(0x600);
    cpu.step(); // RTI
    expect(cpu.pc()).toBe(0x200);
    cpu.step();
    expect(cpu.pc()).toBe(0x201);
  });
});

describe("fast-path flow hooks", () => {
  it("reports flow and length of the last step, consume-once", () => {
    const { cpu, mem } = rig([0x20, 0x00, 0x03, 0xd0, 0x00, 0x4c, 0x00, 0x02, 0xea]);
    mem.data[0x300] = 0x60;
    cpu.step(); // JSR
    expect(cpu.lastFlow()).toBe("call");
    expect(cpu.lastLen()).toBe(3);
    expect(cpu.lastFlow()).toBe("next");
    cpu.step(); // RTS
    expect(cpu.lastFlow()).toBe("ret");
    cpu.step(); // BNE
    expect(cpu.lastFlow()).toBe("cjump");
    cpu.step(); // JMP
    expect(cpu.lastFlow()).toBe("jump");
  });

  it("flags BRK (len 2) and hardware interrupts (len 0) as int, RTI as iret", () => {
    const { cpu, mem } = rig([0x00, 0x00]);
    mem.data[0xfffe] = 0x00;
    mem.data[0xffff] = 0x04;
    mem.data[0x400] = 0x40;
    cpu.step();
    expect(cpu.lastFlow()).toBe("int");
    expect(cpu.lastLen()).toBe(2);
    cpu.step();
    expect(cpu.lastFlow()).toBe("iret");
    cpu.nmi();
    cpu.step();
    expect(cpu.lastFlow()).toBe("int");
    expect(cpu.lastLen()).toBe(0);
  });
});
