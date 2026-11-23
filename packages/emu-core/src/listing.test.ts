import { describe, expect, it } from "vitest";
import { formatListing } from "./listing";
import type { AssembledProgram, ListingLine } from "./types";

const prog = (
  listing: ListingLine[],
  symbols: AssembledProgram["symbols"] = [],
): AssembledProgram => ({
  arch: "toy",
  dialect: "d",
  format: "bin",
  chunks: [],
  entry: { pc: 0 },
  sourceMap: [],
  symbols,
  listing,
  diagnostics: [],
});

const L = (line: number, text: string, addr?: number, bytes: number[] = [], file = "main.asm") => ({
  addr,
  bytes: Uint8Array.from(bytes),
  file,
  line,
  text,
});

describe("formatListing", () => {
  it("renders header, rows, symbols, CRLF and trailing newline", () => {
    const out = formatListing(
      prog(
        [L(1, "; hi"), L(2, "start: nop", 0x100, [0x90]), L(3, "mov ax, 1", 0x101, [0xb8, 1, 0])],
        [
          {
            name: "start",
            kind: "label",
            addr: 0x100,
            elemBytes: 1,
            count: 1,
            file: "main.asm",
            line: 2,
          },
          {
            name: "a",
            kind: "const",
            value: 255n,
            elemBytes: 1,
            count: 1,
            file: "main.asm",
            line: 1,
          },
        ],
      ),
    );
    expect(out.endsWith("\r\n")).toBe(true);
    expect(out.replace(/\r\n/g, "\n")).toMatchInlineSnapshot(`
      "; webemu listing — toy, d, bin
      LINE ADDR HEX               SOURCE
         1                        ; hi
         2 0100 90                start: nop
         3 0101 B8 01 00          mov ax, 1

      ; Symbols
      a     FF   const
      start 0100 label
      "
    `);
  });

  it("wraps long byte runs onto continuation rows", () => {
    const out = formatListing(prog([L(1, "db 1..8", 0, [1, 2, 3, 4, 5, 6, 7, 8])]), {
      bytesPerRow: 4,
    }).split("\r\n");
    expect(out[2]).toBe("   1 0000 01 02 03 04 db 1..8");
    expect(out[3]).toBe("     0004 05 06 07 08");
  });

  it("prefixes the file only when the listing spans several files", () => {
    const single = formatListing(prog([L(1, "nop", 0, [0x90])]));
    expect(single).not.toContain("main.asm");
    const multi = formatListing(prog([L(1, "nop", 0, [0x90]), L(1, "rts", 1, [0x60], "lib.asm")]));
    expect(multi).toContain("main.asm:1");
    expect(multi).toContain("lib.asm:1");
  });

  it("widens the address column for large addresses", () => {
    expect(formatListing(prog([L(1, "nop", 0xf0000, [0x90])]))).toContain("F0000 90");
  });
});
