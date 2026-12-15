import { useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Toggle } from "@/components/ui/toggle";
import { formatAddress } from "@/lib/address";
import { useArch } from "@/lib/hooks";
import {
  asciiChar,
  BYTES_PER_ROW,
  diffWindows,
  hexByte,
  resolveAddress,
  rowCount,
  stackPointerLinear,
  symbolRanges,
} from "@/lib/memoryView";
import { cn } from "@/lib/utils";
import { useInspectorStore } from "@/stores/inspectorStore";
import { useMemoryViewStore } from "@/stores/memoryViewStore";
import { useSessionStore } from "@/stores/sessionStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { GotoInput } from "./memoryGoto";

const ROW_H = 20;
const OVERSCAN = 6;
const FADE_STEPS = 3;
type Bits = 8 | 16 | 32 | 64;
const BITS: Bits[] = [8, 16, 32, 64];

const FADE_CLASS = ["bg-amber-500/60", "bg-amber-500/35", "bg-amber-500/15"];

/**
 * Memory panel: virtualized hex dump of the whole address space with a byte cursor,
 * hex editing, markers (PC, SP, variables) and change highlighting.
 */
export function MemoryPanel() {
  const arch = useArch();
  const reactId = useId();
  const watchId = `memory:${reactId}`;
  const program = useSessionStore((s) => s.program);
  const snapshot = useSessionStore((s) => s.snapshot);
  const status = useSessionStore((s) => s.status);
  const win = useSessionStore((s) => s.memory[watchId]);
  const setMemoryWatch = useSessionStore((s) => s.setMemoryWatch);
  const removeMemoryWatch = useSessionStore((s) => s.removeMemoryWatch);
  const writeMemory = useSessionStore((s) => s.writeMemory);
  const disassemble = useSessionStore((s) => s.disassemble);
  const setTarget = useInspectorStore((s) => s.setTarget);

  const [linear, setLinear] = useState(() => useSettingsStore.getState().showLinearAddresses);
  const [decimal, setDecimal] = useState(false);
  const [bits, setBits] = useState<Bits>(16);
  const [cursor, setCursor] = useState<number | null>(null);
  const [anchor, setAnchor] = useState<number | null>(null);
  const [nibble, setNibble] = useState<string | null>(null);
  const [pcLen, setPcLen] = useState(1);
  const [changes, setChanges] = useState<Map<number, number>>(new Map());

  const scrollRef = useRef<HTMLDivElement>(null);
  const addressBits = arch?.addressBits ?? 16;
  const total = rowCount(addressBits);
  const virt = useVirtualizer({
    count: total,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_H,
    overscan: OVERSCAN,
  });
  const items = virt.getVirtualItems();
  const firstRow = items[0]?.index ?? 0;
  const lastRow = items[items.length - 1]?.index ?? 0;
  const hasItems = items.length > 0;

  // Watch exactly the rows on screen.
  useEffect(() => {
    if (!hasItems) return;
    void setMemoryWatch({
      id: watchId,
      addr: firstRow * BYTES_PER_ROW,
      len: (lastRow - firstRow + 1) * BYTES_PER_ROW,
    });
  }, [hasItems, firstRow, lastRow, watchId, setMemoryWatch]);
  useEffect(() => () => void removeMemoryWatch(watchId), [watchId, removeMemoryWatch]);

  // Changed bytes: diff each new window against the previous one (same addresses only).
  const prevWin = useRef<typeof win>(undefined);
  const steps = snapshot?.steps ?? 0;
  useEffect(() => {
    if (!win) {
      prevWin.current = undefined;
      return;
    }
    const diff = diffWindows(prevWin.current, win);
    prevWin.current = win;
    if (diff.length === 0) return;
    setChanges((old) => {
      const next = new Map(old);
      for (const a of diff) next.set(a, steps);
      return next;
    });
  }, [win, steps]);
  // A new program or a rewind starts from a clean slate.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset on program change only
  useEffect(() => {
    setChanges(new Map());
    prevWin.current = undefined;
  }, [program]);

  // Length of the instruction at PC (cheap: one decoded instruction).
  const pc = snapshot?.pc;
  useEffect(() => {
    if (pc === undefined) return;
    let live = true;
    void disassemble(pc, 1).then((l) => {
      if (live) setPcLen(Math.max(1, l[0]?.len ?? 1));
    });
    return () => {
      live = false;
    };
  }, [pc, disassemble]);

  const regs = snapshot?.regs ?? program?.entry.regs;
  const ranges = useMemo(() => symbolRanges(program?.symbols), [program]);
  const sp = useMemo(
    () => (arch && snapshot ? stackPointerLinear(arch, snapshot.regs) : undefined),
    [arch, snapshot],
  );

  const scrollToAddr = (addr: number, align: "start" | "auto" = "auto") =>
    virt.scrollToIndex(Math.floor(addr / BYTES_PER_ROW), { align });

  // Start at the loaded image (once for each program, also under StrictMode's double effects).
  const firstLoad = program?.chunks[0]?.loadAddr;
  const startedFor = useRef<unknown>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per program
  useEffect(() => {
    if (firstLoad === undefined || startedFor.current === program) return;
    startedFor.current = program;
    setCursor(firstLoad);
    setAnchor(firstLoad);
    virt.scrollToIndex(Math.floor(firstLoad / BYTES_PER_ROW), { align: "start" });
  }, [firstLoad, program]);

  // The panel can be hidden (another tab, mobile): the grid has a size only when it is shown.
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const check = () => setShown(el.clientHeight > 0);
    check();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // "Show in memory" request from the instruction dialog. Declared after the effect above, so
  // it wins on the first render. It waits until the grid is visible; then it is cleared.
  const request = useMemoryViewStore((s) => s.request);
  // biome-ignore lint/correctness/useExhaustiveDependencies: one run for each request
  useEffect(() => {
    if (!request || !shown) return;
    const last = 2 ** addressBits - 1;
    const lo = Math.max(0, Math.min(last, request.addr));
    const hi = Math.max(lo, Math.min(last, request.addr + request.size - 1));
    setCursor(lo);
    setAnchor(hi);
    setNibble(null);
    virt.scrollToIndex(Math.max(0, Math.floor(lo / BYTES_PER_ROW) - 2), { align: "start" });
    scrollRef.current?.focus({ preventScroll: true });
    useMemoryViewStore.getState().clear(request.id);
  }, [request, shown]);

  if (!arch) return <div className="p-3 text-sm text-muted-foreground">No architecture.</div>;

  const max = 2 ** addressBits - 1;
  const running = status === "running";
  const editBlock = !snapshot
    ? "Load a program to edit memory."
    : running
      ? "Editing is disabled while the program is running."
      : undefined;
  const byteAt = (a: number): number | undefined =>
    win && a >= win.addr && a < win.addr + win.bytes.length ? win.bytes[a - win.addr] : undefined;
  const fmt = (a: number) =>
    linear ? formatAddress(arch, a) : formatAddress(arch, a, regs, "data");
  const selLo = cursor === null || anchor === null ? null : Math.min(cursor, anchor);
  const selHi = cursor === null || anchor === null ? null : Math.max(cursor, anchor);

  const move = (to: number, extend: boolean) => {
    const c = Math.max(0, Math.min(max, to));
    setCursor(c);
    if (!extend) setAnchor(c);
    setNibble(null);
    scrollToAddr(c);
  };

  const openInspector = (addr: number) => setTarget({ kind: "memory", addr, bits });

  const goto = (text: string): string | undefined => {
    const r = resolveAddress(arch, text, regs, program?.symbols);
    if (!r.ok) return r.error;
    setCursor(r.addr);
    setAnchor(r.addr);
    setNibble(null);
    scrollToAddr(r.addr, "start");
    return undefined;
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (cursor === null || e.ctrlKey || e.metaKey || e.altKey) return;
    const step: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -BYTES_PER_ROW,
      ArrowDown: BYTES_PER_ROW,
      PageUp: -BYTES_PER_ROW * 16,
      PageDown: BYTES_PER_ROW * 16,
    };
    const d = step[e.key];
    if (d !== undefined) {
      e.preventDefault();
      move(cursor + d, e.shiftKey);
    } else if (e.key === "Home") {
      e.preventDefault();
      move(cursor - (cursor % BYTES_PER_ROW), e.shiftKey);
    } else if (e.key === "End") {
      e.preventDefault();
      move(cursor - (cursor % BYTES_PER_ROW) + BYTES_PER_ROW - 1, e.shiftKey);
    } else if (e.key === "Enter") {
      e.preventDefault();
      openInspector(cursor);
    } else if (e.key === "Escape") {
      setNibble(null);
    } else if (/^[0-9a-fA-F]$/.test(e.key)) {
      e.preventDefault();
      if (editBlock) return;
      if (nibble === null) setNibble(e.key.toUpperCase());
      else {
        void writeMemory(cursor, new Uint8Array([Number.parseInt(nibble + e.key, 16)]));
        setNibble(null);
        move(cursor + 1, false);
      }
    }
  };

  const byteCell = (a: number) => {
    const b = byteAt(a);
    const isCursor = a === cursor;
    const inSel = selLo !== null && selHi !== null && a >= selLo && a <= selHi && selLo !== selHi;
    const age = changes.has(a) ? Math.abs(steps - (changes.get(a) as number)) : FADE_STEPS;
    const sym = ranges.find((r) => a >= r.start && a < r.end);
    const isPc = pc !== undefined && a >= pc && a < pc + pcLen;
    const isSp = sp !== undefined && a >= sp && a < sp + arch.stack.slotBytes;
    const cls = cn(
      "inline-block cursor-default rounded-[2px] text-center",
      decimal ? "w-[3ch]" : "w-[2ch]",
      b === undefined && "text-muted-foreground/40",
      sym && "bg-sky-500/10",
      inSel && "bg-primary/25",
      age < FADE_STEPS && FADE_CLASS[age],
      isPc && "text-primary underline decoration-primary decoration-2 underline-offset-2",
      isSp &&
        "text-orange-700 dark:text-orange-400 shadow-[inset_0_-2px_0] shadow-orange-600/80 dark:shadow-orange-400/80",
      isCursor && "outline outline-1 outline-ring",
    );
    const title = [
      sym ? `${sym.name}+${a - sym.start}` : undefined,
      isPc ? "PC" : undefined,
      isSp ? "SP" : undefined,
    ]
      .filter(Boolean)
      .join(" · ");
    const text =
      b === undefined
        ? decimal
          ? "···"
          : "··"
        : isCursor && nibble !== null
          ? `${nibble}_`
          : decimal
            ? String(b).padStart(3, "0")
            : hexByte(b);
    return { cls, title, text, age, isPc, isSp, sym: sym?.name };
  };

  const down = (a: number, e: React.MouseEvent) => {
    if (e.button !== 0) return;
    setCursor(a);
    if (!e.shiftKey) setAnchor(a);
    setNibble(null);
    scrollRef.current?.focus({ preventScroll: true });
  };

  const status1 =
    cursor === null
      ? "Click a byte to select it."
      : `${fmt(cursor)}${linear ? "" : ` (linear ${formatAddress(arch, cursor)})`}  =  ${
          byteAt(cursor) === undefined
            ? "--"
            : `${hexByte(byteAt(cursor) as number)} (${byteAt(cursor)})`
        }`;
  const selLen = selLo === null || selHi === null ? 0 : selHi - selLo + 1;

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="memory-panel">
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b p-1">
        <GotoInput onGoto={goto} testId="memory-goto" className="min-w-32" />
        <Toggle
          size="sm"
          pressed={linear}
          onPressedChange={setLinear}
          aria-label="Linear addresses"
          data-testid="toggle-linear"
          className="h-6 min-w-0 px-2 text-xs"
        >
          Linear
        </Toggle>
        <Toggle
          size="sm"
          pressed={decimal}
          onPressedChange={setDecimal}
          aria-label="Decimal bytes"
          data-testid="toggle-decimal"
          className="h-6 min-w-0 px-2 text-xs"
        >
          Dec
        </Toggle>
        <select
          aria-label="Inspector width"
          data-testid="inspector-bits"
          value={bits}
          onChange={(e) => setBits(Number(e.target.value) as Bits)}
          className="h-6 rounded-md border bg-background px-1 text-xs"
        >
          {BITS.map((b) => (
            <option key={b} value={b}>
              {b}-bit
            </option>
          ))}
        </select>
        <Button
          size="xs"
          variant="ghost"
          disabled={cursor === null}
          data-testid="open-inspector"
          onClick={() => cursor !== null && openInspector(cursor)}
        >
          Inspect
        </Button>
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: custom grid needs its own keyboard model */}
      <div
        ref={scrollRef}
        tabIndex={0}
        role="grid"
        aria-label="Memory"
        onKeyDown={onKeyDown}
        className="min-h-0 flex-1 overflow-auto outline-none focus-visible:ring-1 focus-visible:ring-ring/60"
        data-testid="memory-scroll"
      >
        <div className="relative min-w-max" style={{ height: virt.getTotalSize() }}>
          {items.map((it) => {
            const base = it.index * BYTES_PER_ROW;
            return (
              <div
                key={it.key}
                data-testid="memory-row"
                data-addr={base}
                className="absolute left-0 top-0 flex h-5 w-full items-center gap-3 px-2 font-mono text-xs"
                style={{ transform: `translateY(${it.start}px)` }}
              >
                <span className="w-[9ch] shrink-0 text-muted-foreground">{fmt(base)}</span>
                <span className="flex shrink-0 gap-x-[1ch]">
                  {Array.from({ length: BYTES_PER_ROW }, (_, i) => {
                    const a = base + i;
                    const c = byteCell(a);
                    return (
                      // biome-ignore lint/a11y/noStaticElementInteractions: keyboard handled on the grid
                      <span
                        key={a}
                        data-testid={`mem-${a}`}
                        data-addr={a}
                        data-changed={c.age < FADE_STEPS ? "true" : undefined}
                        data-cursor={a === cursor ? "true" : undefined}
                        data-selected={
                          selLo !== null && selHi !== null && a >= selLo && a <= selHi
                            ? "true"
                            : undefined
                        }
                        data-pc={c.isPc ? "true" : undefined}
                        data-sp={c.isSp ? "true" : undefined}
                        data-symbol={c.sym}
                        title={c.title || undefined}
                        className={c.cls}
                        onMouseDown={(e) => down(a, e)}
                        onMouseEnter={(e) => {
                          if (e.buttons === 1) setCursor(a);
                        }}
                        onDoubleClick={() => openInspector(a)}
                      >
                        {c.text}
                      </span>
                    );
                  })}
                </span>
                <span className="shrink-0 whitespace-pre text-muted-foreground">
                  {Array.from({ length: BYTES_PER_ROW }, (_, i) => {
                    const b = byteAt(base + i);
                    return b === undefined ? " " : asciiChar(b);
                  }).join("")}
                </span>
              </div>
            );
          })}
        </div>
      </div>
      <div
        className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-0 border-t px-2 py-0.5 font-mono text-[11px] text-muted-foreground"
        data-testid="memory-status"
      >
        <span data-testid="memory-cursor">{status1}</span>
        {selLen > 1 && selLo !== null && (
          <span data-testid="memory-selection">
            Selection: {fmt(selLo)}, length {selLen}
          </span>
        )}
        {editBlock && <span className="text-amber-700 dark:text-amber-400">{editBlock}</span>}
      </div>
    </div>
  );
}
