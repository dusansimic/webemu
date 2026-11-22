import { formatValue, maskBits } from "@webemu/emu-core";
import { useEffect, useState } from "react";
import { InlineValue } from "@/components/InlineValue";
import { formatAddress } from "@/lib/address";
import { useArch } from "@/lib/hooks";
import {
  bytesToWord,
  INSPECTOR_FIELDS,
  type InspectorField,
  parseField,
  wordToBytes,
} from "@/lib/inspector";
import { aliasesOf, regDesc, regValue, resolveWrite } from "@/lib/registers";
import { cn } from "@/lib/utils";
import { useInspectorStore } from "@/stores/inspectorStore";
import { useSessionStore } from "@/stores/sessionStore";

interface Inspected {
  label: string;
  bits: number;
  value: bigint | undefined;
  previous: bigint | undefined;
  editable: boolean;
  commit(v: bigint): void;
}

function useInspected(): Inspected | undefined {
  const arch = useArch();
  const target = useInspectorStore((s) => s.target);
  const snapshot = useSessionStore((s) => s.snapshot);
  const prevSnap = useSessionStore((s) => s.prevSnapshot);
  const setRegister = useSessionStore((s) => s.setRegister);
  const readMemory = useSessionStore((s) => s.readMemory);
  const writeMemory = useSessionStore((s) => s.writeMemory);
  const [mem, setMem] = useState<{ value?: bigint; previous?: bigint }>({});

  const memKey = target?.kind === "memory" ? `${target.addr}:${target.bits}` : null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh whenever the machine state changes
  useEffect(() => {
    if (target?.kind !== "memory" || !arch) {
      setMem({});
      return;
    }
    let live = true;
    readMemory(target.addr, target.bits / 8)
      .then((bytes) => {
        if (!live) return;
        const v = bytesToWord(bytes, arch.endianness);
        setMem((m) => ({
          value: v,
          previous: m.value !== undefined && m.value !== v ? m.value : m.previous,
        }));
      })
      .catch(() => live && setMem({}));
    return () => {
      live = false;
    };
  }, [memKey, snapshot, arch]);

  if (!arch) return undefined;
  const t = target ?? { kind: "register" as const, id: arch.pcRegister };
  if (t.kind === "memory") {
    return {
      label: `memory @ ${formatAddress(arch, t.addr, snapshot?.regs, "data")} (${t.bits} bit)`,
      bits: t.bits,
      value: mem.value,
      previous: mem.previous,
      editable: true,
      commit: (v) => void writeMemory(t.addr, wordToBytes(v, t.bits, arch.endianness)),
    };
  }
  const desc = regDesc(arch, t.id);
  if (!desc) return undefined;
  return {
    label: desc.name,
    bits: desc.bits,
    value: regValue(arch, snapshot?.regs, t.id),
    previous: regValue(arch, prevSnap?.regs, t.id),
    editable: desc.editable && !!snapshot,
    commit: (v) => {
      const w = resolveWrite(arch, snapshot, t.id, v);
      if (w) void setRegister(w.id, w.value);
    },
  };
}

function fmt(v: bigint | undefined, bits: number, f: InspectorField): string {
  if (v === undefined) return "—";
  return formatValue(v, bits, f, { groupBin: f === "bin" });
}

