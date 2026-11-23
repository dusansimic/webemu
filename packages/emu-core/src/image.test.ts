import { describe, expect, it } from "vitest";
import { flatImage } from "./image";

describe("flatImage", () => {
  it("returns an empty image for no chunks", () => {
    expect(flatImage({ chunks: [] })).toEqual({ base: 0, bytes: new Uint8Array(0) });
  });

  it("zero-fills gaps between chunks", () => {
    const r = flatImage({
      chunks: [
        { loadAddr: 0x108, bytes: Uint8Array.of(3, 4) },
        { loadAddr: 0x100, bytes: Uint8Array.of(1, 2) },
      ],
    });
    expect(r.base).toBe(0x100);
    expect([...r.bytes]).toEqual([1, 2, 0, 0, 0, 0, 0, 0, 3, 4]);
  });
});
