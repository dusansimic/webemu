import { hexByte } from "@/lib/memoryView";
import { cn } from "@/lib/utils";

interface Props {
  bytes: ArrayLike<number>;
  /** Live view: marks bytes that differ from the loaded program image. */
  changed?: readonly boolean[];
  /**
   * Open the explanation. `byte` is the index of the clicked byte, or undefined for a keyboard
   * activation. Absent: plain text (the architecture has no explanation, or the row is data).
   */
  onExplain?: (byte: number | undefined) => void;
  className?: string;
}

/** Machine code bytes of one instruction row. A button when the bytes can be explained. */
export function InstrBytes({ bytes, changed, onExplain, className }: Props) {
  const list = Array.from(bytes);
  const spans = list.map((b, i) => (
    <span
      // biome-ignore lint/suspicious/noArrayIndexKey: bytes of one instruction are positional
      key={i}
      data-byte={i}
      data-changed={changed?.[i] ? "true" : undefined}
      className={cn(changed?.[i] && "text-amber-700 dark:text-amber-400")}
    >
      {i > 0 ? " " : ""}
      {hexByte(b)}
    </span>
  ));
  if (!onExplain) return <>{spans}</>;
  const label = list.map(hexByte).join(" ");
  return (
    <button
      type="button"
      data-testid="instr-bytes"
      aria-label={`Explain ${label}`}
      title="Explain this instruction"
      onClick={(e) => {
        e.stopPropagation();
        const el = (e.target as HTMLElement).closest<HTMLElement>("[data-byte]");
        // Keyboard activation has the button as its target and no click position.
        onExplain(el && e.detail > 0 ? Number(el.dataset.byte) : undefined);
      }}
      className={cn(
        "cursor-pointer whitespace-pre rounded-sm px-0.5 -mx-0.5 hover:bg-sky-500/15 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring",
        className,
      )}
    >
      {spans}
    </button>
  );
}
