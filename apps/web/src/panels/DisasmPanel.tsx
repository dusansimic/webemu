import { useVirtualizer } from "@tanstack/react-virtual";
import type { AssembledProgram, DecodedInstr, ListingLine } from "@webemu/emu-core";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { InstrBytes } from "@/components/InstrBytes";
import { Button } from "@/components/ui/button";
import { Toggle } from "@/components/ui/toggle";
import { formatAddress, segmentFor } from "@/lib/address";
import {
  breakableLine,
  buildLiveRows,
  changedByteMask,
  codeAddresses,
  type LiveRow,
  windowStart,
} from "@/lib/disasmView";
import { useArch } from "@/lib/hooks";
import { gatherBytes, READ_AHEAD } from "@/lib/instrExplain";
import { resolveAddress } from "@/lib/memoryView";
import { SourceMapIndex } from "@/lib/sourcemap";
import { cn } from "@/lib/utils";
import { useEditorStore } from "@/stores/editorStore";
import { useInstructionStore } from "@/stores/instructionStore";
import { useProjectStore } from "@/stores/projectStore";
import { useSessionStore } from "@/stores/sessionStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { GotoInput } from "./memoryGoto";

const ROW_H = 20;
const LIVE_COUNT = 96;
const LIVE_COUNT_MAX = 2048;

type Mode = "listing" | "live";
interface ScrollReq {
  index: number;
  nonce: number;
  align: "start" | "auto" | "center";
}
interface GotoReq {
  addr: number;
  nonce: number;
}

/** Windowed list with fixed-height rows and an imperative scroll request. */
function VirtualList({
  count,
  scrollTo,
  onNearEnd,
  renderRow,
  testId,
}: {
  count: number;
  scrollTo?: ScrollReq | null;
  onNearEnd?: () => void;
  renderRow: (index: number) => ReactNode;
  testId?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const v = useVirtualizer({
    count,
    getScrollElement: () => ref.current,
    estimateSize: () => ROW_H,
    overscan: 12,
  });
  const applied = useRef("");
  useEffect(() => {
    if (!scrollTo || scrollTo.index < 0 || scrollTo.index >= count) return;
    const key = `${scrollTo.index}:${scrollTo.nonce}:${scrollTo.align}`;
    if (applied.current === key) return;
    applied.current = key;
    v.scrollToIndex(scrollTo.index, { align: scrollTo.align });
  }, [scrollTo, count, v]);
  const items = v.getVirtualItems();
  const last = items.length > 0 ? (items[items.length - 1]?.index ?? 0) : 0;
  useEffect(() => {
    if (onNearEnd && count > 0 && last >= count - 16) onNearEnd();
  }, [last, count, onNearEnd]);
  return (
    <div ref={ref} className="min-h-0 flex-1 overflow-auto" data-testid={testId}>
      <div className="relative min-w-max" style={{ height: v.getTotalSize() }}>
        {items.map((it) => (
          <div
            key={it.key}
            className="absolute left-0 top-0 w-full"
            style={{ height: ROW_H, transform: `translateY(${it.start}px)` }}
          >
            {renderRow(it.index)}
          </div>
        ))}
      </div>
    </div>
  );
}

interface RowProps {
  addr: string;
  bp: "none" | "off" | "on";
  onBp?: () => void;
  isPc?: boolean;
  isLine?: boolean;
  bytes?: ReactNode;
  text: ReactNode;
  sourceRef?: { label: string; title: string; onClick: () => void };
  onClick?: () => void;
  testId: string;
  dataAddr?: number;
}

function Row(p: RowProps) {
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: row click mirrors the source ref button
    // biome-ignore lint/a11y/useKeyWithClickEvents: row click mirrors the source ref button
    <div
      data-testid={p.testId}
      data-addr={p.dataAddr}
      data-pc={p.isPc ? "true" : undefined}
      data-current={p.isLine ? "true" : undefined}
      onClick={p.onClick}
      className={cn(
        "flex h-5 cursor-default items-center gap-2 whitespace-pre pr-3 font-mono text-xs hover:bg-muted/60",
        p.isLine && "bg-muted",
        p.isPc && "bg-primary/15",
      )}
    >
      <button
        type="button"
        disabled={p.bp === "none"}
        aria-label="Toggle breakpoint"
        aria-pressed={p.bp === "on"}
        data-testid="bp-toggle"
        onClick={(e) => {
          e.stopPropagation();
          p.onBp?.();
        }}
        className="flex size-5 shrink-0 items-center justify-center disabled:cursor-not-allowed disabled:opacity-30"
      >
        <span
          className={cn(
            "size-2.5 rounded-full",
            p.bp === "on" ? "bg-red-500" : "border border-muted-foreground/40",
            p.bp === "none" && "border-dashed",
          )}
        />
      </button>
      <span className="w-3 shrink-0 text-primary">{p.isPc ? "▶" : ""}</span>
      <span className="w-[9ch] shrink-0 text-muted-foreground">{p.addr}</span>
      <span className="w-[16ch] shrink-0 overflow-hidden text-sky-700 dark:text-sky-300/90">
        {p.bytes}
      </span>
      <span className="min-w-0 flex-1 overflow-hidden text-ellipsis">{p.text}</span>
      {p.sourceRef && (
        <button
          type="button"
          title={p.sourceRef.title}
          data-testid="source-ref"
          onClick={(e) => {
            e.stopPropagation();
            p.sourceRef?.onClick();
          }}
          className="ml-auto shrink-0 text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
        >
          {p.sourceRef.label}
        </button>
      )}
    </div>
  );
}

