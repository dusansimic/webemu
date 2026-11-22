import type {
  DecodeCtx,
  DecodedInstr,
  Disassembler,
  InstrFlow,
  ReadOnlyBus,
} from "@webemu/emu-core";
import { BRANCHES, MNEMONICS, MODES, OP_LEN, OP_MNEMONIC, OP_MODE } from "./opcodes";

const hex2 = (v: number) => v.toString(16).toUpperCase().padStart(2, "0");
const hex4 = (v: number) => v.toString(16).toUpperCase().padStart(4, "0");

const FLOWS: Record<string, InstrFlow> = {
  JSR: "call",
  RTS: "ret",
  BRK: "int",
  RTI: "iret",
  JMP: "jump",
};

/** NMOS 6502 disassembler: uppercase mnemonics, `$` hex (ca65 style). */
export const disassembler6502: Disassembler = {
  maxInstrBytes: 3,
  decode(bus: ReadOnlyBus, addr: number, ctx?: DecodeCtx): DecodedInstr {
    const op = bus.read8(addr);
    const mi = OP_MNEMONIC[op] as number;
    if (mi < 0) {
      return {
        addr,
        len: 1,
        bytes: Uint8Array.of(op),
        mnemonic: ".BYTE",
        operands: `$${hex2(op)}`,
        text: `.BYTE $${hex2(op)}`,
        flow: "next",
      };
    }
    const mnemonic = MNEMONICS[mi] as string;
    const mode = MODES[OP_MODE[op] as number];
    const len = OP_LEN[op] as number;
    const bytes = bus.readBytes(addr, len);
    const b1 = bytes[1] ?? 0;
    const w = b1 | ((bytes[2] ?? 0) << 8);
    const sym = (a: number) => ctx?.symbolFor?.(a) ?? `$${hex4(a)}`;
    // data operands below $0100 get the ca65 `a:` override so they re-assemble to absolute form
    const dataSym = (a: number) =>
      ctx?.symbolFor?.(a) ?? (a < 0x100 ? `a:$${hex4(a)}` : `$${hex4(a)}`);
    let operands = "";
    let target: number | undefined;
    switch (mode) {
      case "imp":
        // BRK carries a padding (signature) byte; shown only when it is not zero
        if (mnemonic === "BRK" && b1 !== 0) operands = `#$${hex2(b1)}`;
        break;
      case "acc":
        operands = "A";
        break;
      case "imm":
        operands = `#$${hex2(b1)}`;
        break;
      case "zp":
        operands = `$${hex2(b1)}`;
        break;
      case "zpx":
        operands = `$${hex2(b1)},X`;
        break;
      case "zpy":
        operands = `$${hex2(b1)},Y`;
        break;
      case "abs":
        if (mnemonic === "JMP" || mnemonic === "JSR") {
          operands = sym(w);
          target = w;
        } else operands = dataSym(w);
        break;
      case "abx":
        operands = `${dataSym(w)},X`;
        break;
      case "aby":
        operands = `${dataSym(w)},Y`;
        break;
      case "ind":
        operands = `(${sym(w)})`;
        break;
      case "izx":
        operands = `($${hex2(b1)},X)`;
        break;
      case "izy":
        operands = `($${hex2(b1)}),Y`;
        break;
      case "rel":
        target = (addr + 2 + (b1 < 0x80 ? b1 : b1 - 0x100)) & 0xffff;
        operands = sym(target);
        break;
    }
    const flow: InstrFlow = BRANCHES.has(mnemonic) ? "cjump" : (FLOWS[mnemonic] ?? "next");
    const instr: DecodedInstr = {
      addr,
      len,
      bytes,
      mnemonic,
      operands,
      text: operands ? `${mnemonic} ${operands}` : mnemonic,
      flow,
    };
    if (target !== undefined) instr.target = target;
    return instr;
  },
};
