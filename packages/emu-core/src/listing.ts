import type { AssembledProgram } from "./types";

export interface ListingOptions {
  /** Hex digits of the address column. Default: digits of the max address (min 4). */
  addrWidth?: number;
  /** Bytes shown per row before wrapping onto continuation rows. Default 6. */
  bytesPerRow?: number;
}

const hex = (n: number, w: number) => n.toString(16).toUpperCase().padStart(w, "0");

/** Plain-text assembly listing (CRLF line endings) with a symbol table appendix. */
export function formatListing(program: AssembledProgram, opts: ListingOptions = {}): string {
  const bytesPerRow = Math.max(1, opts.bytesPerRow ?? 6);
  let maxAddr = 0;
  for (const l of program.listing) {
    if (l.addr !== undefined) maxAddr = Math.max(maxAddr, l.addr + l.bytes.length);
  }
  const addrWidth = opts.addrWidth ?? Math.max(4, maxAddr.toString(16).length);
  const multiFile = new Set(program.listing.map((l) => l.file)).size > 1;
  const lineCol = (l: { file: string; line: number }) =>
    multiFile ? `${l.file}:${l.line}` : String(l.line);
  const lineWidth = Math.max(4, ...program.listing.map((l) => lineCol(l).length));
  const hexWidth = bytesPerRow * 3 - 1;

  const out: string[] = [];
  out.push(`; webemu listing — ${program.arch}, ${program.dialect}, ${program.format}`);
  out.push(
    `${"LINE".padStart(lineWidth)} ${"ADDR".padEnd(addrWidth)} ${"HEX".padEnd(hexWidth)} SOURCE`,
  );

  for (const l of program.listing) {
    const addr = l.addr === undefined ? " ".repeat(addrWidth) : hex(l.addr, addrWidth);
    const first = [...l.bytes.subarray(0, bytesPerRow)].map((b) => hex(b, 2)).join(" ");
    out.push(
      `${lineCol(l).padStart(lineWidth)} ${addr} ${first.padEnd(hexWidth)} ${l.text}`.trimEnd(),
    );
    for (let i = bytesPerRow; i < l.bytes.length; i += bytesPerRow) {
      const chunk = [...l.bytes.subarray(i, i + bytesPerRow)].map((b) => hex(b, 2)).join(" ");
      const a = l.addr === undefined ? " ".repeat(addrWidth) : hex(l.addr + i, addrWidth);
      out.push(`${" ".repeat(lineWidth)} ${a} ${chunk}`.trimEnd());
    }
  }

  out.push("", "; Symbols");
  const syms = [...program.symbols].sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
  const nameWidth = Math.max(4, ...syms.map((s) => s.name.length));
  for (const s of syms) {
    const value =
      s.addr !== undefined
        ? hex(s.addr, addrWidth)
        : s.value !== undefined
          ? s.value.toString(16).toUpperCase()
          : "";
    out.push(`${s.name.padEnd(nameWidth)} ${value.padEnd(addrWidth)} ${s.kind}`.trimEnd());
  }
  return `${out.join("\r\n")}\r\n`;
}
