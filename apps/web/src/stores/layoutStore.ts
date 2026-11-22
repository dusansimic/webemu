import type { DockviewApi } from "dockview-react";
import { create } from "zustand";
import { readStorage, removeStorage, writeStorage } from "@/lib/storage";

const KEY = "webemu.layout.v2";
/** Stale layout keys from earlier versions; dropped once on load. */
const OLD_KEYS = ["webemu.layout.v1"];

export function loadLayoutJson(): unknown {
  for (const k of OLD_KEYS) removeStorage(k);
  const raw = readStorage(KEY);
  if (!raw) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

export function saveLayoutJson(json: unknown): void {
  try {
    writeStorage(KEY, JSON.stringify(json));
  } catch {
    // ignore
  }
}

export function clearLayoutJson(): void {
  removeStorage(KEY);
}

export interface LayoutState {
  /** Bumped by "Reset layout"; DockLayout rebuilds the default layout on change. */
  resetNonce: number;
  /** Active panel id in the mobile (< 768px) tab strip. */
  mobilePanel: string;
  /** Live dockview API (set by DockLayout; null on mobile). */
  dockApi: DockviewApi | null;
  setDockApi(api: DockviewApi | null): void;
  /** Show a panel: focus it if open, otherwise re-add it (tabs can be closed). */
  openPanel(id: string, title: string): void;
  resetLayout(): void;
  setMobilePanel(id: string): void;
}

export const useLayoutStore = create<LayoutState>()((set) => ({
  resetNonce: 0,
  mobilePanel: "editor",
  dockApi: null,
  setDockApi: (dockApi) => set({ dockApi }),
  openPanel(id, title) {
    const api = useLayoutStore.getState().dockApi;
    if (!api) {
      set({ mobilePanel: id });
      return;
    }
    const existing = api.getPanel(id);
    if (existing) existing.api.setActive();
    else
      api.addPanel({
        id,
        component: id,
        title,
        position: { referencePanel: "editor", direction: "below" },
      });
  },
  resetLayout() {
    clearLayoutJson();
    set((s) => ({ resetNonce: s.resetNonce + 1 }));
  },
  setMobilePanel: (id) => set({ mobilePanel: id }),
}));
