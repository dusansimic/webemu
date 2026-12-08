import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

interface Props {
  /** Text shown while not editing. */
  display: string;
  /** Initial text of the editor (defaults to `display`). */
  editText?: string;
  /** Return an error message to keep editing, or nothing on success. */
  onCommit: (text: string) => string | undefined | Promise<string | undefined>;
  editable?: boolean;
  className?: string;
  title?: string;
  onClick?: () => void;
  "data-testid"?: string;
  "data-selected"?: string;
}

/**
 * Value that turns into an input on double-click. Enter commits, Escape/blur cancels.
 * Commit handlers validate the text (e.g. with `parseValue`) and return an error string.
 */
export function InlineValue({
  display,
  editText,
  onCommit,
  editable = true,
  className,
  title,
  onClick,
  ...rest
}: Props) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string>();
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editing) ref.current?.select();
  }, [editing]);

  if (editing) {
    return (
      <input
        ref={ref}
        value={draft}
        // biome-ignore lint/a11y/noAutofocus: focus the editor the user just opened
        autoFocus
        aria-invalid={error ? true : undefined}
        title={error}
        spellCheck={false}
        data-testid={rest["data-testid"] ? `${rest["data-testid"]}-input` : undefined}
        className={cn(
          "w-full min-w-12 rounded-sm border bg-background px-1 font-mono text-sm outline-none focus:ring-1 focus:ring-ring",
          error && "border-destructive",
          className,
        )}
        onChange={(e) => {
          setDraft(e.target.value);
          setError(undefined);
        }}
        onBlur={() => {
          setEditing(false);
          setError(undefined);
        }}
        onKeyDown={async (e) => {
          if (e.key === "Escape") {
            setEditing(false);
            setError(undefined);
          } else if (e.key === "Enter") {
            const msg = await onCommit(draft);
            if (msg) setError(msg);
            else setEditing(false);
          }
          e.stopPropagation();
        }}
      />
    );
  }
  return (
    <button
      type="button"
      title={title}
      data-testid={rest["data-testid"]}
      data-selected={rest["data-selected"]}
      className={cn("cursor-default text-left font-mono text-sm", className)}
      onClick={onClick}
      onDoubleClick={() => {
        if (!editable) return;
        setDraft(editText ?? display);
        setError(undefined);
        setEditing(true);
      }}
    >
      {display}
    </button>
  );
}
