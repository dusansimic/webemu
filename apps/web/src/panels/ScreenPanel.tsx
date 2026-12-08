import { ChevronRight, ClipboardPaste } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { type CellMetrics, drawScreen, measureCell } from "@/lib/screenDraw";
import { SCREEN_FONT_FAMILY } from "@/lib/screenFont";
import { keyEventToInput, textToKeyInputs } from "@/lib/screenKeys";
import { consoleLines, findTextScreen, type TextScreenViewLike } from "@/lib/screenView";
import { cn } from "@/lib/utils";
import { useSessionStore } from "@/stores/sessionStore";

type ZoomMode = "fit" | 1 | 2;
const ZOOMS: { value: ZoomMode; label: string }[] = [
  { value: "fit", label: "Fit" },
  { value: 1, label: "1x" },
  { value: 2, label: "2x" },
];
const BASE_FONT_PX = 16;
const BLINK_MS = 530;
const PASTE_DELAY_MS = 6;

let baseCache: CellMetrics | null | undefined;
/** Cell size at the base font, measured once on an offscreen canvas (null without canvas). */
function baseMetrics(): CellMetrics | null {
  if (baseCache === undefined) {
    const ctx =
      typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
    baseCache = ctx ? measureCell(ctx, BASE_FONT_PX, SCREEN_FONT_FAMILY) : null;
  }
  return baseCache;
}

