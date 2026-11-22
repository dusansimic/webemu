import type { ComponentType } from "react";
import { DevicesPanel } from "./DevicesPanel";
import { DisasmPanel } from "./DisasmPanel";
import { EditorPanel } from "./EditorPanel";
import { ExplainPanel } from "./ExplainPanel";
import { FlagsPanel } from "./FlagsPanel";
import { InspectorPanel } from "./InspectorPanel";
import { MemoryPanel } from "./MemoryPanel";
import { ProblemsPanel } from "./ProblemsPanel";
import { RegistersPanel } from "./RegistersPanel";
import { ScreenPanel } from "./ScreenPanel";
import { StackPanel } from "./StackPanel";
import { VariablesPanel } from "./VariablesPanel";

export interface PanelDef {
  /** Stable id: used by dockview, the saved layout and the mobile tab strip. */
  id: string;
  title: string;
  /** Takes no props: panels read the stores (`useSessionStore`, `useArch()`...). */
  component: ComponentType;
}

/**
 * Panel registry. Adding a panel = one component file + one line here
 * (+ placing it in `layout/defaultLayout.ts`). See ./README.md.
 */
export const PANELS: PanelDef[] = [
  { id: "editor", title: "Editor", component: EditorPanel },
  { id: "disasm", title: "Disassembly", component: DisasmPanel },
  { id: "registers", title: "Registers", component: RegistersPanel },
  { id: "flags", title: "Flags", component: FlagsPanel },
  { id: "memory", title: "Memory", component: MemoryPanel },
  { id: "stack", title: "Stack", component: StackPanel },
  { id: "variables", title: "Variables", component: VariablesPanel },
  { id: "screen", title: "Screen", component: ScreenPanel },
  { id: "inspector", title: "Inspector", component: InspectorPanel },
  { id: "explain", title: "Explain", component: ExplainPanel },
  { id: "devices", title: "Devices", component: DevicesPanel },
  { id: "problems", title: "Problems / Console", component: ProblemsPanel },
];

export const panelById = (id: string): PanelDef | undefined => PANELS.find((p) => p.id === id);
