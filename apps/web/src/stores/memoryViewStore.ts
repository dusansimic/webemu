import { create } from "zustand";
import { useLayoutStore } from "./layoutStore";

export interface MemoryViewRequest {
  id: number;
  addr: number;
  size: number;
}

export interface MemoryViewState {
  /** Pending request. The Memory panel clears it as soon as it has used it. */
  request: MemoryViewRequest | null;
  /** Open the Memory panel and select `size` bytes from `addr`. */
  show(addr: number, size: number): void;
  /** Clear a request (only if it is still this one). */
  clear(id: number): void;
}

let nextId = 0;

export const useMemoryViewStore = create<MemoryViewState>()((set, get) => ({
  request: null,
  show(addr, size) {
    set({ request: { id: ++nextId, addr, size: Math.max(1, size) } });
    useLayoutStore.getState().openPanel("memory", "Memory");
  },
  clear(id) {
    if (get().request?.id === id) set({ request: null });
  },
}));
