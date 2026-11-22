import { create } from "zustand";

export type InspectorTarget =
  | { kind: "register"; id: string }
  | { kind: "memory"; addr: number; bits: 8 | 16 | 32 | 64 };

export interface InspectorState {
  target: InspectorTarget | null;
  /** Point the Register Inspector at a register or a memory word. */
  setTarget(target: InspectorTarget | null): void;
}

export const useInspectorStore = create<InspectorState>()((set) => ({
  target: null,
  setTarget: (target) => set({ target }),
}));
