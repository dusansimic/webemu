import { useForm, useStore } from "@tanstack/react-form";
import { type ReactNode, useState } from "react";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { availableArchs, defaultArchId } from "@/lib/arch";
import type { NewProjectInput } from "@/stores/projectsStore";

const BLANK = "__blank";

function Field({ label, error, children }: { label: string; error?: string; children: ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
      {error && <span className="text-xs text-destructive">{error}</span>}
    </div>
  );
}

/** "New project" dialog (TanStack Form): name, architecture, dialect, template. */
export function NewProjectDialog({
  onCreate,
  children,
}: {
  onCreate: (input: NewProjectInput) => Promise<void>;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const archs = availableArchs();
  const initialArch = archs.find((a) => a.id === defaultArchId()) ?? archs[0];

  const form = useForm({
    defaultValues: {
      name: "",
      archId: initialArch?.id ?? "",
      dialectId: initialArch?.dialects[0]?.id ?? "",
      templateId: initialArch?.dialects[0]?.templates[0]?.id ?? BLANK,
    },
    onSubmit: async ({ value }) => {
      await onCreate({
        name: value.name,
        archId: value.archId,
        dialectId: value.dialectId,
        templateId: value.templateId === BLANK ? undefined : value.templateId,
      });
      setOpen(false);
      form.reset();
    },
  });

  const archId = useStore(form.store, (s) => s.values.archId);
  const dialectId = useStore(form.store, (s) => s.values.dialectId);
  const arch = archs.find((a) => a.id === archId);
  const dialect = arch?.dialects.find((d) => d.id === dialectId);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            e.stopPropagation();
            void form.handleSubmit();
          }}
        >
          <DialogHeader>
            <DialogTitle>New project</DialogTitle>
            <DialogDescription>
              Pick an architecture, dialect and starting template.
            </DialogDescription>
          </DialogHeader>

          <form.Field
            name="name"
            validators={{
              onSubmit: ({ value }) => (value.trim() ? undefined : "Name is required"),
            }}
          >
            {(field) => (
              <Field label="Name" error={field.state.meta.errors.join(", ") || undefined}>
                <Input
                  autoFocus
                  value={field.state.value}
                  onChange={(e) => field.handleChange(e.target.value)}
                  onBlur={field.handleBlur}
                  placeholder="My program"
                />
              </Field>
            )}
          </form.Field>

          <form.Field name="archId">
            {(field) => (
              <Field label="Architecture">
                <Select
                  value={field.state.value}
                  onValueChange={(v) => {
                    field.handleChange(v);
                    const a = archs.find((x) => x.id === v);
                    form.setFieldValue("dialectId", a?.dialects[0]?.id ?? "");
                    form.setFieldValue("templateId", a?.dialects[0]?.templates[0]?.id ?? BLANK);
                  }}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {archs.map((a) => (
                      <SelectItem key={a.id} value={a.id}>
                        {a.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            )}
          </form.Field>

          <form.Field name="dialectId">
            {(field) => (
              <Field label="Dialect">
                <Select
                  value={field.state.value}
                  onValueChange={(v) => {
                    field.handleChange(v);
                    const d = arch?.dialects.find((x) => x.id === v);
                    form.setFieldValue("templateId", d?.templates[0]?.id ?? BLANK);
                  }}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {arch?.dialects.map((d) => (
                      <SelectItem key={d.id} value={d.id}>
                        {d.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            )}
          </form.Field>

          <form.Field name="templateId">
            {(field) => (
              <Field label="Template">
                <Select value={field.state.value} onValueChange={field.handleChange}>
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={BLANK}>Blank</SelectItem>
                    {dialect?.templates.map((t) => (
                      <SelectItem key={t.id} value={t.id}>
                        {t.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            )}
          </form.Field>

          <DialogFooter>
            <Button type="submit">Create</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
