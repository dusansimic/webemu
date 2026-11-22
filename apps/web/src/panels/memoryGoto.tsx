import { type KeyboardEvent, useState } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/** "Go to" text field shared by the Disassembly and Memory panels. */
export function GotoInput({
  onGoto,
  placeholder = "Go to (addr, seg:off, DS:SI, label)",
  testId,
  className,
}: {
  /** Return an error message to show, or undefined when the jump succeeded. */
  onGoto: (text: string) => string | undefined;
  placeholder?: string;
  testId?: string;
  className?: string;
}) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string>();
  const submit = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    setError(onGoto(text));
  };
  return (
    <Input
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        setError(undefined);
      }}
      onKeyDown={submit}
      placeholder={placeholder}
      aria-label="Go to address"
      aria-invalid={error ? true : undefined}
      title={error ?? "Address, segment:offset, register expression (DS:SI) or symbol; Enter to go"}
      data-testid={testId}
      data-error={error}
      className={cn("h-6 min-w-0 flex-1 font-mono text-xs md:text-xs", className)}
    />
  );
}
