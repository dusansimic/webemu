import type { MemoryWindowData } from "@webemu/workers";
import { useMemo, useRef } from "react";
import { useSessionStore } from "@/stores/sessionStore";

/** Byte at `addr` in the window list, or undefined when no window covers it. */
function byteIn(wins: MemoryWindowData[], addr: number): number | undefined {
  for (const w of wins) {
    const i = addr - w.addr;
    if (i >= 0 && i < w.bytes.length) return w.bytes[i];
  }
  return undefined;
}

/**
 * Tracks watched memory windows across steps: returns a predicate telling whether any byte of
 * `[addr, addr+len)` differs from its value before the most recent state change (`steps`).
 */
export function useChangedSince(
  ids: string[],
  steps: number | undefined,
): (addr: number, len: number) => boolean {
  const memory = useSessionStore((s) => s.memory);
  const state = useRef<{ steps?: number; cur: MemoryWindowData[]; prev: MemoryWindowData[] }>({
    cur: [],
    prev: [],
  });
  const key = ids.join("|");
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for `ids`
  return useMemo(() => {
    const cur = ids.map((id) => memory[id]).filter((w): w is MemoryWindowData => !!w);
    const st = state.current;
    state.current =
      st.steps !== steps ? { steps, prev: st.cur, cur } : { steps, prev: st.prev, cur };
    const { prev, cur: now } = state.current;
    return (addr, len) => {
      for (let a = addr; a < addr + len; a++) {
        const p = byteIn(prev, a);
        const c = byteIn(now, a);
        if (p !== undefined && c !== undefined && p !== c) return true;
      }
      return false;
    };
  }, [memory, steps, key]);
}