function useDisasmContext(program: AssembledProgram | null) {
  const arch = useArch();
  const snapshot = useSessionStore((s) => s.snapshot);
  const bps = useProjectStore((s) => s.prefs.breakpoints);
  const cursor = useEditorStore((s) => s.cursor);
  const index = useMemo(() => SourceMapIndex.from(program), [program]);
  const regs = snapshot?.regs ?? program?.entry.regs;
  const fmt = (addr: number) => (arch ? formatAddress(arch, addr, regs, "code") : String(addr));
  const bpState = (addr: number) => {
    const bl = breakableLine(index, addr);
    if (!bl) return { bp: "none" as const };
    const on = bps[bl.file]?.includes(bl.line) ?? false;
    return {
      bp: on ? ("on" as const) : ("off" as const),
      onBp: () => useProjectStore.getState().toggleBreakpoint(bl.file, bl.line),
    };
  };
  return { arch, snapshot, bps, cursor, index, regs, fmt, bpState };
}

function ListingView({
  program,
  follow,
  target,
}: {
  program: AssembledProgram;
  follow: boolean;
  target: GotoReq | null;
}) {
  const { arch, snapshot, cursor, fmt, bpState, regs } = useDisasmContext(program);
  const canExplain = !!arch?.disassembler.breakdown;
  const rows: ListingLine[] = program.listing;
  const pc = snapshot?.pc;
  const pcRow = useMemo(
    () => (pc === undefined ? -1 : rows.findIndex((l) => l.addr === pc && l.bytes.length > 0)),
    [rows, pc],
  );
  const cursorRow = useMemo(
    () => (cursor ? rows.findIndex((l) => l.file === cursor.file && l.line === cursor.line) : -1),
    [rows, cursor],
  );
  const gotoRow = useMemo(() => {
    if (!target) return -1;
    const exact = rows.findIndex((l) => l.addr === target.addr && l.bytes.length > 0);
    if (exact >= 0) return exact;
    return rows.findIndex((l) => l.addr !== undefined && l.addr >= target.addr);
  }, [rows, target]);

  const [scroll, setScroll] = useState<ScrollReq | null>(null);
  const nonce = useRef(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: one request per trigger
  useEffect(() => {
    if (gotoRow >= 0) setScroll({ index: gotoRow, align: "start", nonce: ++nonce.current });
  }, [gotoRow, target?.nonce]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: one request per trigger
  useEffect(() => {
    if (follow && pcRow >= 0) setScroll({ index: pcRow, align: "auto", nonce: ++nonce.current });
  }, [follow, pcRow, snapshot?.steps]);
  useEffect(() => {
    if (cursorRow >= 0) setScroll({ index: cursorRow, align: "auto", nonce: ++nonce.current });
  }, [cursorRow]);

  const explainRow = (l: ListingLine, byte: number | undefined) => {
    if (l.addr === undefined || !l.code) return;
    const gathered = gatherBytes(program.chunks, l.addr, l.bytes.length + READ_AHEAD);
    useInstructionStore.getState().open({
      addr: l.addr,
      bytes: gathered.length >= l.bytes.length ? gathered : l.bytes,
      coverLen: l.bytes.length,
      ...(l.code.segment !== undefined && { segment: l.code.segment }),
      ...(regs && { regs }),
      atPc: l.addr === pc,
      source: { file: l.file, line: l.line },
      ...(byte !== undefined && { byte }),
    });
  };

  return (
    <VirtualList
      testId="disasm-listing"
      count={rows.length}
      scrollTo={scroll}
      renderRow={(i) => {
        const l = rows[i] as ListingLine;
        const hasBytes = l.bytes.length > 0 && l.addr !== undefined;
        return (
          <Row
            testId="listing-row"
            dataAddr={l.addr}
            addr={l.addr === undefined ? "" : fmt(l.addr)}
            bytes={
              <InstrBytes
                bytes={l.bytes}
                {...(canExplain && l.code && l.addr !== undefined && hasBytes
                  ? { onExplain: (byte: number | undefined) => explainRow(l, byte) }
                  : {})}
              />
            }
            text={<span className={cn(!hasBytes && "text-muted-foreground")}>{l.text}</span>}
            isPc={i === pcRow}
            isLine={i === cursorRow}
            {...(hasBytes && l.addr !== undefined ? bpState(l.addr) : { bp: "none" as const })}
            sourceRef={{
              label: `L${l.line}`,
              title: `${l.file}:${l.line}`,
              onClick: () => useEditorStore.getState().jumpTo(l.file, l.line),
            }}
            onClick={() => useEditorStore.getState().jumpTo(l.file, l.line)}
          />
        );
      }}
    />
  );
}

function LiveBytes({
  instr,
  program,
  onExplain,
}: {
  instr: DecodedInstr;
  program: AssembledProgram;
  onExplain?: (byte: number | undefined) => void;
}) {
  const mask = changedByteMask(instr.addr, instr.bytes, program.chunks);
  return <InstrBytes bytes={instr.bytes} changed={mask} {...(onExplain ? { onExplain } : {})} />;
}

function LiveView({
  program,
  follow,
  target,
}: {
  program: AssembledProgram;
  follow: boolean;
  target: GotoReq | null;
}) {
  const { snapshot, cursor, index, fmt, bpState } = useDisasmContext(program);
  const arch = useArch();
  const status = useSessionStore((s) => s.status);
  const disassemble = useSessionStore((s) => s.disassemble);
  const addrs = useMemo(() => codeAddresses(program.sourceMap), [program]);
  const [count, setCount] = useState(LIVE_COUNT);
  const [instrs, setInstrs] = useState<DecodedInstr[]>([]);
  const startRef = useRef<number | undefined>(undefined);
  const lastFetch = useRef(0);
  const instrsRef = useRef<DecodedInstr[]>([]);
  instrsRef.current = instrs;

  // Re-disassemble on each state change (throttled while running).
  useEffect(() => {
    if (!snapshot) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const pc = snapshot.pc;
    const segment = arch ? segmentFor(arch, snapshot.regs, "code") : undefined;
    const run = async () => {
      lastFetch.current = Date.now();
      let start: number;
      if (follow) {
        const prior = instrsRef.current;
        const at = prior.findIndex((d) => d.addr === pc);
        start =
          at >= 0 && at < prior.length - 12 && startRef.current !== undefined
            ? startRef.current
            : windowStart(pc, addrs);
      } else {
        start = target?.addr ?? startRef.current ?? pc;
      }
      let list = await disassemble(start, count, segment);
      if (follow && !list.some((d) => d.addr === pc)) {
        start = pc;
        list = await disassemble(pc, count, segment);
      }
      if (cancelled) return;
      startRef.current = start;
      setInstrs(list);
    };
    const wait = status === "running" ? Math.max(0, 250 - (Date.now() - lastFetch.current)) : 0;
    if (wait > 0) timer = setTimeout(() => void run(), wait);
    else void run();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [snapshot, status, follow, target, count, addrs, disassemble, arch]);

  const rows: LiveRow[] = useMemo(
    () => buildLiveRows(instrs, program.symbols),
    [instrs, program.symbols],
  );
  const pc = snapshot?.pc;
  const pcIndex = useMemo(
    () =>
      pc === undefined ? -1 : rows.findIndex((r) => r.kind === "instr" && r.instr.addr === pc),
    [rows, pc],
  );
  const scroll = useMemo<ScrollReq | null>(() => {
    if (follow && pcIndex >= 0) {
      return { index: pcIndex, align: "auto", nonce: snapshot?.steps ?? 0 };
    }
    if (!follow && target) return { index: 0, align: "start", nonce: target.nonce };
    return null;
  }, [follow, pcIndex, snapshot?.steps, target]);
  const grow = useMemo(() => () => setCount((c) => Math.min(LIVE_COUNT_MAX, c + 128)), []);

  if (!snapshot) return <Empty text="Load a program to disassemble memory." />;
  const explainInstr = (
    d: DecodedInstr,
    entry: { file: string; line: number } | undefined,
    byte: number | undefined,
  ) => {
    const segment = arch ? segmentFor(arch, snapshot.regs, "code") : undefined;
    useInstructionStore.getState().open({
      addr: d.addr,
      bytes: d.bytes,
      ...(segment !== undefined && { segment }),
      regs: snapshot.regs,
      atPc: d.addr === snapshot.pc,
      ...(entry && { source: { file: entry.file, line: entry.line } }),
      ...(byte !== undefined && { byte }),
    });
  };
  return (
    <VirtualList
      testId="disasm-live"
      count={rows.length}
      scrollTo={scroll}
      onNearEnd={grow}
      renderRow={(i) => {
        const r = rows[i] as LiveRow;
        if (r.kind === "label") {
          return (
            <div
              data-testid="live-label"
              className="flex h-5 items-center gap-2 pl-[2.75rem] font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-300"
            >
              {r.name}:
            </div>
          );
        }
        const d = r.instr;
        const entry = index.lookupAddr(d.addr);
        const open = () => entry && useEditorStore.getState().jumpTo(entry.file, entry.line);
        const isLine = !!entry && cursor?.file === entry.file && cursor.line === entry.line;
        return (
          <Row
            testId="live-row"
            dataAddr={d.addr}
            addr={fmt(d.addr)}
            bytes={
              <LiveBytes
                instr={d}
                program={program}
                {...(arch?.disassembler.breakdown
                  ? { onExplain: (byte: number | undefined) => explainInstr(d, entry, byte) }
                  : {})}
              />
            }
            text={d.text}
            isPc={d.addr === pc}
            isLine={isLine}
            {...bpState(d.addr)}
            sourceRef={
              entry
                ? { label: `L${entry.line}`, title: `${entry.file}:${entry.line}`, onClick: open }
                : undefined
            }
            onClick={open}
          />
        );
      }}
    />
  );
}

function Empty({ text }: { text: string }) {
  return <div className="p-3 text-sm text-muted-foreground">{text}</div>;
}

/**
 * "Machine code / Disassembly" panel. Listing mode shows the assembler listing; Live mode
 * decodes the emulator's memory (so self-modifying code shows up).
 */
export function DisasmPanel() {
  const arch = useArch();
  const program = useSessionStore((s) => s.program);
  const snapshot = useSessionStore((s) => s.snapshot);
  const [mode, setMode] = useState<Mode>("listing");
  const [follow, setFollow] = useState(() => useSettingsStore.getState().followPc);
  const [target, setTarget] = useState<GotoReq | null>(null);
  const nonce = useRef(0);
  if (!arch) return <Empty text="No architecture." />;

  const goto = (text: string): string | undefined => {
    const regs = snapshot?.regs ?? program?.entry.regs;
    const r = resolveAddress(arch, text, regs, program?.symbols);
    if (!r.ok) return r.error;
    if (mode === "listing") {
      const found = program?.listing.some((l) => l.addr !== undefined && l.addr >= r.addr);
      if (!found) return "address is past the end of the listing";
    }
    setFollow(false);
    setTarget({ addr: r.addr, nonce: ++nonce.current });
    return undefined;
  };

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="disasm-panel" data-mode={mode}>
      <div className="flex shrink-0 items-center gap-1.5 border-b p-1">
        <fieldset className="flex gap-0.5 border-0 p-0" aria-label="Disassembly mode">
          {(["listing", "live"] as const).map((m) => (
            <Button
              key={m}
              size="xs"
              variant={mode === m ? "secondary" : "ghost"}
              aria-pressed={mode === m}
              data-testid={`mode-${m}`}
              onClick={() => setMode(m)}
            >
              {m === "listing" ? "Listing" : "Live"}
            </Button>
          ))}
        </fieldset>
        <Toggle
          size="sm"
          pressed={follow}
          onPressedChange={setFollow}
          aria-label="Follow PC"
          data-testid="follow-pc"
          className="h-6 min-w-0 px-2 text-xs"
        >
          Follow PC
        </Toggle>
        <GotoInput onGoto={goto} testId="disasm-goto" />
      </div>
      {!program ? (
        <Empty text="Assemble and load a program to see its machine code." />
      ) : mode === "listing" ? (
        <ListingView program={program} follow={follow} target={target} />
      ) : (
        <LiveView program={program} follow={follow} target={target} />
      )}
    </div>
  );
}
