import { readFile } from "node:fs/promises";
import type { Download, Page } from "@playwright/test";

export interface ChunkDump {
  loadAddr: number;
  bytes: number[];
}

export const menuButton = (page: Page) => page.getByRole("button", { name: "Download menu" });

export async function openMenu(page: Page): Promise<void> {
  await menuButton(page).click();
  await page.getByRole("menu").waitFor();
}

/** Click a menu item (opens the menu first) and return the resulting download's bytes + name. */
export async function downloadItem(
  page: Page,
  testId: string,
): Promise<{ name: string; bytes: Uint8Array; dl: Download }> {
  await openMenu(page);
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId(testId).click()]);
  const path = await dl.path();
  return { name: dl.suggestedFilename(), bytes: new Uint8Array(await readFile(path)), dl };
}

/** Session program chunks as plain arrays (safe to cross the evaluate boundary). */
export function programChunks(page: Page): Promise<ChunkDump[]> {
  return page.evaluate(() => {
    const w = window as unknown as {
      __webemu: {
        session: {
          getState(): { program: { chunks: { loadAddr: number; bytes: Uint8Array }[] } };
        };
      };
    };
    return w.__webemu.session
      .getState()
      .program.chunks.map((c) => ({ loadAddr: c.loadAddr, bytes: Array.from(c.bytes) }));
  });
}

export function programMeta(page: Page): Promise<{ loadSegment?: number; relocations: number[] }> {
  return page.evaluate(() => {
    const w = window as unknown as {
      __webemu: { session: { getState(): { program: { metadata?: Record<string, unknown> } } } };
    };
    const m = w.__webemu.session.getState().program.metadata ?? {};
    return {
      ...(typeof m.loadSegment === "number" ? { loadSegment: m.loadSegment } : {}),
      relocations: Array.isArray(m.relocations) ? (m.relocations as number[]) : [],
    };
  });
}

/** Same layout as emu-core's flatImage, computed on the node side. */
export function flat(chunks: ChunkDump[]): { base: number; bytes: Uint8Array } {
  let lo = Number.POSITIVE_INFINITY;
  let hi = 0;
  for (const c of chunks) {
    lo = Math.min(lo, c.loadAddr);
    hi = Math.max(hi, c.loadAddr + c.bytes.length);
  }
  const bytes = new Uint8Array(hi - lo);
  for (const c of chunks) bytes.set(c.bytes, c.loadAddr - lo);
  return { base: lo, bytes };
}

export async function createX86Project(page: Page, name: string, template: string): Promise<void> {
  await page.goto("/");
  await page.getByRole("button", { name: "New project" }).click();
  await page.getByPlaceholder("My program").fill(name);
  await page.getByRole("combobox").nth(2).click();
  await page.getByRole("option", { name: template, exact: true }).click();
  await page.getByRole("button", { name: "Create" }).click();
  await page.waitForURL(/\/p\//);
  await page.getByTestId("status").waitFor();
  await page.getByTestId("code-editor").waitFor();
}

export async function assemble(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Assemble & Load" }).click();
  await page
    .getByTestId("status")
    .getByText(/paused/)
    .waitFor();
}

export function projectState(page: Page): Promise<{
  files: Record<string, string>;
  entry: string;
  activeFile: string;
}> {
  return page.evaluate(() => {
    const w = window as unknown as {
      __webemu: {
        project: { getState(): { files: Record<string, string>; entry: string } };
        editor: { getState(): { activeFile: string } };
      };
    };
    const p = w.__webemu.project.getState();
    return {
      files: p.files,
      entry: p.entry,
      activeFile: w.__webemu.editor.getState().activeFile,
    };
  });
}