/** Renders any `text-screen` view on a canvas and forwards the keyboard to the machine. */
export function ScreenPanel() {
  const views = useSessionStore((s) => s.views);
  const status = useSessionStore((s) => s.status);
  const input = useSessionStore((s) => s.input);
  const addLog = useSessionStore((s) => s.addLog);
  const screen = findTextScreen(views);
  const lines = consoleLines(views);

  const [zoom, setZoom] = useState<ZoomMode>("fit");
  const [logOpen, setLogOpen] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasting, setPasting] = useState(false);

  const area = useRef<HTMLDivElement>(null);
  const [areaSize, setAreaSize] = useState({ w: 0, h: 0 });
  const hasScreen = !!screen;
  // The area only exists once a screen view arrives (before that "no screen" is rendered), so the
  // observer has to be (re)attached when `hasScreen` flips.
  // biome-ignore lint/correctness/useExhaustiveDependencies: hasScreen gates the ref target
  useEffect(() => {
    const el = area.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([entry]) => {
      const r = entry?.contentRect;
      if (r) setAreaSize({ w: r.width, h: r.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [hasScreen]);

  const feed = useCallback(
    async (text: string) => {
      const keys = textToKeyInputs(text);
      if (keys.length === 0) return;
      if (keys.length > 15 && status !== "running" && status !== "waiting-input") {
        addLog(
          "warn",
          "Pasting while the program is not running: the BIOS key buffer holds 15 keys, the rest may be dropped.",
        );
      }
      setPasting(true);
      try {
        for (const k of keys) {
          await input(k);
          await new Promise((r) => setTimeout(r, PASTE_DELAY_MS));
        }
      } finally {
        setPasting(false);
      }
    },
    [input, status, addLog],
  );

  const onPasteClick = async () => {
    try {
      const text = await navigator.clipboard.readText();
      await feed(text);
    } catch {
      setPasteOpen(true);
    }
  };

  if (!screen) {
    return (
      <div
        className="flex h-full items-center justify-center p-4 text-sm text-muted-foreground"
        data-testid="screen-none"
      >
        This machine has no screen
      </div>
    );
  }

  const waiting = status === "waiting-input";
  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="screen-panel">
      <div className="flex flex-wrap items-center gap-2 border-b px-2 py-1 text-xs">
        <fieldset className="flex overflow-hidden rounded-md border" aria-label="Zoom">
          {ZOOMS.map((z) => (
            <button
              key={z.label}
              type="button"
              data-testid={`screen-zoom-${z.label}`}
              aria-pressed={zoom === z.value}
              className={cn(
                "px-2 py-0.5 hover:bg-accent",
                zoom === z.value && "bg-accent text-accent-foreground",
              )}
              onClick={() => setZoom(z.value)}
            >
              {z.label}
            </button>
          ))}
        </fieldset>
        <Button
          type="button"
          size="xs"
          variant="outline"
          data-testid="screen-paste"
          disabled={pasting}
          onClick={() => void onPasteClick()}
        >
          <ClipboardPaste /> Paste as keystrokes
        </Button>
        {waiting && (
          <span
            data-testid="screen-waiting"
            className="animate-pulse rounded-full bg-amber-500/20 px-2 py-0.5 font-medium text-amber-800 dark:text-amber-300"
          >
            waiting for input
            <span className="ml-1 font-normal opacity-80">· click the screen and type</span>
          </span>
        )}
        <span className="ml-auto text-muted-foreground">
          {screen.cols}×{screen.rows}
        </span>
      </div>

      <div ref={area} className="flex min-h-0 flex-1 overflow-auto bg-black/60 p-2">
        <ScreenCanvas
          view={screen}
          zoom={zoom}
          area={areaSize}
          focusHint={waiting}
          onKey={(ev) => void input(ev)}
        />
      </div>

      <section className="border-t" data-testid="screen-log">
        <button
          type="button"
          aria-expanded={logOpen}
          className="flex w-full items-center gap-1 px-2 py-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground hover:text-foreground"
          onClick={() => setLogOpen((v) => !v)}
        >
          <ChevronRight className={cn("size-3 transition-transform", logOpen && "rotate-90")} />
          Machine log ({lines.length})
        </button>
        {logOpen && (
          <pre
            data-testid="screen-log-lines"
            className="max-h-32 overflow-auto px-2 pb-1 font-mono text-xs text-muted-foreground"
          >
            {lines.length === 0 ? "(empty)" : lines.join("\n")}
          </pre>
        )}
      </section>

      <PasteDialog
        open={pasteOpen}
        onClose={() => setPasteOpen(false)}
        onSend={(t) => {
          setPasteOpen(false);
          void feed(t);
        }}
      />
    </div>
  );
}

function ScreenCanvas({
  view,
  zoom,
  area,
  focusHint,
  onKey,
}: {
  view: TextScreenViewLike;
  zoom: ZoomMode;
  area: { w: number; h: number };
  focusHint: boolean;
  onKey: (ev: NonNullable<ReturnType<typeof keyEventToInput>>) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [blinkOn, setBlinkOn] = useState(true);
  const [focused, setFocused] = useState(false);
  const last = useRef<{ key: string; cells: Uint8Array; cursor: string } | null>(null);

  useEffect(() => {
    if (!view.cursor.visible) return;
    const t = setInterval(() => setBlinkOn((v) => !v), BLINK_MS);
    return () => clearInterval(t);
  }, [view.cursor.visible]);

  const dpr = typeof window === "undefined" ? 1 : Math.max(1, window.devicePixelRatio || 1);

  // Scale: fit uses the measured cell size at the base font; fixed zooms are 1x / 2x.
  const base = baseMetrics();
  let scale: number = typeof zoom === "number" ? zoom : 1;
  if (zoom === "fit" && base && area.w > 0 && area.h > 0) {
    const sw = (area.w - 16) / (view.cols * base.cellW);
    const sh = (area.h - 16) / (view.rows * base.cellH);
    scale = Math.max(0.5, Math.min(sw, sh));
    // snap to 0.05 steps so the canvas is not re-rendered for every pixel of resizing
    scale = Math.max(0.5, Math.floor(scale * 20) / 20);
  }
  const fontPx = Math.max(6, Math.round(BASE_FONT_PX * scale * dpr));

  useEffect(() => {
    const c = canvas.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    const m = measureCell(ctx, fontPx, SCREEN_FONT_FAMILY);
    const cursorOn = blinkOn;
    const key = `${fontPx}|${m.cellW}x${m.cellH}|${view.cols}x${view.rows}|${cursorOn}`;
    const cursor = `${view.cursor.row},${view.cursor.col},${view.cursor.visible}`;
    const prev = last.current;
    if (
      prev &&
      prev.key === key &&
      prev.cursor === cursor &&
      prev.cells.length === view.cells.length &&
      prev.cells.every((b, i) => b === view.cells[i])
    ) {
      return;
    }
    const w = view.cols * m.cellW;
    const h = view.rows * m.cellH;
    if (c.width !== w) c.width = w;
    if (c.height !== h) c.height = h;
    c.style.width = `${w / dpr}px`;
    c.style.height = `${h / dpr}px`;
    // resizing clears the canvas: always repaint fully
    drawScreen(ctx, view, m, SCREEN_FONT_FAMILY, cursorOn);
    last.current = { key, cells: view.cells.slice(), cursor };
  }, [view, fontPx, blinkOn, dpr]);

  return (
    <div
      role="application"
      aria-label="Emulator screen"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: focus target that receives machine keystrokes
      tabIndex={0}
      data-testid="screen-focus"
      className={cn(
        "m-auto shrink-0 rounded-sm outline-none ring-offset-0",
        focused
          ? "ring-2 ring-ring"
          : focusHint
            ? "ring-2 ring-amber-400/60"
            : "ring-1 ring-border",
      )}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onMouseDown={(e) => e.currentTarget.focus()}
      onKeyDown={(e) => {
        const ev = keyEventToInput(e);
        if (!ev) return;
        e.preventDefault();
        e.stopPropagation();
        onKey(ev);
      }}
    >
      <canvas ref={canvas} data-testid="screen-canvas" className="block" />
    </div>
  );
}

function PasteDialog({
  open,
  onClose,
  onSend,
}: {
  open: boolean;
  onClose: () => void;
  onSend: (text: string) => void;
}) {
  const [text, setText] = useState("");
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent data-testid="paste-dialog">
        <DialogHeader>
          <DialogTitle>Paste as keystrokes</DialogTitle>
          <DialogDescription>
            The clipboard cannot be read directly. Paste the text here; it is typed into the machine
            one character at a time.
          </DialogDescription>
        </DialogHeader>
        <textarea
          data-testid="paste-text"
          aria-label="Text to type"
          rows={5}
          className="w-full rounded-md border bg-background p-2 font-mono text-sm"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            data-testid="paste-send"
            onClick={() => {
              onSend(text);
              setText("");
            }}
          >
            Type it
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
