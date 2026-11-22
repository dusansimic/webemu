import type { Page } from "@playwright/test";

export const SHOT_DIR = process.env.E2E_SHOT_DIR ?? "test-results/screenshots";

/** Projects page -> "Open sample" -> pick the sample with this id (first matching arch). */
export async function openSample(page: Page, id: string): Promise<void> {
  await page.goto("/");
  await page.getByRole("button", { name: "Open sample" }).click();
  await page.locator(`[data-testid^="sample-"][data-testid$="-${id}"]`).first().click();
  await page.waitForURL(/\/p\//);
  await page.getByTestId("status").waitFor();
  // dock layout ready (editor mounted)
  await page.getByTestId("code-editor").waitFor();
}

export async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: `${SHOT_DIR}/${name}.png` });
}

/** Typed access to the dev/test-only `window.__webemu` handle. */
export function sessionState<T>(page: Page, fn: string): Promise<T> {
  return page.evaluate((src) => {
    const select = new Function("s", `return (${src})(s)`) as (s: unknown) => unknown;
    const w = window as unknown as { __webemu: { session: { getState(): unknown } } };
    return select(w.__webemu.session.getState());
  }, fn) as Promise<T>;
}

export const status = (page: Page) => page.getByTestId("status");

/** Text of the first text-screen view, one string per row. */
export function screenRows(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const w = window as unknown as {
      __webemu: { session: { getState(): { views: Record<string, unknown> } } };
    };
    const views = w.__webemu.session.getState().views;
    for (const v of Object.values(views)) {
      const s = v as { kind?: string; cols: number; rows: number; cells: Uint8Array };
      if (s?.kind !== "text-screen") continue;
      const rows: string[] = [];
      for (let r = 0; r < s.rows; r++) {
        let line = "";
        for (let c = 0; c < s.cols; c++) {
          const ch = s.cells[(r * s.cols + c) * 2] ?? 0;
          line += ch >= 32 && ch < 127 ? String.fromCharCode(ch) : " ";
        }
        rows.push(line.trimEnd());
      }
      return rows;
    }
    return [];
  });
}

/** Remove the per-instruction delay so runs finish quickly. */
export function setDelay(page: Page, ms: number): Promise<void> {
  return page.evaluate(async (v) => {
    const w = window as unknown as {
      __webemu: { session: { getState(): { setDelay(ms: number): Promise<void> } } };
    };
    await w.__webemu.session.getState().setDelay(v);
  }, ms);
}
