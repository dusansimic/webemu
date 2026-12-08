import type { AsmSymbol } from "@webemu/emu-core";
import { ChevronRight, Pencil } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatAddress } from "@/lib/address";
import { useArch } from "@/lib/hooks";
import { useChangedSince } from "@/lib/stackDiff";
import { cn } from "@/lib/utils";
import {
  clampElements,
  DEFAULT_VAR_FORMAT,
  defaultElements,
  editText,
  formatElements,
  parseVarInput,
  planWatches,
  VAR_FORMATS,
  type VarFormat,
  type VarSpan,
  varTypeName,
} from "@/lib/variables";
import { useInspectorStore } from "@/stores/inspectorStore";
import { useProjectStore } from "@/stores/projectStore";
import { useSessionStore } from "@/stores/sessionStore";

interface VarRow {
  sym: AsmSymbol;
  addr: number;
  elements: number;
  format: VarFormat;
}

const isFormat = (f: string | undefined): f is VarFormat => VAR_FORMATS.some((x) => x.value === f);

/** "Variables" panel (emu8086 variables window): `var` symbols of the loaded program. */
export function VariablesPanel() {
  const arch = useArch();
  const program = useSessionStore((s) => s.program);
  const snapshot = useSessionStore((s) => s.snapshot);
  const status = useSessionStore((s) => s.status);
  const memory = useSessionStore((s) => s.memory);
  const setMemoryWatch = useSessionStore((s) => s.setMemoryWatch);
  const removeMemoryWatch = useSessionStore((s) => s.removeMemoryWatch);
  const writeMemory = useSessionStore((s) => s.writeMemory);
  const vars = useProjectStore((s) => s.prefs.vars);
  const setVarPref = useProjectStore((s) => s.setVarPref);
  const setTarget = useInspectorStore((s) => s.setTarget);
  const [editing, setEditing] = useState<VarRow | null>(null);
  const [constsOpen, setConstsOpen] = useState(false);

  const rows: VarRow[] = useMemo(() => {
    if (!program) return [];
    return program.symbols
      .filter((s) => s.kind === "var" && s.addr !== undefined)
      .map((sym) => {
        const pref = vars[sym.name];
        return {
          sym,
          addr: sym.addr ?? 0,
          elements: clampElements(pref?.count ?? defaultElements(sym)),
          format: isFormat(pref?.format) ? pref.format : DEFAULT_VAR_FORMAT,
        };
      });
  }, [program, vars]);
  const consts = useMemo(
    () => program?.symbols.filter((s) => s.kind === "const" && s.value !== undefined) ?? [],
    [program],
  );

  const plan = useMemo(() => {
    const spans: VarSpan[] = rows.map((r) => ({
      name: r.sym.name,
      addr: r.addr,
      len: r.elements * r.sym.elemBytes,
    }));
    return planWatches(spans);
  }, [rows]);
  const planKey = plan.map((p) => `${p.id}:${p.addr}:${p.len}`).join(",");
  const prevCount = useRef(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `planKey` stands for `plan`
  useEffect(() => {
    for (const w of plan) void setMemoryWatch(w);
    for (let i = plan.length; i < prevCount.current; i++) void removeMemoryWatch(`variables:${i}`);
    prevCount.current = plan.length;
  }, [planKey, setMemoryWatch, removeMemoryWatch]);
  useEffect(
    () => () => {
      for (let i = 0; i < prevCount.current; i++) void removeMemoryWatch(`variables:${i}`);
      prevCount.current = 0;
    },
    [removeMemoryWatch],
  );
  const changedSince = useChangedSince(
    plan.map((p) => p.id),
    snapshot?.steps,
  );

  if (!arch) return <div className="p-3 text-sm text-muted-foreground">No architecture.</div>;
  if (!program) {
    return (
      <div className="p-3 text-sm text-muted-foreground" data-testid="variables-empty">
        Assemble and load a program to see its variables.
      </div>
    );
  }

  const bytesOf = (r: VarRow): Uint8Array | undefined => {
    const len = r.elements * r.sym.elemBytes;
    for (const w of plan) {
      if (r.addr >= w.addr && r.addr + len <= w.addr + w.len) {
        const data = memory[w.id];
        if (!data) return undefined;
        const i = r.addr - data.addr;
        return i >= 0 && i + len <= data.bytes.length ? data.bytes.subarray(i, i + len) : undefined;
      }
    }
    return undefined;
  };

  const symbolSegments = program.metadata?.symbolSegments as
    | Record<string, { seg: number; off: number }>
    | undefined;
  const addressText = (r: VarRow): string => {
    const logical = symbolSegments?.[r.sym.name];
    if (logical && arch.addressing.formatLogical) {
      return arch.addressing.formatLogical(logical.seg, logical.off);
    }
    return formatAddress(arch, r.addr, snapshot?.regs, "data");
  };

  const select = (r: VarRow) => {
    const bits = r.sym.elemBytes * 8;
    if (bits === 8 || bits === 16 || bits === 32 || bits === 64) {
      setTarget({ kind: "memory", addr: r.addr, bits });
    }
  };

  const canEdit = status !== "running" && !!snapshot;
  const sourceOf = (r: VarRow) => ({
    bytes: bytesOf(r),
    elemBytes: r.sym.elemBytes,
    elements: r.elements,
    endianness: arch.endianness,
  });

  return (
    <div className="flex h-full flex-col overflow-auto text-sm" data-testid="variables-panel">
      {rows.length === 0 ? (
        <div className="p-3 text-xs text-muted-foreground" data-testid="variables-none">
          This program defines no variables.
        </div>
      ) : (
        <table className="w-full border-collapse text-xs">
          <thead className="sticky top-0 bg-background text-[10px] uppercase tracking-wider text-muted-foreground">
            <tr className="text-left">
              <th className="px-2 py-1 font-medium">Name</th>
              <th className="px-2 py-1 font-medium">Address</th>
              <th className="px-2 py-1 font-medium">Type</th>
              <th className="px-2 py-1 font-medium">Elements</th>
              <th className="px-2 py-1 font-medium">Format</th>
              <th className="px-2 py-1 font-medium">Value</th>
              <th className="px-2 py-1" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const changed = changedSince(r.addr, r.elements * r.sym.elemBytes);
              const text = formatElements(sourceOf(r), r.format);
              return (
                <tr
                  key={r.sym.name}
                  data-testid={`var-row-${r.sym.name}`}
                  data-changed={changed ? "true" : undefined}
                  className={cn(
                    "cursor-default border-b border-border/40 align-top hover:bg-accent/40",
                    changed && "bg-amber-500/15 text-amber-700 dark:text-amber-200",
                  )}
                  onClick={() => select(r)}
                >
                  <td className="px-2 py-1 font-mono font-medium">{r.sym.name}</td>
                  <td
                    className="whitespace-nowrap px-2 py-1 font-mono"
                    data-testid={`var-addr-${r.sym.name}`}
                  >
                    {addressText(r)}
                  </td>
                  <td className="px-2 py-1 text-muted-foreground">
                    {varTypeName(r.sym.elemBytes)}
                  </td>
                  <td className="px-2 py-1">
                    <ElementsInput
                      name={r.sym.name}
                      value={r.elements}
                      onChange={(n) => setVarPref(r.sym.name, { count: n })}
                    />
                  </td>
                  <td className="px-2 py-1">
                    <select
                      aria-label={`Format of ${r.sym.name}`}
                      data-testid={`var-format-${r.sym.name}`}
                      className="rounded-sm border bg-background px-1 py-0.5"
                      value={r.format}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) =>
                        setVarPref(r.sym.name, { format: e.target.value as VarFormat })
                      }
                    >
                      {VAR_FORMATS.map((f) => (
                        <option key={f.value} value={f.value}>
                          {f.label}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td
                    className="break-all px-2 py-1 font-mono"
                    data-testid={`var-value-${r.sym.name}`}
                    title={canEdit ? "Double-click to edit" : undefined}
                    onDoubleClick={() => canEdit && setEditing(r)}
                  >
                    {text}
                  </td>
                  <td className="px-1 py-0.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`Edit ${r.sym.name}`}
                      data-testid={`var-edit-${r.sym.name}`}
                      disabled={!canEdit}
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditing(r);
                      }}
                    >
                      <Pencil />
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {consts.length > 0 && (
        <section className="border-t" data-testid="variables-consts">
          <button
            type="button"
            className="flex w-full items-center gap-1 px-2 py-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground hover:text-foreground"
            aria-expanded={constsOpen}
            onClick={() => setConstsOpen((v) => !v)}
          >
            <ChevronRight
              className={cn("size-3 transition-transform", constsOpen && "rotate-90")}
            />
            Constants ({consts.length})
          </button>
          {constsOpen && (
            <table className="w-full font-mono text-xs">
              <tbody>
                {consts.map((c) => (
                  <tr
                    key={c.name}
                    data-testid={`const-${c.name}`}
                    className="border-t border-border/40"
                  >
                    <td className="px-2 py-0.5 font-medium">{c.name}</td>
                    <td className="px-2 py-0.5">
                      {String(c.value)}{" "}
                      <span className="text-muted-foreground">
                        (0x{(c.value ?? 0n).toString(16).toUpperCase()})
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}

      {editing && (
        <EditDialog
          row={editing}
          initial={editText(sourceOf(editing), editing.format)}
          onClose={() => setEditing(null)}
          onWrite={(text) => {
            const parsed = parseVarInput(text, editing.sym.elemBytes, arch.endianness);
            if (!parsed.ok) return parsed.error;
            void writeMemory(editing.addr, parsed.bytes);
            return undefined;
          }}
        />
      )}
    </div>
  );
}

function ElementsInput({
  name,
  value,
  onChange,
}: {
  name: string;
  value: number;
  onChange: (n: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      type="number"
      min={1}
      aria-label={`Elements of ${name}`}
      data-testid={`var-elements-${name}`}
      className="w-14 rounded-sm border bg-background px-1 py-0.5 font-mono"
      value={draft ?? value}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => {
        setDraft(e.target.value);
        const n = Number.parseInt(e.target.value, 10);
        if (Number.isFinite(n) && n >= 1) onChange(clampElements(n));
      }}
      onBlur={() => setDraft(null)}
    />
  );
}

function EditDialog({
  row,
  initial,
  onClose,
  onWrite,
}: {
  row: VarRow;
  initial: string;
  onClose: () => void;
  onWrite: (text: string) => string | undefined;
}) {
  const [text, setText] = useState(initial);
  const [error, setError] = useState<string>();
  const submit = () => {
    const err = onWrite(text);
    if (err) setError(err);
    else onClose();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent data-testid="var-edit-dialog">
        <DialogHeader>
          <DialogTitle>Edit {row.sym.name}</DialogTitle>
          <DialogDescription>
            A number in any radix (<code>1Ah</code>, <code>0x1A</code>, <code>101b</code>), an
            expression (<code>5 + 2</code>), a list (<code>1, 2, 3</code>) or a string (
            <code>'hello', 0</code>). Each item is stored as a {varTypeName(row.sym.elemBytes)}.
          </DialogDescription>
        </DialogHeader>
        <input
          autoFocus
          data-testid="var-edit-input"
          aria-label="New value"
          aria-invalid={error ? true : undefined}
          spellCheck={false}
          className={cn(
            "w-full rounded-md border bg-background px-2 py-1 font-mono text-sm",
            error && "border-destructive",
          )}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setError(undefined);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") submit();
          }}
        />
        {error && (
          <p className="text-xs text-destructive" data-testid="var-edit-error">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" data-testid="var-edit-ok" onClick={submit}>
            Write
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
