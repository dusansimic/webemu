import { formatListing } from "@webemu/emu-core";
import { Download } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  baseName,
  binaryArtifacts,
  downloadBytes,
  sanitizeFileName,
  zipProject,
} from "@/lib/download";
import { computeDownloads } from "@/lib/downloads";
import { useEditorStore } from "@/stores/editorStore";
import { useProjectStore } from "@/stores/projectStore";
import { useSessionStore } from "@/stores/sessionStore";

function size(n: number): string {
  return n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`;
}

function save(name: string, bytes: Uint8Array | string, mime?: string) {
  downloadBytes(name, bytes, mime);
  const n = typeof bytes === "string" ? new TextEncoder().encode(bytes).length : bytes.length;
  toast.success(`Downloaded ${name} (${size(n)})`);
}

export function DownloadMenu() {
  const program = useSessionStore((s) => s.program);
  const stale = useSessionStore((s) => s.stale);
  const assembling = useSessionStore((s) => s.assembling);
  const files = useProjectStore((s) => s.files);
  const entry = useProjectStore((s) => s.entry);
  const name = useProjectStore((s) => s.name);
  const activeFile = useEditorStore((s) => s.activeFile);

  const d = computeDownloads({ program, stale, assembling, activeFile, files });
  const base = baseName(entry, name);
  const artifacts = d.binary && program ? binaryArtifacts(program) : [];
  const hasBinary = artifacts.length > 0;
  const binaryReason = d.reason ?? (d.binary && !hasBinary ? "No binary for this dialect" : "");

  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button size="icon-sm" variant="ghost" aria-label="Download menu">
              <Download />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>Download</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="w-80">
        {d.source && (
          <DropdownMenuItem
            data-testid="dl-source"
            onSelect={() =>
              save(activeFile.split("/").pop() || activeFile, files[activeFile] ?? "", "text/plain")
            }
          >
            Download {activeFile}
          </DropdownMenuItem>
        )}
        {d.zip && (
          <DropdownMenuItem
            data-testid="dl-zip"
            onSelect={() =>
              save(
                `${sanitizeFileName(name) || "project"}.zip`,
                zipProject(files),
                "application/zip",
              )
            }
          >
            Download all sources (.zip)
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        {hasBinary ? (
          artifacts.map((a) => (
            <DropdownMenuItem
              key={a.ext}
              data-testid={`dl-bin-${a.ext}`}
              onSelect={() => save(`${base}.${a.ext}`, a.bytes, a.mime)}
            >
              Download {base}.{a.ext} — {a.label}
            </DropdownMenuItem>
          ))
        ) : (
          <DropdownMenuItem data-testid="dl-bin" disabled>
            Download binary
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          data-testid="dl-listing"
          disabled={!d.listing}
          onSelect={() => program && save(`${base}.lst`, formatListing(program), "text/plain")}
        >
          Download listing ({base}.lst)
        </DropdownMenuItem>
        {(!hasBinary || !d.listing) && binaryReason && (
          <div className="px-2 py-1.5 text-xs text-muted-foreground" data-testid="dl-reason">
            {binaryReason}
          </div>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
