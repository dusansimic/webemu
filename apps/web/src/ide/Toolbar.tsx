import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowUpFromLine,
  Hammer,
  LayoutDashboard,
  Pause,
  Play,
  RedoDot,
  RotateCcw,
  Undo2,
} from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Separator } from "@/components/ui/separator";
import { Slider } from "@/components/ui/slider";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatAddress } from "@/lib/address";
import { computeControls } from "@/lib/controls";
import { DELAY_STEPS, delayToIndex, indexToDelay } from "@/lib/delay";
import { useArch } from "@/lib/hooks";
import { cn } from "@/lib/utils";
import { PANELS } from "@/panels";
import { useLayoutStore } from "@/stores/layoutStore";
import { useProjectStore } from "@/stores/projectStore";
import { useSessionStore } from "@/stores/sessionStore";
import { DownloadMenu } from "./DownloadMenu";
import { SettingsDialog } from "./SettingsDialog";
import { ThemeToggle } from "./ThemeToggle";

function ToolButton(props: {
  label: string;
  shortcut: string;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
  variant?: "default" | "secondary" | "ghost";
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          size="icon-sm"
          variant={props.variant ?? "ghost"}
          aria-label={props.label}
          disabled={props.disabled}
          onClick={props.onClick}
        >
          {props.children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        {props.label} <kbd className="ml-1 font-mono text-xs opacity-70">{props.shortcut}</kbd>
      </TooltipContent>
    </Tooltip>
  );
}

const STATUS_STYLE: Record<string, string> = {
  running: "border-emerald-500/60 text-emerald-700 dark:text-emerald-300",
  paused: "border-sky-500/60 text-sky-700 dark:text-sky-300",
  halted: "border-zinc-500/60 text-zinc-700 dark:text-zinc-300",
  faulted: "border-red-500/60 text-red-700 dark:text-red-300",
  "waiting-input": "border-amber-500/60 text-amber-700 dark:text-amber-300",
  idle: "text-muted-foreground",
};

export function StatusBadge() {
  const arch = useArch();
  const status = useSessionStore((s) => s.status);
  const snapshot = useSessionStore((s) => s.snapshot);
  const program = useSessionStore((s) => s.program);
  const stale = useSessionStore((s) => s.stale);
  return (
    <div className="flex items-center gap-2 text-xs" data-testid="status">
      <Badge variant="outline" className={cn("font-mono", STATUS_STYLE[status])}>
        {status}
        {snapshot && arch ? ` @ ${formatAddress(arch, snapshot.pc, snapshot.regs, "code")}` : ""}
        {snapshot ? ` · ${snapshot.steps} steps` : ""}
      </Badge>
      {stale && (
        <Badge variant="outline" className="border-amber-500/60 text-amber-700 dark:text-amber-300">
          stale
        </Badge>
      )}
      <span className="hidden text-muted-foreground lg:inline">
        {arch?.name}
        {program ? ` · format: ${program.format}` : ""}
      </span>
    </div>
  );
}

export function Toolbar() {
  const name = useProjectStore((s) => s.name);
  const session = useSessionStore();
  const resetLayout = useLayoutStore((s) => s.resetLayout);
  const openPanel = useLayoutStore((s) => s.openPanel);
  const c = computeControls({
    loaded: !!session.program,
    stale: session.stale,
    assembling: session.assembling,
    status: session.status,
    canStepBack: session.snapshot?.canStepBack ?? false,
  });
  const running = session.status === "running";
  const primaryAssemble = c.primary === "assemble";

  return (
    <header className="flex shrink-0 flex-wrap items-center gap-1 border-b px-2 py-1.5">
      <Button asChild size="icon-sm" variant="ghost" aria-label="Projects">
        <Link to="/">
          <ArrowLeft />
        </Link>
      </Button>
      <span className="max-w-40 truncate px-1 text-sm font-medium" title={name}>
        {name}
      </span>
      <Separator orientation="vertical" className="mx-1 h-5" />

      <ToolButton
        label={primaryAssemble ? "Assemble & Load" : "Run"}
        shortcut="F5"
        variant="secondary"
        disabled={primaryAssemble ? !c.assemble : !c.run}
        onClick={() => void (primaryAssemble ? session.assembleAndLoad() : session.run())}
      >
        {primaryAssemble ? <Hammer /> : <Play />}
      </ToolButton>
      <ToolButton
        label="Step Into"
        shortcut="F8"
        disabled={!c.stepInto}
        onClick={() => void session.step("into")}
      >
        <ArrowDownToLine />
      </ToolButton>
      <ToolButton
        label="Step Over"
        shortcut="F10"
        disabled={!c.stepOver}
        onClick={() => void session.step("over")}
      >
        <RedoDot />
      </ToolButton>
      <ToolButton
        label="Step Out"
        shortcut="Shift+F11"
        disabled={!c.stepOut}
        onClick={() => void session.step("out")}
      >
        <ArrowUpFromLine />
      </ToolButton>
      <ToolButton
        label="Step Back"
        shortcut="F7"
        disabled={!c.stepBack}
        onClick={() => void session.stepBack()}
      >
        <Undo2 />
      </ToolButton>
      {running || session.status === "waiting-input" ? (
        <ToolButton
          label="Pause"
          shortcut="F9"
          disabled={!c.pause}
          onClick={() => void session.pause()}
        >
          <Pause />
        </ToolButton>
      ) : (
        <ToolButton label="Run" shortcut="F9" disabled={!c.run} onClick={() => void session.run()}>
          <Play />
        </ToolButton>
      )}
      <ToolButton
        label="Reset"
        shortcut="Ctrl+Shift+F5"
        disabled={!c.reset}
        onClick={() => void session.reset()}
      >
        <RotateCcw />
      </ToolButton>

      <Separator orientation="vertical" className="mx-1 h-5" />
      <div
        className="flex w-44 items-center gap-2"
        title="Delay between instructions while running"
      >
        <Slider
          aria-label="Step delay"
          min={0}
          max={DELAY_STEPS.length - 1}
          step={1}
          value={[delayToIndex(session.delayMs)]}
          onValueChange={([i]) => void session.setDelay(indexToDelay(i ?? 0))}
        />
        <span className="w-14 shrink-0 text-right font-mono text-xs text-muted-foreground">
          {session.delayMs} ms
        </span>
      </div>

      <div className="ml-auto flex items-center gap-2">
        <StatusBadge />
        <DownloadMenu />
        <ThemeToggle />
        <SettingsDialog />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon-sm" variant="ghost" aria-label="Layout menu">
              <LayoutDashboard />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {PANELS.map((p) => (
              <DropdownMenuItem key={p.id} onSelect={() => openPanel(p.id, p.title)}>
                Show {p.title}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={resetLayout}>Reset layout</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
