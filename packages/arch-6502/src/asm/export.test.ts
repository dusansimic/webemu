import { flatImage } from "@webemu/emu-core";
import { describe, expect, it } from "vitest";
import { asm } from "../test-utils";
import { ca65LiteDialect } from "./dialect";

describe("6502 exportBinary", () => {
  const prog = asm(".org $0801\nstart: lda #1\n rts\n.org $0810\n.byte 9\n");
  const arts = ca65LiteDialect.exportBinary?.(prog) ?? [];

  it("offers bin and prg", () => {
    expect(arts.map((a) => a.ext)).toEqual(["bin", "prg"]);
  });

  it("PRG = load address (LE) + flat image", () => {
    const { base, bytes } = flatImage(prog);
    const prg = arts.find((a) => a.ext === "prg")?.bytes as Uint8Array;
    expect(base).toBe(0x0801);
    expect([prg[0], prg[1]]).toEqual([0x01, 0x08]);
    expect([...prg.subarray(2)]).toEqual([...bytes]);
    expect([...(arts[0]?.bytes ?? [])]).toEqual([...bytes]);
  });

  it("returns nothing on errors", () => {
    expect(ca65LiteDialect.exportBinary?.(asm("bogus_op 1\n"))).toEqual([]);
  });
});
