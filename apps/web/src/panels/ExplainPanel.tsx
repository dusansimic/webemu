import type { DecodedInstr } from "@webemu/emu-core";
import { useEffect, useMemo, useState } from "react";
import { InstrBytes } from "@/components/InstrBytes";
import { segmentFor } from "@/lib/address";
import { explainStep } from "@/lib/explain";
import { useArch } from "@/lib/hooks";
import { cn } from "@/lib/utils";
import { useInstructionStore } from "@/stores/instructionStore";
import { useSessionStore } from "@/stores/sessionStore";

/**
 * "Explain" panel (ALU view / flag analyser): the last executed instruction, the registers it
 * touched before → after and every flag that flipped with a short reason. All metadata comes
 * from the ArchPlugin; flag explanations are keyed by flag role, not by name.
 */
export function ExplainPanel() {
  const arch = useArch();
  const snapshot = useSessionStore((s) => s.snapshot);
  const prev = useSessionStore((s) => s.prevSnapshot);
  const disassemble = useSessionStore((s) => s.disassemble);
  const [instr, setInstr] = useState<{ steps: number; decoded: DecodedInstr | undefined }>();

  const delta = snapshot && prev ? snapshot.steps - prev.steps : 0;
  const prevPc = prev?.pc;
  const prevSegment = arch && prev ? segmentFor(arch, prev.regs, "code") : undefined;
  const steps = snapshot?.steps;
  useEffect(() => {
    if (delta !== 1 || prevPc === undefined || steps === undefined) {
      setInstr(undefined);
      return;
    }
    let live = true;
    void disassemble(prevPc, 1, prevSegment).then((list) => {
      if (live) setInstr({ steps, decoded: list[0] });
    });
    return () => {
      live = false;
    };
  }, [delta, prevPc, prevSegment, steps, disassemble]);

  const decoded = instr && instr.steps === steps ? instr.decoded : undefined;
  const ex = useMemo(
    () =>
      arch && snapshot && prev && delta !== 0 ? explainStep(arch, prev, snapshot, decoded) : null,
    [arch, snapshot, prev, delta, decoded],
  );

  if (!arch) return <div className="p-3 text-sm text-muted-foreground">No architecture.</div>;
  if (!snapshot || !prev) {
    return (
      <div className="p-3 text-sm text-muted-foreground" data-testid="explain-empty">
        Step an instruction (F8) to see what it did.
      </div>
    );
  }
  if (!ex) return null;

  const stepBack = delta < 0;
  const multi = delta > 1;
  return (
    <div
      className="flex h-full flex-col gap-3 overflow-auto p-3 text-sm"
      data-testid="explain-panel"
    >
      <section>
        <h3 className="mb-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
          {stepBack ? "Stepped back" : multi ? `Last ${delta} instructions` : "Last instruction"}
        </h3>
        {decoded && (
          <div className="font-mono" data-testid="explain-instr">
            <span className="text-muted-foreground">
              <InstrBytes
                bytes={decoded.bytes}
                {...(arch.disassembler.breakdown && prev && prevPc !== undefined
                  ? {
                      onExplain: (byte: number | undefined) =>
                        useInstructionStore.getState().open({
                          addr: prevPc,
                          bytes: decoded.bytes,
                          ...(prevSegment !== undefined && { segment: prevSegment }),
                          regs: prev.regs,
                          // The values are from before the step: they are the ones it used.
                          atPc: true,
                          ...(byte !== undefined && { byte }),
                        }),
                    }
                  : {})}
              />
            </span>{" "}
            <span className="font-semibold text-amber-700 dark:text-amber-200">{decoded.text}</span>
          </div>
        )}
        {!decoded && (
          <div className="text-xs text-muted-foreground" data-testid="explain-instr">
            {stepBack
              ? "State restored from the journal; the differences shown are those undone."
              : multi
                ? "Several instructions ran since the last snapshot; showing the combined effect."
                : "Instruction unavailable."}
          </div>
        )}
      </section>

      <section>
        <h3 className="mb-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
          Registers (before → after)
        </h3>
        {ex.regs.length === 0 ? (
          <p className="text-xs text-muted-foreground">No register involved.</p>
        ) : (
          <table className="w-full font-mono text-xs" data-testid="explain-regs">
            <tbody>
              {ex.regs.map((r) => (
                <tr
                  key={r.id}
                  data-testid={`explain-reg-${r.id}`}
                  data-changed={r.changed ? "true" : undefined}
                  className={cn(r.changed && "text-amber-700 dark:text-amber-200")}
                >
                  <td className="w-14 py-0.5 font-sans font-semibold text-muted-foreground">
                    {r.name}
                  </td>
                  <td className="py-0.5">
                    {r.before} → {r.after}
                    {r.parts.map((p) => (
                      <span key={p.id} className="ml-3 text-muted-foreground">
                        {p.name} {p.before}→{p.after}
                      </span>
                    ))}
                    {!r.changed && (
                      <span className="ml-2 font-sans text-muted-foreground">unchanged</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section>
        <h3 className="mb-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
          Flags changed
        </h3>
        {arch.flags.length === 0 ? (
          <p className="text-xs text-muted-foreground">This architecture has no flags.</p>
        ) : ex.flags.length === 0 ? (
          <p className="text-xs text-muted-foreground" data-testid="explain-noflags">
            No flag changed.
          </p>
        ) : (
          <table className="w-full text-xs" data-testid="explain-flags">
            <tbody>
              {ex.flags.map((f) => (
                <tr key={f.flag.id} data-testid={`explain-flag-${f.flag.id}`} className="align-top">
                  <td className="w-10 py-1 font-mono font-semibold">{f.flag.id}</td>
                  <td className="w-14 py-1 font-mono text-amber-700 dark:text-amber-200">
                    {f.before}→{f.after}
                  </td>
                  <td className="py-1 text-muted-foreground">{f.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <p className="mt-auto text-[10px] text-muted-foreground">
        Memory writes are not part of the snapshot and are not shown here (see the Memory panel).
      </p>
    </div>
  );
}
