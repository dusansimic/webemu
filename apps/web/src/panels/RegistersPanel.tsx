import { formatValue } from "@webemu/emu-core";
import { InlineValue } from "@/components/InlineValue";
import { useArch } from "@/lib/hooks";
import { parseField } from "@/lib/inspector";
import { byteSplit, isChanged, regDesc, regValue, resolveWrite } from "@/lib/registers";
import { cn } from "@/lib/utils";
import { useInspectorStore } from "@/stores/inspectorStore";
import { useSessionStore } from "@/stores/sessionStore";

/**
 * "Registers" panel: grid from `arch.registerLayout`. 8-bit alias pairs
 * (shift 8 / shift 0, found through `RegisterDesc.aliasOf`) render as `H|L`.
 * The label opens the full register in the inspector; each half opens that half.
 */
export function RegistersPanel() {
  const arch = useArch();
  const snapshot = useSessionStore((s) => s.snapshot);
  const target = useInspectorStore((s) => s.target);
  const setTarget = useInspectorStore((s) => s.setTarget);
  const setRegister = useSessionStore((s) => s.setRegister);
  if (!arch) return <div className="p-3 text-sm text-muted-foreground">No architecture.</div>;

  const selected = target?.kind === "register" ? target.id : undefined;

  const commit = (id: string, bits: number, text: string): string | undefined => {
    const parsed = parseField("hex", text, bits);
    if (!parsed.ok) return parsed.error;
    const w = resolveWrite(arch, snapshot, id, parsed.value);
    if (!w) return "cannot write register";
    void setRegister(w.id, w.value);
    return undefined;
  };

  return (
    <div className="flex h-full flex-col gap-3 overflow-auto p-2" data-testid="registers-panel">
      {arch.registerLayout.map((group) => (
        <section key={group.title} className="flex flex-col gap-1">
          <h3 className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
            {group.title}
          </h3>
          {group.rows.map((row) => (
            <div key={row.join(",")} className="flex flex-wrap gap-1.5">
              {row.map((id) => {
                const desc = regDesc(arch, id);
                if (!desc) return null;
                const split = byteSplit(arch, id);
                const value = regValue(arch, snapshot?.regs, id);
                const changed = isChanged(arch, snapshot, id);
                const dashes = "·".repeat(Math.ceil(desc.bits / 4));
                const hex = (v: bigint | undefined, bits: number) =>
                  v === undefined ? "·".repeat(Math.ceil(bits / 4)) : formatValue(v, bits, "hex");
                return (
                  <div
                    key={id}
                    data-testid={`reg-${id}`}
                    data-changed={changed ? "true" : undefined}
                    data-selected={selected === id ? "true" : undefined}
                    title={desc.description ?? desc.name}
                    className={cn(
                      "flex min-w-[5.5rem] items-center gap-2 rounded-md border bg-card px-2 py-1",
                      changed &&
                        "border-amber-500/70 bg-amber-500/15 text-amber-700 dark:text-amber-200",
                      selected === id && "ring-1 ring-ring",
                    )}
                  >
                    <button
                      type="button"
                      data-testid={`reg-${id}-label`}
                      title={`Inspect ${desc.name}`}
                      onClick={() => setTarget({ kind: "register", id })}
                      className="min-w-7 shrink-0 cursor-pointer text-left text-xs font-semibold text-muted-foreground hover:text-foreground"
                    >
                      {desc.name}
                    </button>
                    {split ? (
                      <span className="flex items-center font-mono text-sm">
                        {split.map((half, i) => (
                          <span key={half.id} className="flex items-center">
                            {i === 1 && <span className="px-0.5 text-muted-foreground">|</span>}
                            <InlineValue
                              data-testid={`reg-${half.id}`}
                              data-selected={selected === half.id ? "true" : undefined}
                              className={cn(selected === half.id && "rounded-sm ring-1 ring-ring")}
                              display={hex(regValue(arch, snapshot?.regs, half.id), half.bits)}
                              editable={half.editable && !!snapshot}
                              onClick={() => setTarget({ kind: "register", id: half.id })}
                              onCommit={(t) => commit(half.id, half.bits, t)}
                              title={`${half.name} (double-click to edit)`}
                            />
                          </span>
                        ))}
                      </span>
                    ) : (
                      <InlineValue
                        data-testid={`reg-${id}-value`}
                        display={value === undefined ? dashes : hex(value, desc.bits)}
                        editable={desc.editable && !!snapshot}
                        onClick={() => setTarget({ kind: "register", id })}
                        onCommit={(t) => commit(id, desc.bits, t)}
                        title="Click to inspect, double-click to edit"
                      />
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}
