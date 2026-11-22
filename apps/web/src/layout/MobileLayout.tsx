import { useState } from "react";
import { cn } from "@/lib/utils";
import { PANELS } from "@/panels";
import { useLayoutStore } from "@/stores/layoutStore";

/**
 * < 768px fallback: a scrollable tab strip showing one panel at a time.
 * Visited panels stay mounted (hidden) so the editor keeps its state.
 */
export function MobileLayout() {
  const active = useLayoutStore((s) => s.mobilePanel);
  const setActive = useLayoutStore((s) => s.setMobilePanel);
  const [visited, setVisited] = useState<Set<string>>(() => new Set([active]));

  const select = (id: string) => {
    setActive(id);
    setVisited((v) => new Set(v).add(id));
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="mobile-layout">
      <div role="tablist" className="flex shrink-0 gap-1 overflow-x-auto border-b px-1">
        {PANELS.map((p) => (
          <button
            key={p.id}
            type="button"
            role="tab"
            aria-selected={p.id === active}
            onClick={() => select(p.id)}
            className={cn(
              "whitespace-nowrap border-b-2 px-3 py-2 text-sm",
              p.id === active
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground",
            )}
          >
            {p.title}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1">
        {PANELS.filter((p) => visited.has(p.id) || p.id === active).map((p) => (
          <div
            key={p.id}
            role="tabpanel"
            hidden={p.id !== active}
            className="h-full overflow-hidden"
          >
            <p.component />
          </div>
        ))}
      </div>
    </div>
  );
}
