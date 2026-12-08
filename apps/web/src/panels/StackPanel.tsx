import { formatValue } from "@webemu/emu-core";
import { useEffect, useMemo, useRef, useState } from "react";
import { InlineValue } from "@/components/InlineValue";
import { formatAddress } from "@/lib/address";
import { useArch } from "@/lib/hooks";
import { bytesToWord, parseField, wordToBytes } from "@/lib/inspector";
import { regValue } from "@/lib/registers";
import { useChangedSince } from "@/lib/stackDiff";
import { computeStackWindow, frameForSlot, nearestSymbol } from "@/lib/stackLayout";
import { cn } from "@/lib/utils";
import { useSessionStore } from "@/stores/sessionStore";

const WATCH_ID = "stack:main";
const DEPTHS = [4, 8, 16, 32];

/**
 * "Stack" panel: slots around the stack pointer, with SP/BP markers, return-address
 * annotations and a compact call stack. Everything arch-specific comes from `ArchPlugin.stack`.
 */
export function StackPanel() {
  const arch = useArch();
  const snapshot = useSessionStore((s) => s.snapshot);
  const program = useSessionStore((s) => s.program);
  const status = useSessionStore((s) => s.status);
  const win = useSessionStore((s) => s.memory[WATCH_ID]);
  const setMemoryWatch = useSessionStore((s) => s.setMemoryWatch);
  const removeMemoryWatch = useSessionStore((s) => s.removeMemoryWatch);
  const writeMemory = useSessionStore((s) => s.writeMemory);
  const [depth, setDepth] = useState(8);
  const [signed, setSigned] = useState(false);

  const layout = useMemo(
    () => (arch ? computeStackWindow(arch, snapshot?.regs, depth, depth) : undefined),
    [arch, snapshot?.regs, depth],
  );
  const watchAddr = layout?.watchAddr;
  const watchLen = layout?.watchLen;
  const changedSince = useChangedSince([WATCH_ID], snapshot?.steps);
  const scroller = useRef<HTMLDivElement>(null);
  const spRow = useRef<HTMLTableRowElement>(null);
  const sp = layout?.sp;
  const ready = !!snapshot && !!layout;
  // keep the SP row visible when the pointer moves or the window size changes
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll on SP / depth changes only
  useEffect(() => {
    spRow.current?.scrollIntoView?.({ block: "center" });
  }, [sp, depth]);
  // a hidden tab has no layout: centre the SP row once the panel becomes visible
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-attach when the table first renders
  useEffect(() => {
    const el = scroller.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let wasHidden = el.clientHeight === 0;
    const ro = new ResizeObserver(() => {
      if (wasHidden && el.clientHeight > 0) spRow.current?.scrollIntoView?.({ block: "center" });
      wasHidden = el.clientHeight === 0;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ready]);

  useEffect(() => {
    if (watchAddr === undefined || watchLen === undefined) return;
    void setMemoryWatch({ id: WATCH_ID, addr: watchAddr, len: watchLen });
  }, [watchAddr, watchLen, setMemoryWatch]);
  useEffect(() => () => void removeMemoryWatch(WATCH_ID), [removeMemoryWatch]);

  if (!arch) return <div className="p-3 text-sm text-muted-foreground">No architecture.</div>;
  if (!snapshot || !layout) {
    return (
      <div className="p-3 text-sm text-muted-foreground" data-testid="stack-empty">
        Assemble and load a program to see the stack.
      </div>
    );
  }

  const { slotBytes } = layout;
  const bits = slotBytes * 8;
  const bp = arch.stack.bp ? regValue(arch, snapshot.regs, arch.stack.bp) : undefined;
  const symbols = program?.symbols ?? [];
  const frames = snapshot.callStack;
  const editable = status !== "running";

  const slotBytesAt = (linear: number): Uint8Array | undefined => {
    if (!win) return undefined;
    const i = linear - win.addr;
    if (i < 0 || i + slotBytes > win.bytes.length) return undefined;
    return win.bytes.subarray(i, i + slotBytes);
  };

  /** Value of `n` stack bytes at stack offset `off` (endianness of the arch), if loaded. */
  const readStack = (off: number, n: number): bigint | undefined => {
    if (!win) return undefined;
    const i = layout.base + off - win.addr;
    if (i < 0 || i + n > win.bytes.length) return undefined;
    return bytesToWord(win.bytes.subarray(i, i + n), arch.endianness);
  };

  const commit = (linear: number, text: string): string | undefined => {
    const parsed = parseField("hex", text, bits);
    if (!parsed.ok) return parsed.error;
    void writeMemory(linear, wordToBytes(parsed.value, bits, arch.endianness));
    return undefined;
  };

  const addr = (linear: number, role: "stack" | "code" = "stack") =>
    formatAddress(arch, linear, snapshot.regs, role);

  return (
    <div className="flex h-full flex-col overflow-hidden text-sm" data-testid="stack-panel">
      <div className="flex items-center gap-2 border-b px-2 py-1 text-xs text-muted-foreground">
        <label className="flex items-center gap-1">
          Slots ±
          <select
            aria-label="Slots around SP"
            data-testid="stack-depth"
            className="rounded-sm border bg-background px-1 py-0.5 text-foreground"
            value={depth}
            onChange={(e) => setDepth(Number(e.target.value))}
          >
            {DEPTHS.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          data-testid="stack-signed"
          className="rounded-sm border px-1.5 py-0.5 text-foreground hover:bg-accent"
          onClick={() => setSigned((v) => !v)}
        >
          {signed ? "signed" : "unsigned"}
        </button>
        <span className="ml-auto">{slotBytes}-byte slots</span>
      </div>

      <div ref={scroller} className="min-h-0 flex-1 overflow-auto">
        <table className="w-full border-collapse font-mono text-xs">
          <thead className="sticky top-0 bg-background text-[10px] uppercase tracking-wider text-muted-foreground">
            <tr className="text-left">
              <th className="px-2 py-1 font-medium">Address</th>
              <th className="px-2 py-1 font-medium">Hex</th>
              <th className="px-2 py-1 font-medium">{signed ? "Signed" : "Unsigned"}</th>
              <th className="px-2 py-1 font-medium">ASCII</th>
              <th className="px-2 py-1 font-medium" />
            </tr>
          </thead>
          <tbody>
            {layout.slots.map((slot) => {
              const bytes = slotBytesAt(slot.linear);
              const value = bytes ? bytesToWord(bytes, arch.endianness) : undefined;
              const isSp = slot.k === 0;
              const isBp = bp !== undefined && Number(bp) === slot.off;
              const frame = frameForSlot(arch, snapshot.regs, frames, slot.off, readStack);
              const retTarget = frame
                ? (nearestSymbol(symbols, frame.returnAddr) ?? addr(frame.returnAddr, "code"))
                : undefined;
              const changed = changedSince(slot.linear, slotBytes);
              const notes: string[] = [];
              if (isSp) notes.push("← SP");
              if (isBp) notes.push("← BP");
              if (retTarget) notes.push(`ret → ${retTarget}`);
              return (
                <tr
                  key={slot.linear}
                  ref={isSp ? spRow : undefined}
                  data-testid={`stack-slot-${slot.k}`}
                  data-sp={isSp ? "true" : undefined}
                  data-changed={changed ? "true" : undefined}
                  className={cn(
                    "border-b border-border/40",
                    isSp && "bg-primary/10",
                    slot.k < 0 && "text-muted-foreground",
                    changed && "bg-amber-500/15 text-amber-700 dark:text-amber-200",
                  )}
                >
                  <td
                    className="whitespace-nowrap px-2 py-0.5"
                    data-testid={`stack-addr-${slot.k}`}
                  >
                    {addr(slot.linear)}
                  </td>
                  <td className="px-2 py-0.5">
                    <InlineValue
                      data-testid={`stack-value-${slot.k}`}
                      display={
                        value === undefined
                          ? "·".repeat(slotBytes * 2)
                          : formatValue(value, bits, "hex")
                      }
                      editable={editable && value !== undefined}
                      onCommit={(t) => commit(slot.linear, t)}
                      title="Double-click to edit"
                    />
                  </td>
                  <td className="px-2 py-0.5" data-testid={`stack-dec-${slot.k}`}>
                    {value === undefined ? "" : formatValue(value, bits, signed ? "sdec" : "udec")}
                  </td>
                  <td className="px-2 py-0.5 tracking-widest">
                    {bytes
                      ? Array.from(bytes, (b) =>
                          b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : "·",
                        ).join("")
                      : ""}
                  </td>
                  <td
                    className="whitespace-nowrap px-2 py-0.5 text-primary"
                    data-testid={`stack-note-${slot.k}`}
                  >
                    {notes.join("  ")}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>

        <section className="border-t px-2 py-1.5" data-testid="stack-callstack">
          <h3 className="mb-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
            Call stack
          </h3>
          {frames.length === 0 ? (
            <div className="text-xs text-muted-foreground">No active calls.</div>
          ) : (
            <ol className="flex flex-col gap-0.5 font-mono text-xs">
              {[...frames].reverse().map((f, i) => (
                <li
                  key={`${f.sp}-${f.target}`}
                  data-testid={`frame-${i}`}
                  className="flex items-baseline gap-2"
                >
                  <span className="text-muted-foreground">#{frames.length - 1 - i}</span>
                  <span className="font-medium">
                    {nearestSymbol(symbols, f.target) ?? addr(f.target, "code")}
                  </span>
                  <span className="text-muted-foreground">
                    returns to {addr(f.returnAddr, "code")}
                    {nearestSymbol(symbols, f.returnAddr)
                      ? ` (${nearestSymbol(symbols, f.returnAddr)})`
                      : ""}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </div>
  );
}
