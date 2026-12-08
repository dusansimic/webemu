import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useArch } from "@/lib/hooks";
import { regValue } from "@/lib/registers";
import { cn } from "@/lib/utils";
import { useSessionStore } from "@/stores/sessionStore";

/** "Flags" panel: one box per `arch.flags` entry (MSB first). Click toggles the bit. */
export function FlagsPanel() {
  const arch = useArch();
  const snapshot = useSessionStore((s) => s.snapshot);
  const prev = useSessionStore((s) => s.prevSnapshot);
  const setRegister = useSessionStore((s) => s.setRegister);
  if (!arch) return null;
  if (arch.flags.length === 0) {
    return <div className="p-3 text-sm text-muted-foreground">This architecture has no flags.</div>;
  }
  const flags = [...arch.flags].sort((a, b) => b.bit - a.bit);
  const bitOf = (regs: Record<string, bigint> | undefined, reg: string, bit: number) => {
    const v = regValue(arch, regs, reg);
    return v === undefined ? undefined : Number((v >> BigInt(bit)) & 1n);
  };

  return (
    <div
      className="flex h-full flex-wrap content-start gap-1.5 overflow-auto p-2"
      data-testid="flags-panel"
    >
      {flags.map((f) => {
        const val = bitOf(snapshot?.regs, f.register, f.bit);
        const before = bitOf(prev?.regs, f.register, f.bit);
        const changed = val !== undefined && before !== undefined && val !== before;
        return (
          <Tooltip key={f.id}>
            <TooltipTrigger asChild>
              <button
                type="button"
                data-testid={`flag-${f.id}`}
                data-value={val}
                data-changed={changed ? "true" : undefined}
                disabled={val === undefined}
                onClick={() => {
                  const cur = snapshot?.regs[f.register];
                  if (cur !== undefined) void setRegister(f.register, cur ^ (1n << BigInt(f.bit)));
                }}
                className={cn(
                  "flex w-10 shrink-0 flex-col items-center rounded-md border bg-card py-0.5 font-mono",
                  val === 1 &&
                    "border-emerald-500/60 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
                  changed &&
                    "border-amber-500/70 bg-amber-500/20 text-amber-700 dark:text-amber-200",
                )}
              >
                <span className="text-xs font-semibold">{f.id}</span>
                <span className="text-sm">{val ?? "·"}</span>
              </button>
            </TooltipTrigger>
            <TooltipContent>
              {f.name} (bit {f.bit}): {f.description}
            </TooltipContent>
          </Tooltip>
        );
      })}
    </div>
  );
}
