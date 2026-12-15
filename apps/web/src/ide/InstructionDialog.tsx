import type { ArchPlugin, InstrAddress } from "@webemu/emu-core";
import { useEffect, useMemo, useRef, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useArch } from "@/lib/hooks";
import {
  bitsText,
  buildSections,
  formatTerm,
  hexH,
  locateByte,
  PART_COLORS,
  type Section,
  symbolAt,
} from "@/lib/instrExplain";
import { hexByte } from "@/lib/memoryView";
import { cn } from "@/lib/utils";
import { type InstructionRequest, useInstructionStore } from "@/stores/instructionStore";
import { useMemoryViewStore } from "@/stores/memoryViewStore";
import { useSessionStore } from "@/stores/sessionStore";

const ROLE_TITLE: Record<InstrAddress["role"], string> = {
  target: "Target address",
  operand: "Memory operand",
  pointer: "Pointer address (the instruction reads its target from here)",
  vector: "Interrupt vector",
};

type Active = { section: number; part: number } | undefined;

/**
 * Explains the bytes of one instruction row, one section for each instruction. All architecture
 * knowledge comes from `arch.disassembler.breakdown`; this component only shows it.
 */
export function InstructionDialog() {
  const request = useInstructionStore((s) => s.request);
  const close = useInstructionStore((s) => s.close);
  const returnTo = useRef<HTMLElement | null>(null);
  const viaLink = useRef(false);

  // Remember what had focus when the dialog opened (the byte button). The store calls us
  // before React renders, so the dialog has not taken the focus yet.
  useEffect(
    () =>
      useInstructionStore.subscribe((s, prev) => {
        if (s.request && !prev.request) {
          returnTo.current =
            document.activeElement instanceof HTMLElement ? document.activeElement : null;
        }
      }),
    [],
  );

  return (
    <Dialog open={request !== null} onOpenChange={(open) => !open && close()}>
      <DialogContent
        data-testid="instruction-dialog"
        className="max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)] gap-3 sm:max-w-2xl"
        onCloseAutoFocus={(e) => {
          // Radix would focus a trigger. There is none: we decide where the focus goes.
          e.preventDefault();
          if (viaLink.current) {
            viaLink.current = false;
            return;
          }
          const el = returnTo.current;
          if (el?.isConnected) el.focus({ preventScroll: true });
        }}
      >
        {request && (
          <DialogBody
            key={request.id}
            request={request}
            onLink={(addr, size) => {
              viaLink.current = true;
              close();
              useMemoryViewStore.getState().show(addr, size);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function DialogBody({
  request,
  onLink,
}: {
  request: InstructionRequest & { id: number };
  onLink: (addr: number, size: number) => void;
}) {
  const arch = useArch();
  const program = useSessionStore((s) => s.program);
  const breakdown = arch?.disassembler.breakdown;
  const sections = useMemo(
    () =>
      breakdown
        ? buildSections(request, (b, a, c) => breakdown.call(arch?.disassembler, b, a, c))
        : { list: [], skipped: 0 },
    [request, breakdown, arch],
  );
  const initial = useMemo(
    () => (request.byte === undefined ? undefined : locateByte(sections.list, request.byte)),
    [request.byte, sections],
  );
  const [active, setActive] = useState<Active>(initial);
  const bodyRef = useRef<HTMLDivElement>(null);

  // Scroll the clicked part into view (and again when another byte is chosen).
  useEffect(() => {
    if (!active) return;
    const el = bodyRef.current?.querySelector<HTMLElement>(
      `[data-part-id="${active.section}:${active.part}"]`,
    );
    el?.scrollIntoView?.({ block: "nearest" });
  }, [active]);

  if (!arch) return null;
  const first = sections.list[0];
  const title =
    sections.list.length === 1 && first
      ? first.breakdown.instr.text
      : `${sections.list.length} instructions`;
  const where = arch.addressing.format(request.addr, {
    ...(request.segment !== undefined && { segment: request.segment }),
  });
  const src = request.source ? ` · ${request.source.file} line ${request.source.line}` : "";

  return (
    <>
      <div className="flex flex-col gap-1.5 pr-8">
        <DialogTitle className="font-mono">{title}</DialogTitle>
        <DialogDescription>
          Machine code at {where}
          {src}
        </DialogDescription>
      </div>
      <div ref={bodyRef} className="-mx-1 flex min-h-0 flex-col gap-5 overflow-y-auto px-1 pb-1">
        {sections.list.map((s, i) => (
          <SectionView
            key={s.offset}
            index={i}
            section={s}
            request={request}
            arch={arch}
            heading={sections.list.length > 1}
            active={active}
            setActive={setActive}
            symbols={program?.symbols}
            onLink={onLink}
          />
        ))}
        {sections.skipped > 0 && (
          <p className="text-xs text-muted-foreground" data-testid="instr-skipped">
            {sections.skipped} more bytes are not explained.
          </p>
        )}
        {sections.list.length === 0 && (
          <p className="text-sm text-muted-foreground">
            This architecture cannot explain machine code yet.
          </p>
        )}
      </div>
    </>
  );
}

function SectionView({
  index,
  section,
  request,
  arch,
  heading,
  active,
  setActive,
  symbols,
  onLink,
}: {
  index: number;
  section: Section;
  request: InstructionRequest;
  arch: ArchPlugin;
  heading: boolean;
  active: Active;
  setActive: (a: Active) => void;
  symbols: Parameters<typeof symbolAt>[0];
  onLink: (addr: number, size: number) => void;
}) {
  const { breakdown: b } = section;
  const partOf = (i: number) =>
    b.parts.findIndex((p) => i >= p.start && i < p.start + p.len) as number;
  const isActive = (p: number) => active?.section === index && active.part === p;
  // Only the first instruction of a row at the current PC runs with these exact values.
  const atPc = request.atPc && index === 0;
  const segFmt = (linear: number, segment?: number) =>
    arch.addressing.format(linear, segment === undefined ? undefined : { segment });

  return (
    <section data-testid="instr-section" className="flex flex-col gap-3">
      {heading && (
        <h3 className="font-mono text-sm font-semibold">
          {b.instr.text}
          <span className="ml-2 font-normal text-muted-foreground">
            {segFmt(section.addr, request.segment)}
          </span>
        </h3>
      )}
      {/* The opcode part usually says the same; the summary adds for example the REP condition. */}
      {!b.parts.some((p) => p.meaning.includes(b.summary)) && (
        <p className="text-sm">{b.summary}</p>
      )}
      <div className="flex flex-wrap gap-1 font-mono text-sm">
        {Array.from(section.bytes, (byte, i) => {
          const p = partOf(i);
          const part = b.parts[p];
          return (
            <button
              // biome-ignore lint/suspicious/noArrayIndexKey: bytes are positional
              key={i}
              type="button"
              data-testid="instr-byte"
              data-byte={i}
              data-active={part && isActive(p) ? "true" : undefined}
              aria-label={`Byte ${hexByte(byte)}: ${part?.title ?? ""}`}
              onClick={() => setActive({ section: index, part: p })}
              className={cn(
                "rounded border px-1.5 py-0.5",
                part && PART_COLORS[part.kind],
                part && isActive(p) && "ring-2 ring-foreground",
              )}
            >
              {hexByte(byte)}
            </button>
          );
        })}
      </div>
      <ul className="flex flex-col gap-1.5">
        {b.parts.map((p, pi) => (
          <li
            key={`${p.start}:${p.kind}`}
            data-testid="instr-part"
            data-part-id={`${index}:${pi}`}
            data-kind={p.kind}
            data-active={isActive(pi) ? "true" : undefined}
            className={cn(
              "rounded-md border-l-4 bg-muted/40 px-2 py-1.5",
              PART_COLORS[p.kind],
              isActive(pi) && "ring-2 ring-foreground",
            )}
          >
            <div className="flex flex-wrap items-baseline gap-x-2">
              <span className="font-mono font-semibold">
                {Array.from(section.bytes.subarray(p.start, p.start + p.len), hexByte).join(" ")}
              </span>
              <span className="text-xs font-medium uppercase tracking-wide">{p.title}</span>
            </div>
            <p className="text-sm text-foreground">{p.meaning}</p>
            {p.bits && (
              <ul className="mt-1 font-mono text-xs text-foreground/80">
                {p.bits.map((bit) => (
                  <li key={`${bit.hi}:${bit.lo}:${bit.name}`}>
                    <span className="inline-block w-16 text-muted-foreground">
                      {bit.hi === bit.lo ? `bit ${bit.hi}` : `bits ${bit.hi}-${bit.lo}`}
                    </span>
                    <span className="inline-block w-10 font-semibold" data-testid="instr-bits">
                      {bitsText(section.bytes[p.start] ?? 0, bit.hi, bit.lo)}
                    </span>
                    {bit.name}: {bit.meaning}
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
      {b.addresses.map((a, ai) => (
        <AddressView
          // biome-ignore lint/suspicious/noArrayIndexKey: addresses are positional
          key={ai}
          address={a}
          arch={arch}
          atPc={atPc}
          segFmt={segFmt}
          symbols={symbols}
          onLink={onLink}
        />
      ))}
    </section>
  );
}

function AddressView({
  address: a,
  arch,
  atPc,
  segFmt,
  symbols,
  onLink,
}: {
  address: InstrAddress;
  arch: ArchPlugin;
  atPc: boolean;
  segFmt: (linear: number, segment?: number) => string;
  symbols: Parameters<typeof symbolAt>[0];
  onLink: (addr: number, size: number) => void;
}) {
  const known = a.linear !== undefined;
  const regIds = new Set(arch.registers.map((r) => r.id));
  const regsUsed = [
    ...a.terms.map((t) => t.label).filter((l) => regIds.has(l)),
    ...(a.usesRegisters && a.segmentName && regIds.has(a.segmentName) ? [a.segmentName] : []),
  ];
  const label = known ? symbolAt(symbols, a.linear as number) : undefined;
  return (
    <div className="rounded-md border p-2.5" data-testid="instr-address" data-role={a.role}>
      <h4 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {ROLE_TITLE[a.role]}
      </h4>
      {known && (
        <p className="font-mono text-sm" data-testid="instr-calc">
          {a.terms.map((t, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: terms are positional
            <span key={i}>
              {i > 0 ? " " : ""}
              {regIds.has(t.label) && <span className="text-muted-foreground">{t.label} </span>}
              {formatTerm(t.value, i)}
            </span>
          ))}
          {a.terms.length > 1 && <> = {hexH(a.offset, 4)}</>}
          <span className="ml-2 font-sans text-xs text-muted-foreground">
            (
            {a.terms
              .map((t) =>
                regIds.has(t.label) ? t.label : t.label.charAt(0).toLowerCase() + t.label.slice(1),
              )
              .join(" + ")}
            )
          </span>
        </p>
      )}
      {known ? (
        <p className="mt-1 flex flex-wrap items-baseline gap-x-2 font-mono text-sm">
          <button
            type="button"
            data-testid="instr-address-link"
            onClick={() => onLink(a.linear as number, a.size)}
            className="rounded-sm font-semibold text-sky-700 underline underline-offset-2 hover:text-sky-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring dark:text-sky-300 dark:hover:text-sky-100"
          >
            {segFmt(a.linear as number, a.segment)}
          </button>
          <span className="text-muted-foreground">
            linear {arch.addressing.format(a.linear as number)}
          </span>
          {label && (
            <span className="text-emerald-700 dark:text-emerald-300" data-testid="instr-label">
              {label}
            </span>
          )}
        </p>
      ) : (
        <p className="text-sm text-muted-foreground" data-testid="instr-unknown">
          The register values are unknown, so the address cannot be shown.
        </p>
      )}
      {a.usesRegisters && !atPc && (
        <p className="mt-1 text-xs text-muted-foreground" data-testid="instr-live-note">
          uses current register values
          {regsUsed.length > 0 ? ` (${[...new Set(regsUsed)].join(", ")})` : ""}
        </p>
      )}
    </div>
  );
}
