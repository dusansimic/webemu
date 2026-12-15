import { type DockviewApi, DockviewReact, type DockviewReadyEvent } from "dockview-react";
import "dockview-react/dist/styles/dockview.css";
import { type ComponentType, useEffect, useMemo, useRef } from "react";
import { useResolvedTheme } from "@/lib/useTheme";
import { PANELS } from "@/panels";
import { loadLayoutJson, saveLayoutJson, useLayoutStore } from "@/stores/layoutStore";
import { addMissingPanels, buildDefaultLayout, layoutIsCompatible } from "./defaultLayout";

function frame(Panel: ComponentType) {
  function Framed() {
    return (
      <div className="h-full w-full overflow-hidden bg-background text-foreground">
        <Panel />
      </div>
    );
  }
  return Framed;
}

/** Dockview shell. Panel components come from the registry in `@/panels`. */
export function DockLayout() {
  const resolved = useResolvedTheme();
  const apiRef = useRef<DockviewApi | null>(null);
  const resetNonce = useLayoutStore((s) => s.resetNonce);
  const lastReset = useRef(resetNonce);
  const components = useMemo(
    () => Object.fromEntries(PANELS.map((p) => [p.id, frame(p.component)])),
    [],
  );

  const onReady = ({ api }: DockviewReadyEvent) => {
    apiRef.current = api;
    useLayoutStore.getState().setDockApi(api);
    const saved = loadLayoutJson();
    let restored = false;
    if (saved && layoutIsCompatible(saved)) {
      try {
        api.fromJSON(saved as Parameters<DockviewApi["fromJSON"]>[0]);
        addMissingPanels(api);
        restored = true;
      } catch {
        api.clear();
      }
    }
    if (!restored) buildDefaultLayout(api);
    let timer: ReturnType<typeof setTimeout> | undefined;
    api.onDidLayoutChange(() => {
      clearTimeout(timer);
      timer = setTimeout(() => saveLayoutJson(api.toJSON()), 300);
    });
  };

  // StrictMode runs this cleanup once right after the first mount, after `onReady` has set the
  // api. Set it again on every mount, or `openPanel` would act as on mobile.
  useEffect(() => {
    if (apiRef.current) useLayoutStore.getState().setDockApi(apiRef.current);
    return () => useLayoutStore.getState().setDockApi(null);
  }, []);

  useEffect(() => {
    if (resetNonce === lastReset.current) return;
    lastReset.current = resetNonce;
    const api = apiRef.current;
    if (!api) return;
    api.clear();
    buildDefaultLayout(api);
  }, [resetNonce]);

  return (
    // `isolate` confines dockview's internal z-indexes (sash z-99, DnD 9999)
    // so Radix portals (z-50) stay on top.
    <div className="isolate min-h-0 flex-1">
      <DockviewReact
        className={`dockview-theme-${resolved} dockview-theme-webemu`}
        components={components}
        onReady={onReady}
      />
    </div>
  );
}
