import { Plus, X } from "lucide-react";
import { useState } from "react";
import { InlineValue } from "@/components/InlineValue";
import { CodeEditor } from "@/editor/CodeEditor";
import { cn } from "@/lib/utils";
import { useEditorStore } from "@/stores/editorStore";
import { useProjectStore } from "@/stores/projectStore";

function FileTabs() {
  const files = useProjectStore((s) => s.files);
  const entry = useProjectStore((s) => s.entry);
  const addFile = useProjectStore((s) => s.addFile);
  const renameFile = useProjectStore((s) => s.renameFile);
  const deleteFile = useProjectStore((s) => s.deleteFile);
  const activeStored = useEditorStore((s) => s.activeFile);
  const setActive = useEditorStore((s) => s.setActiveFile);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  const active = activeStored in files ? activeStored : entry;

  return (
    <div
      className="flex shrink-0 items-center gap-0.5 overflow-x-auto border-b px-1 text-sm"
      data-testid="file-tabs"
    >
      {Object.keys(files).map((path) => (
        <div
          key={path}
          className={cn(
            "group flex items-center gap-1 rounded-t-md border-b-2 px-2 py-1",
            path === active
              ? "border-primary bg-accent/50"
              : "border-transparent text-muted-foreground",
          )}
        >
          {path === active ? (
            <InlineValue
              display={path}
              title={
                path === entry ? "Entry file (double-click to rename)" : "Double-click to rename"
              }
              onCommit={(t) => {
                if (t === path) return undefined;
                if (!renameFile(path, t.trim())) return "invalid or duplicate name";
                setActive(t.trim());
                return undefined;
              }}
              className="font-sans"
            />
          ) : (
            <button type="button" onClick={() => setActive(path)}>
              {path}
            </button>
          )}
          {path === entry && <span className="text-[10px] text-muted-foreground">entry</span>}
          {path !== entry && (
            <button
              type="button"
              aria-label={`Delete ${path}`}
              className="opacity-0 group-hover:opacity-100"
              onClick={() => {
                if (window.confirm(`Delete ${path}?`) && deleteFile(path)) setActive(entry);
              }}
            >
              <X className="size-3" />
            </button>
          )}
        </div>
      ))}
      {adding ? (
        <input
          // biome-ignore lint/a11y/noAutofocus: opened on demand
          autoFocus
          value={draft}
          placeholder="file name"
          className="w-28 rounded-sm border bg-background px-1 text-sm outline-none"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            setAdding(false);
            setDraft("");
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") setAdding(false);
            if (e.key === "Enter") {
              const name = draft.trim();
              if (name && addFile(name)) {
                setActive(name);
                setAdding(false);
                setDraft("");
              }
            }
          }}
        />
      ) : (
        <button
          type="button"
          aria-label="Add file"
          title="Add file (e.g. an include)"
          className="rounded p-1 text-muted-foreground hover:bg-accent"
          onClick={() => setAdding(true)}
        >
          <Plus className="size-3.5" />
        </button>
      )}
    </div>
  );
}

export function EditorPanel() {
  return (
    <div className="flex h-full flex-col" data-testid="editor-panel">
      <FileTabs />
      <div className="min-h-0 flex-1">
        <CodeEditor />
      </div>
    </div>
  );
}
