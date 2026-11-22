import type { DockviewApi } from "dockview-react";
import { PANELS } from "@/panels";

/**
 * Default dock layout (plan §8): editor left (~45%); registers+flags tabs over
 * inspector/stack/variables/explain tabs on the right; disassembly | memory | screen | problems
 * along the full-width bottom row.
 * Every panel in the registry must be placed here (or it lands in the active group).
 */
export function buildDefaultLayout(api: DockviewApi): void {
  const title = (id: string) => PANELS.find((p) => p.id === id)?.title ?? id;
  const add = (
    id: string,
    position?: Parameters<DockviewApi["addPanel"]>[0]["position"],
    size?: { w?: number; h?: number },
  ) =>
    api.addPanel({
      id,
      component: id,
      title: title(id),
      position,
      initialWidth: size?.w,
      initialHeight: size?.h,
    });

  // Sizes are fractions of the dock area so the layout adapts to 1440x900 and 1920x1080.
  const W = api.width > 0 ? api.width : 1440;
  const H = api.height > 0 ? api.height : 800;
  const bottomH = Math.round(H * 0.36);
  const rightW = Math.round(W * 0.55);
  const topRightH = Math.round((H - bottomH) * 0.45);

  add("editor");
  add("registers", { referencePanel: "editor", direction: "right" }, { w: rightW });
  add("flags", { referencePanel: "registers", direction: "within" });
  add("inspector", { referencePanel: "registers", direction: "below" });
  add("stack", { referencePanel: "inspector", direction: "within" });
  add("variables", { referencePanel: "inspector", direction: "within" });
  add("explain", { referencePanel: "inspector", direction: "within" });
  add("devices", { referencePanel: "inspector", direction: "within" });
  // bottom row spans the full width: Disassembly | Memory | Screen | Problems
  add("disasm", { direction: "below" }, { h: bottomH });
  add("memory", { referencePanel: "disasm", direction: "right" }, { w: Math.round(W * 0.3) });
  add("screen", { referencePanel: "memory", direction: "right" }, { w: Math.round(W * 0.27) });
  add("problems", { referencePanel: "screen", direction: "right" }, { w: Math.round(W * 0.18) });

  api.getPanel("registers")?.group.api.setSize({ height: topRightH });
  api.getPanel("disasm")?.group.api.setSize({ height: bottomH });
  // group widths of the bottom row (left to right; Problems takes what is left)
  for (const [id, frac] of [
    ["disasm", 0.25],
    ["memory", 0.3],
    ["screen", 0.27],
  ] as const) {
    api.getPanel(id)?.group.api.setSize({ width: Math.round(W * frac) });
  }

  api.getPanel("inspector")?.api.setActive();
  api.getPanel("registers")?.api.setActive();
  api.getPanel("editor")?.api.setActive();
}

/** Registry panels missing from a restored layout are appended next to the editor's group. */
export function addMissingPanels(api: DockviewApi): void {
  for (const p of PANELS) {
    if (!api.getPanel(p.id)) {
      api.addPanel({
        id: p.id,
        component: p.id,
        title: p.title,
        position: { referencePanel: "editor", direction: "below" },
      });
    }
  }
}

/** True when every panel id in a saved layout still exists in the registry. */
export function layoutIsCompatible(json: unknown): boolean {
  const panels = (json as { panels?: Record<string, unknown> } | null)?.panels;
  if (!panels || typeof panels !== "object") return false;
  const known = new Set(PANELS.map((p) => p.id));
  return Object.keys(panels).every((id) => known.has(id));
}
