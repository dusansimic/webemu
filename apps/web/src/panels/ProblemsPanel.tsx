import type { Diagnostic } from "@webemu/emu-core";
import { AlertCircle, AlertTriangle, Info } from "lucide-react";
import { useMemo } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { useEditorStore } from "@/stores/editorStore";
import { useSessionStore } from "@/stores/sessionStore";

const ICON = { error: AlertCircle, warning: AlertTriangle, info: Info } as const;
const COLOR = {
  error: "text-red-600 dark:text-red-400",
  warning: "text-amber-700 dark:text-amber-400",
  info: "text-sky-700 dark:text-sky-400",
} as const;

function sortDiags(ds: Diagnostic[]): Diagnostic[] {
  return [...ds].sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.col - b.col);
}

/** Console lines a machine exposes through `views.console.lines` (strings or `{text}`). */
export function consoleViewLines(views: Record<string, unknown>): string[] {
  const c = views.console as { lines?: unknown } | undefined;
  if (!c || !Array.isArray(c.lines)) return [];
  return c.lines.map((l) =>
    typeof l === "string" ? l : String((l as { text?: unknown } | null)?.text ?? l),
  );
}

export function ProblemsPanel() {
  const diagnostics = useSessionStore((s) => s.diagnostics);
  const views = useSessionStore((s) => s.views);
  const log = useSessionStore((s) => s.log);
  const jumpTo = useEditorStore((s) => s.jumpTo);
  const sorted = useMemo(() => sortDiags(diagnostics), [diagnostics]);
  const lines = useMemo(() => consoleViewLines(views), [views]);

  return (
    <Tabs defaultValue="problems" className="h-full gap-0" data-testid="problems-panel">
      <TabsList variant="line" className="shrink-0 px-2">
        <TabsTrigger value="problems">Problems ({sorted.length})</TabsTrigger>
        <TabsTrigger value="console">Console</TabsTrigger>
      </TabsList>
      <TabsContent value="problems" className="min-h-0 overflow-auto">
        {sorted.length === 0 ? (
          <div className="p-3 text-sm text-muted-foreground">No problems.</div>
        ) : (
          <ul>
            {sorted.map((d) => {
              const Icon = ICON[d.severity];
              return (
                <li key={`${d.file}:${d.line}:${d.col}:${d.message}`}>
                  <button
                    type="button"
                    onClick={() => jumpTo(d.file, d.line, d.col)}
                    className="flex w-full items-start gap-2 px-3 py-1 text-left text-sm hover:bg-accent"
                  >
                    <Icon className={cn("mt-0.5 size-4 shrink-0", COLOR[d.severity])} />
                    <span className="flex-1">{d.message}</span>
                    <span className="shrink-0 font-mono text-xs text-muted-foreground">
                      {d.file}:{d.line}:{d.col + 1}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </TabsContent>
      <TabsContent value="console" className="min-h-0 overflow-auto font-mono text-xs">
        {lines.length === 0 && log.length === 0 ? (
          <div className="p-3 text-sm text-muted-foreground">Nothing yet.</div>
        ) : (
          <div className="p-2">
            {lines.map((l, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: append-only output lines
              <div key={`o${i}`} className="whitespace-pre-wrap">
                {l}
              </div>
            ))}
            {log.map((e) => (
              <div
                key={e.id}
                className={cn(
                  "whitespace-pre-wrap",
                  e.level === "error" && "text-red-600 dark:text-red-400",
                  e.level === "warn" && "text-amber-700 dark:text-amber-400",
                  e.level === "info" && "text-muted-foreground",
                )}
              >
                {e.message}
              </div>
            ))}
          </div>
        )}
      </TabsContent>
    </Tabs>
  );
}
