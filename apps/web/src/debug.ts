import { useEditorStore } from "@/stores/editorStore";
import { useLayoutStore } from "@/stores/layoutStore";
import { useProjectStore } from "@/stores/projectStore";
import { useSessionStore } from "@/stores/sessionStore";

/**
 * `window.__webemu`: live store handles for E2E tests and console poking.
 * Only installed in dev / test builds (see `main.tsx`), never in production.
 */
export function exposeDebugHandle(): void {
  (window as unknown as { __webemu: unknown }).__webemu = {
    session: useSessionStore,
    project: useProjectStore,
    editor: useEditorStore,
    layout: useLayoutStore,
  };
}
