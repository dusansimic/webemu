import type { ArchPlugin, AssemblerDialect } from "@webemu/emu-core";
import { useEffect, useState } from "react";
import { archById } from "@/lib/arch";
import { useProjectStore } from "@/stores/projectStore";

/** Architecture plugin of the open project. Panels must get ALL arch knowledge from here. */
export function useArch(): ArchPlugin | undefined {
  const archId = useProjectStore((s) => s.archId);
  return archById(archId);
}

export function useDialect(): AssemblerDialect | undefined {
  const dialectId = useProjectStore((s) => s.dialectId);
  return useArch()?.dialects.find((d) => d.id === dialectId);
}

export function useMediaQuery(query: string): boolean {
  const get = () => (typeof matchMedia === "function" ? matchMedia(query).matches : false);
  const [matches, setMatches] = useState(get);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const mq = matchMedia(query);
    const on = () => setMatches(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return matches;
}
