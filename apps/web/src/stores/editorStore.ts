import { create } from "zustand";

export interface JumpRequest {
  file: string;
  line: number;
  col: number;
  /** Increments per request so repeated jumps to the same spot still fire. */
  nonce: number;
}

export interface EditorState {
  activeFile: string;
  jump: JumpRequest | null;
  /** Editor cursor line (1-based); updated by the editor and by `jumpTo`. */
  cursor: { file: string; line: number } | null;
  setCursor(cursor: { file: string; line: number } | null): void;
  setActiveFile(file: string): void;
  /** Ask the editor to open `file` and put the cursor at line (1-based) / col (0-based). */
  jumpTo(file: string, line: number, col?: number): void;
}

export const useEditorStore = create<EditorState>()((set, get) => ({
  activeFile: "",
  jump: null,
  cursor: null,
  setCursor: (cursor) => {
    const c = get().cursor;
    if (c?.file === cursor?.file && c?.line === cursor?.line) return;
    set({ cursor });
  },
  setActiveFile: (file) => set({ activeFile: file }),
  jumpTo(file, line, col = 0) {
    set({
      activeFile: file,
      cursor: { file, line },
      jump: { file, line, col, nonce: (get().jump?.nonce ?? 0) + 1 },
    });
  },
}));
