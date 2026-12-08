import { create } from "zustand";
import { readJson, writeJson } from "@/lib/storage";
import {
  applyTheme,
  resolveTheme,
  subscribeSystemTheme,
  systemPrefersDark,
  THEMES,
  type ThemePref,
} from "@/lib/theme";

export type Accent = "neutral" | "blue" | "emerald";
export const ACCENTS: { value: Accent; label: string }[] = [
  { value: "neutral", label: "Neutral" },
  { value: "blue", label: "Blue" },
  { value: "emerald", label: "Emerald" },
];

export interface Settings {
  /** Editor font size in px. */
  fontSize: number;
  /** Editor tab width in columns. */
  tabSize: number;
  /** Memory panel starts in linear-address mode instead of SEG:OFF. */
  showLinearAddresses: boolean;
  /** Disassembly panel follows the PC by default. */
  followPc: boolean;
  accent: Accent;
  /** Light, dark or follow the OS. */
  theme: ThemePref;
}

export const DEFAULT_SETTINGS: Settings = {
  fontSize: 13,
  tabSize: 8,
  showLinearAddresses: false,
  followPc: true,
  accent: "neutral",
  theme: "system",
};

export const FONT_SIZE_RANGE = { min: 10, max: 24 } as const;
export const TAB_SIZE_RANGE = { min: 1, max: 16 } as const;
const KEY = "webemu.settings.v1";

function clampInt(v: unknown, range: { min: number; max: number }, fallback: number): number {
  if (typeof v !== "number" || !Number.isFinite(v)) return fallback;
  return Math.min(range.max, Math.max(range.min, Math.round(v)));
}

/** Merge untrusted stored data over the defaults, dropping invalid fields. */
export function sanitizeSettings(raw: unknown): Settings {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    fontSize: clampInt(o.fontSize, FONT_SIZE_RANGE, DEFAULT_SETTINGS.fontSize),
    tabSize: clampInt(o.tabSize, TAB_SIZE_RANGE, DEFAULT_SETTINGS.tabSize),
    showLinearAddresses:
      typeof o.showLinearAddresses === "boolean"
        ? o.showLinearAddresses
        : DEFAULT_SETTINGS.showLinearAddresses,
    followPc: typeof o.followPc === "boolean" ? o.followPc : DEFAULT_SETTINGS.followPc,
    accent: ACCENTS.some((a) => a.value === o.accent)
      ? (o.accent as Accent)
      : DEFAULT_SETTINGS.accent,
    theme: THEMES.some((t) => t.value === o.theme)
      ? (o.theme as ThemePref)
      : DEFAULT_SETTINGS.theme,
  };
}

let stopSystemWatch: (() => void) | null = null;

/** Push settings that are CSS-driven onto the document. */
export function applySettings(s: Settings): void {
  if (typeof document === "undefined") return;
  applyTheme(resolveTheme(s.theme, systemPrefersDark()));
  stopSystemWatch?.();
  stopSystemWatch = null;
  if (s.theme === "system") {
    stopSystemWatch = subscribeSystemTheme(() =>
      applyTheme(resolveTheme("system", systemPrefersDark())),
    );
  }
  const root = document.documentElement;
  root.style.setProperty("--editor-font-size", `${s.fontSize}px`);
  if (s.accent === "neutral") root.removeAttribute("data-accent");
  else root.setAttribute("data-accent", s.accent);
}

export interface SettingsState extends Settings {
  update(patch: Partial<Settings>): void;
}

export const useSettingsStore = create<SettingsState>()((set, get) => ({
  ...sanitizeSettings(readJson<unknown>(KEY)),
  update(patch) {
    const { update: _u, ...cur } = get();
    const next = sanitizeSettings({ ...cur, ...patch });
    writeJson(KEY, next);
    applySettings(next);
    set(next);
  },
}));

/** Apply the persisted settings once at startup. */
export function initSettings(): void {
  const { update: _u, ...cur } = useSettingsStore.getState();
  applySettings(cur);
}
