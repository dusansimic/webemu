import { useForm } from "@tanstack/react-form";
import { Settings as SettingsIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { THEMES, type ThemePref } from "@/lib/theme";
import {
  ACCENTS,
  type Accent,
  FONT_SIZE_RANGE,
  type Settings,
  TAB_SIZE_RANGE,
  useSettingsStore,
} from "@/stores/settingsStore";

function Row({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="min-w-0">
        <div className="text-sm font-medium">{label}</div>
        {hint && <div className="text-xs text-muted-foreground">{hint}</div>}
      </div>
      {children}
    </div>
  );
}

/** Settings dialog (TanStack Form), persisted in localStorage through `useSettingsStore`. */
export function SettingsDialog({ iconOnly = true }: { iconOnly?: boolean }) {
  const [open, setOpen] = useState(false);
  const current = useSettingsStore();

  const form = useForm({
    defaultValues: {
      fontSize: current.fontSize,
      tabSize: current.tabSize,
      showLinearAddresses: current.showLinearAddresses,
      followPc: current.followPc,
      accent: current.accent,
      theme: current.theme,
    } satisfies Settings,
    onSubmit: ({ value }) => {
      useSettingsStore.getState().update(value);
      setOpen(false);
    },
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (o) {
          const s = useSettingsStore.getState();
          form.reset({
            fontSize: s.fontSize,
            tabSize: s.tabSize,
            showLinearAddresses: s.showLinearAddresses,
            followPc: s.followPc,
            accent: s.accent,
            theme: s.theme,
          });
        }
        setOpen(o);
      }}
    >
      <DialogTrigger asChild>
        {iconOnly ? (
          <Button size="icon-sm" variant="ghost" aria-label="Settings">
            <SettingsIcon />
          </Button>
        ) : (
          <Button variant="outline" aria-label="Settings">
            <SettingsIcon data-icon="inline-start" /> Settings
          </Button>
        )}
      </DialogTrigger>
      <DialogContent data-testid="settings-dialog">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            e.stopPropagation();
            void form.handleSubmit();
          }}
        >
          <DialogHeader>
            <DialogTitle>Settings</DialogTitle>
            <DialogDescription>Stored in this browser.</DialogDescription>
          </DialogHeader>

          <form.Field
            name="fontSize"
            validators={{
              onChange: ({ value }) =>
                Number.isFinite(value) &&
                value >= FONT_SIZE_RANGE.min &&
                value <= FONT_SIZE_RANGE.max
                  ? undefined
                  : `Between ${FONT_SIZE_RANGE.min} and ${FONT_SIZE_RANGE.max}`,
            }}
          >
            {(field) => (
              <Row label="Editor font size" hint="px">
                <div className="grid justify-items-end gap-1">
                  <Input
                    type="number"
                    className="w-20"
                    aria-label="Editor font size"
                    min={FONT_SIZE_RANGE.min}
                    max={FONT_SIZE_RANGE.max}
                    value={Number.isNaN(field.state.value) ? "" : field.state.value}
                    onChange={(e) => field.handleChange(e.target.valueAsNumber)}
                  />
                  {field.state.meta.errors.length > 0 && (
                    <span className="text-xs text-destructive">
                      {field.state.meta.errors.join(", ")}
                    </span>
                  )}
                </div>
              </Row>
            )}
          </form.Field>

          <form.Field
            name="tabSize"
            validators={{
              onChange: ({ value }) =>
                Number.isFinite(value) && value >= TAB_SIZE_RANGE.min && value <= TAB_SIZE_RANGE.max
                  ? undefined
                  : `Between ${TAB_SIZE_RANGE.min} and ${TAB_SIZE_RANGE.max}`,
            }}
          >
            {(field) => (
              <Row label="Editor tab size" hint="Columns per tab">
                <div className="grid justify-items-end gap-1">
                  <Input
                    type="number"
                    className="w-20"
                    aria-label="Editor tab size"
                    min={TAB_SIZE_RANGE.min}
                    max={TAB_SIZE_RANGE.max}
                    value={Number.isNaN(field.state.value) ? "" : field.state.value}
                    onChange={(e) => field.handleChange(e.target.valueAsNumber)}
                  />
                  {field.state.meta.errors.length > 0 && (
                    <span className="text-xs text-destructive">
                      {field.state.meta.errors.join(", ")}
                    </span>
                  )}
                </div>
              </Row>
            )}
          </form.Field>

          <form.Field name="showLinearAddresses">
            {(field) => (
              <Row label="Show linear addresses" hint="Memory panel opens in linear mode">
                <input
                  type="checkbox"
                  className="size-4 accent-primary"
                  aria-label="Show linear addresses"
                  checked={field.state.value}
                  onChange={(e) => field.handleChange(e.target.checked)}
                />
              </Row>
            )}
          </form.Field>

          <form.Field name="followPc">
            {(field) => (
              <Row label="Follow PC by default" hint="Disassembly scrolls with execution">
                <input
                  type="checkbox"
                  className="size-4 accent-primary"
                  aria-label="Follow PC by default"
                  checked={field.state.value}
                  onChange={(e) => field.handleChange(e.target.checked)}
                />
              </Row>
            )}
          </form.Field>

          <form.Field name="theme">
            {(field) => (
              <Row label="Theme">
                <fieldset className="flex overflow-hidden rounded-md border" aria-label="Theme">
                  {THEMES.map((t) => (
                    <button
                      key={t.value}
                      type="button"
                      aria-pressed={field.state.value === t.value}
                      className={
                        field.state.value === t.value
                          ? "bg-primary px-3 py-1 text-xs text-primary-foreground"
                          : "px-3 py-1 text-xs hover:bg-accent"
                      }
                      onClick={() => field.handleChange(t.value as ThemePref)}
                    >
                      {t.label}
                    </button>
                  ))}
                </fieldset>
              </Row>
            )}
          </form.Field>

          <form.Field name="accent">
            {(field) => (
              <Row label="Theme accent">
                <fieldset className="flex overflow-hidden rounded-md border" aria-label="Accent">
                  {ACCENTS.map((a) => (
                    <button
                      key={a.value}
                      type="button"
                      aria-pressed={field.state.value === a.value}
                      className={
                        field.state.value === a.value
                          ? "bg-primary px-3 py-1 text-xs text-primary-foreground"
                          : "px-3 py-1 text-xs hover:bg-accent"
                      }
                      onClick={() => field.handleChange(a.value as Accent)}
                    >
                      {a.label}
                    </button>
                  ))}
                </fieldset>
              </Row>
            )}
          </form.Field>

          <DialogFooter>
            <form.Subscribe selector={(s) => s.canSubmit}>
              {(canSubmit) => (
                <Button type="submit" disabled={!canSubmit}>
                  Save
                </Button>
              )}
            </form.Subscribe>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
