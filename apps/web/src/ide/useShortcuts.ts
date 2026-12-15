import { useEffect } from "react";
import { computeControls } from "@/lib/controls";
import { useInstructionStore } from "@/stores/instructionStore";
import { useSessionStore } from "@/stores/sessionStore";

/** Global IDE keyboard shortcuts (F5/F7/F8/F9/F10, Shift+F11, Ctrl+Shift+F5). */
export function useShortcuts(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = useSessionStore.getState();
      const base = computeControls({
        loaded: !!s.program,
        stale: s.stale,
        assembling: s.assembling,
        status: s.status,
        canStepBack: s.snapshot?.canStepBack ?? false,
      });
      // The instruction dialog shows frozen values: while it is open the keys do nothing
      // (they are still taken, so F5 does not reload the page).
      const c = useInstructionStore.getState().request
        ? {
            ...base,
            assemble: false,
            stepInto: false,
            stepOver: false,
            stepOut: false,
            stepBack: false,
            run: false,
            pause: false,
            reset: false,
          }
        : base;
      let handled = true;
      if (e.key === "F5" && e.shiftKey && e.ctrlKey) {
        if (c.reset) void s.reset();
      } else if (e.key === "F5" && !e.ctrlKey && !e.altKey) {
        if (c.primary === "assemble" ? c.assemble : c.run) {
          void (c.primary === "assemble" ? s.assembleAndLoad() : s.run());
        }
      } else if (e.key === "F7") {
        if (c.stepBack) void s.stepBack();
      } else if (e.key === "F8") {
        if (c.stepInto) void s.step("into");
      } else if (e.key === "F9") {
        if (c.pause) void s.pause();
        else if (c.run) void s.run();
      } else if (e.key === "F10") {
        if (c.stepOver) void s.step("over");
      } else if (e.key === "F11" && e.shiftKey) {
        if (c.stepOut) void s.step("out");
      } else {
        handled = false;
      }
      if (handled) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
