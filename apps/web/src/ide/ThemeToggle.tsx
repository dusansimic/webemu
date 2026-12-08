import { Monitor, Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { THEMES, type ThemePref } from "@/lib/theme";
import { useSettingsStore } from "@/stores/settingsStore";

const MENU_ORDER = ["light", "dark", "system"].map(
  (v) => THEMES.find((t) => t.value === v) as (typeof THEMES)[number],
);

const ICONS = { light: Sun, dark: Moon, system: Monitor } as const;

/** Light / Dark / System picker. Applies at once and persists through the settings store. */
export function ThemeToggle({ variant = "ghost" }: { variant?: "ghost" | "outline" }) {
  const theme = useSettingsStore((s) => s.theme);
  const Icon = ICONS[theme];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          size={variant === "outline" ? "icon" : "icon-sm"}
          variant={variant}
          aria-label="Theme"
          data-testid="theme-toggle"
        >
          <Icon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup
          value={theme}
          onValueChange={(v) => useSettingsStore.getState().update({ theme: v as ThemePref })}
        >
          {MENU_ORDER.map((t) => (
            <DropdownMenuRadioItem key={t.value} value={t.value}>
              {t.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