/** "Register Inspector": every representation of one register or memory word, all editable. */
export function InspectorPanel() {
  const arch = useArch();
  const target = useInspectorStore((s) => s.target);
  const setTarget = useInspectorStore((s) => s.setTarget);
  const snapshot = useSessionStore((s) => s.snapshot);
  const item = useInspected();
  if (!arch || !item) {
    return <div className="p-3 text-sm text-muted-foreground">Select a register.</div>;
  }
  const { bits, value } = item;
  const regId = target?.kind === "memory" ? undefined : (target?.id ?? arch.pcRegister);
  const desc = regId ? regDesc(arch, regId) : undefined;
  const subs = regId ? aliasesOf(arch, regId) : [];
  const parent = desc?.aliasOf ? regDesc(arch, desc.aliasOf.parent) : undefined;
  const siblings = parent ? aliasesOf(arch, parent.id).filter((a) => a.id !== regId) : [];
  const chips = [...(parent ? [parent] : []), ...subs, ...siblings];

  const commitField = (f: InspectorField) => (text: string) => {
    const r = parseField(f, text, bits);
    if (!r.ok) return r.error;
    item.commit(r.value);
    return undefined;
  };

  return (
    <div
      className="flex h-full flex-col gap-3 overflow-auto p-3 text-sm"
      data-testid="inspector-panel"
    >
      <div className="flex items-baseline justify-between">
        <h3 className="font-semibold" data-testid="inspector-title">
          {item.label}
        </h3>
        <span className="text-xs text-muted-foreground">{bits} bit</span>
      </div>

      <div className="grid grid-cols-[5rem_1fr] items-center gap-x-2 gap-y-1">
        {INSPECTOR_FIELDS.map(({ fmt: f, label }) => (
          <div key={f} className="contents">
            <span className="text-xs text-muted-foreground">{label}</span>
            <InlineValue
              data-testid={`inspector-${f}`}
              display={fmt(value, bits, f)}
              editText={value === undefined ? "" : formatValue(value, bits, f, { pad: false })}
              editable={item.editable && value !== undefined}
              onCommit={commitField(f)}
              className="rounded-sm px-1 hover:bg-accent"
              title="Double-click to edit"
            />
          </div>
        ))}
        <span className="text-xs text-muted-foreground">ASCII</span>
        <span className="px-1 font-mono" data-testid="inspector-ascii">
          {value === undefined ? "—" : formatValue(value, bits, "ascii")}
        </span>
      </div>

      <div>
        <div className="mb-1 text-xs text-muted-foreground">Bits (click to toggle)</div>
        <div className="flex flex-wrap gap-x-2 gap-y-1" data-testid="inspector-bits">
          {Array.from({ length: Math.ceil(bits / 4) }, (_, g) => Math.ceil(bits / 4) - 1 - g).map(
            (nib) => (
              <div key={nib} className="flex gap-px">
                {[3, 2, 1, 0].map((o) => {
                  const idx = nib * 4 + o;
                  if (idx >= bits) return null;
                  const on = value !== undefined && ((value >> BigInt(idx)) & 1n) === 1n;
                  return (
                    <button
                      key={idx}
                      type="button"
                      data-testid={`bit-${idx}`}
                      data-on={on ? "1" : "0"}
                      disabled={!item.editable || value === undefined}
                      onClick={() =>
                        value !== undefined &&
                        item.commit(maskBits(value ^ (1n << BigInt(idx)), bits))
                      }
                      className={cn(
                        "flex w-5 flex-col items-center rounded-sm border font-mono text-xs leading-tight",
                        on ? "border-primary/70 bg-primary/20" : "bg-card text-muted-foreground",
                      )}
                    >
                      <span>{on ? 1 : 0}</span>
                      <span className="text-[8px] opacity-60">{idx}</span>
                    </button>
                  );
                })}
              </div>
            ),
          )}
        </div>
      </div>

      {item.previous !== undefined && item.previous !== value && (
        <div className="text-xs" data-testid="inspector-previous">
          <span className="text-muted-foreground">Previous: </span>
          <span className="font-mono">
            {fmt(item.previous, bits, "hex")} ({fmt(item.previous, bits, "udec")})
          </span>
        </div>
      )}

      {chips.length > 0 && (
        <div data-testid="inspector-subregs">
          <div className="mb-1 text-xs text-muted-foreground">
            {parent ? "Parent / siblings" : "Sub-registers"}
          </div>
          <div className="flex flex-wrap gap-1">
            {chips.map((c) => (
              <button
                key={c.id}
                type="button"
                className="rounded-md border bg-card px-2 py-0.5 font-mono text-xs hover:bg-accent"
                onClick={() => setTarget({ kind: "register", id: c.id })}
              >
                {c.name}{" "}
                <span className="text-muted-foreground">
                  {fmt(regValue(arch, snapshot?.regs, c.id), c.bits, "hex")}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
