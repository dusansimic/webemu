import { formatDistanceToNow } from "date-fns";
import { BookOpen, FileArchive, FolderOpen, Pencil, Plus, Trash2, Upload, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { SettingsDialog } from "@/ide/SettingsDialog";
import { ThemeToggle } from "@/ide/ThemeToggle";
import { archById, availableArchs, defaultArchId } from "@/lib/arch";
import { downloadBytes, sanitizeFileName, zipProject } from "@/lib/download";
import { type SampleDef, sampleArchIds, samplesFor } from "@/lib/samples";
import { readStorage, writeStorage } from "@/lib/storage";
import type { ProjectRecord } from "@/persistence/types";
import { useProjectsStore } from "@/stores/projectsStore";
import { NewProjectDialog } from "./projects/NewProjectDialog";

const WELCOMED_KEY = "webemu.welcomed.v1";
const WELCOME_DISMISSED_KEY = "webemu.welcome.dismissed.v1";
let autoCreating = false;

const SHORTCUTS: [string, string][] = [
  ["F5", "Assemble & load / run"],
  ["F8", "Step into"],
  ["F10", "Step over"],
  ["Shift+F11", "Step out"],
  ["F7", "Step back"],
  ["F9", "Run / pause"],
];

function WelcomeCard({ onDismiss }: { onDismiss: () => void }) {
  return (
    <section className="relative rounded-lg border bg-card p-4 text-sm" data-testid="welcome-card">
      <Button
        size="icon-sm"
        variant="ghost"
        className="absolute right-2 top-2"
        aria-label="Dismiss welcome"
        onClick={onDismiss}
      >
        <X />
      </Button>
      <h2 className="font-medium">Welcome to webemu</h2>
      <p className="mt-1 text-muted-foreground">
        A “hello” project was created for you. Open it, press F5 to assemble and F8 to step.
      </p>
      <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-1.5 sm:grid-cols-2">
        {SHORTCUTS.map(([key, what]) => (
          <div key={key} className="flex items-center gap-2">
            <dt>
              <kbd className="rounded border bg-muted px-1.5 py-0.5 font-mono text-xs">{key}</kbd>
            </dt>
            <dd className="text-muted-foreground">{what}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function RenameDialog({
  project,
  onClose,
  onRename,
}: {
  project: ProjectRecord | null;
  onClose: () => void;
  onRename: (id: string, name: string) => void;
}) {
  const [name, setName] = useState("");
  useEffect(() => setName(project?.name ?? ""), [project]);
  return (
    <Dialog open={!!project} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (project && name.trim()) onRename(project.id, name);
            onClose();
          }}
        >
          <DialogHeader>
            <DialogTitle>Rename project</DialogTitle>
          </DialogHeader>
          <Input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-label="Project name"
          />
          <DialogFooter>
            <Button type="submit">Rename</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeleteDialog({
  project,
  onClose,
  onDelete,
}: {
  project: ProjectRecord | null;
  onClose: () => void;
  onDelete: (id: string) => void;
}) {
  return (
    <Dialog open={!!project} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete project?</DialogTitle>
          <DialogDescription>
            “{project?.name}” and its files will be permanently removed from this browser.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            onClick={() => {
              if (project) onDelete(project.id);
              onClose();
            }}
          >
            Delete
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ProjectsPage() {
  const navigate = useNavigate();
  const projects = useProjectsStore((s) => s.projects);
  const loaded = useProjectsStore((s) => s.loaded);
  const { load, create, importFile, rename, remove } = useProjectsStore.getState();
  const [renaming, setRenaming] = useState<ProjectRecord | null>(null);
  const [deleting, setDeleting] = useState<ProjectRecord | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [welcome, setWelcome] = useState(() => readStorage(WELCOME_DISMISSED_KEY) === null);
  const [welcomed, setWelcomed] = useState(() => readStorage(WELCOMED_KEY) !== null);

  useEffect(() => {
    void load();
  }, [load]);

  const createFromSample = async (archId: string, sample: SampleDef) => {
    const arch = archById(archId);
    const dialect = arch?.dialects.find((d) => d.id === sample.dialectId) ?? arch?.dialects[0];
    if (!arch || !dialect) return undefined;
    return create({
      name: sample.title,
      archId,
      dialectId: dialect.id,
      source: sample.source,
    });
  };

  // First visit with nothing stored: create a "hello" project (once) and show the welcome card.
  // biome-ignore lint/correctness/useExhaustiveDependencies: createFromSample is stable enough; run once per load
  useEffect(() => {
    if (!loaded || projects.length > 0 || welcomed || autoCreating) return;
    const archId = defaultArchId();
    const sample = archId
      ? (samplesFor(archId).find((x) => x.id === "hello") ?? samplesFor(archId)[0])
      : undefined;
    if (!archId || !sample) return;
    autoCreating = true;
    writeStorage(WELCOMED_KEY, "1");
    void createFromSample(archId, { ...sample, title: "hello" })
      .then(() => setWelcomed(true))
      .finally(() => {
        autoCreating = false;
      });
  }, [loaded, projects.length, welcomed]);

  const sampleArchs = sampleArchIds().filter((id) => archById(id));

  const onImport = async (file: File) => {
    const archId = defaultArchId();
    const arch = archById(archId);
    if (!arch) return;
    const ext = file.name.split(".").pop()?.toLowerCase();
    const dialect =
      arch.dialects.find((d) => d.fileExtension.replace(/^\./, "") === ext) ?? arch.dialects[0];
    if (!dialect) return;
    const rec = await importFile({
      fileName: file.name,
      text: await file.text(),
      archId: arch.id,
      dialectId: dialect.id,
    });
    navigate(`/p/${rec.id}`);
  };

  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-6 p-6 sm:p-10">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">webemu</h1>
          <p className="text-sm text-muted-foreground">Multi-architecture CPU emulator IDE.</p>
        </div>
        <div className="flex gap-2">
          <input
            ref={fileInput}
            type="file"
            accept=".asm,.s,.inc,.txt,text/plain"
            hidden
            data-testid="import-input"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void onImport(f);
              e.target.value = "";
            }}
          />
          <Button variant="outline" onClick={() => fileInput.current?.click()}>
            <Upload data-icon="inline-start" /> Import .asm
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" disabled={sampleArchs.length === 0}>
                <BookOpen data-icon="inline-start" /> Open sample
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-h-96 w-80 overflow-auto">
              {sampleArchs.map((archId, i) => (
                <div key={archId}>
                  {i > 0 && <DropdownMenuSeparator />}
                  <DropdownMenuLabel>{archById(archId)?.name ?? archId}</DropdownMenuLabel>
                  {samplesFor(archId).map((sample) => (
                    <DropdownMenuItem
                      key={sample.id}
                      data-testid={`sample-${archId}-${sample.id}`}
                      className="flex-col items-start gap-0"
                      onSelect={() => {
                        void createFromSample(archId, sample).then((rec) => {
                          if (rec) navigate(`/p/${rec.id}`);
                        });
                      }}
                    >
                      <span>{sample.title}</span>
                      <span className="text-xs text-muted-foreground">{sample.description}</span>
                    </DropdownMenuItem>
                  ))}
                </div>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <ThemeToggle variant="outline" />
          <SettingsDialog iconOnly={false} />
          <NewProjectDialog
            onCreate={async (input) => {
              const rec = await create(input);
              navigate(`/p/${rec.id}`);
            }}
          >
            <Button disabled={availableArchs().length === 0}>
              <Plus data-icon="inline-start" /> New project
            </Button>
          </NewProjectDialog>
        </div>
      </header>

      {welcome && welcomed && projects.length > 0 && (
        <WelcomeCard
          onDismiss={() => {
            writeStorage(WELCOME_DISMISSED_KEY, "1");
            setWelcome(false);
          }}
        />
      )}

      {loaded && projects.length === 0 ? (
        <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          No projects yet. Create one to get started.
        </p>
      ) : (
        <ul className="divide-y rounded-lg border" data-testid="project-list">
          {projects.map((p) => (
            <li key={p.id} className="flex items-center gap-3 px-4 py-3">
              <Link to={`/p/${p.id}`} className="min-w-0 flex-1">
                <div className="truncate font-medium">{p.name}</div>
                <div className="text-xs text-muted-foreground">
                  {archById(p.archId)?.name ?? p.archId} · updated{" "}
                  {formatDistanceToNow(p.updatedAt, { addSuffix: true })}
                </div>
              </Link>
              <Button asChild size="icon-sm" variant="ghost" aria-label={`Open ${p.name}`}>
                <Link to={`/p/${p.id}`}>
                  <FolderOpen />
                </Link>
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={`Download ${p.name} as zip`}
                title="Download .zip"
                onClick={() =>
                  downloadBytes(
                    `${sanitizeFileName(p.name) || "project"}.zip`,
                    zipProject(p.files),
                    "application/zip",
                  )
                }
              >
                <FileArchive />
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={`Rename ${p.name}`}
                onClick={() => setRenaming(p)}
              >
                <Pencil />
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={`Delete ${p.name}`}
                onClick={() => setDeleting(p)}
              >
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
      )}

      <RenameDialog
        project={renaming}
        onClose={() => setRenaming(null)}
        onRename={(id, n) => void rename(id, n)}
      />
      <DeleteDialog
        project={deleting}
        onClose={() => setDeleting(null)}
        onDelete={(id) => void remove(id)}
      />
    </main>
  );
}
