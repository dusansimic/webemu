import { useSyncExternalStore } from "react";
import { useSettingsStore } from "@/stores/settingsStore";
import { type ResolvedTheme, resolveTheme, subscribeSystemTheme, systemPrefersDark } from "./theme";

/** The theme in effect: the stored preference resolved against the OS setting. */
export function useResolvedTheme(): ResolvedTheme {
  const pref = useSettingsStore((s) => s.theme);
  const systemDark = useSyncExternalStore(subscribeSystemTheme, systemPrefersDark, () => false);
  return resolveTheme(pref, systemDark);
}
