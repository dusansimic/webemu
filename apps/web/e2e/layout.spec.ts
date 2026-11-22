import { expect, test } from "@playwright/test";
import { openSample, shot } from "./helpers";

for (const [w, h] of [
  [1440, 900],
  [1920, 1080],
] as const) {
  test.describe(`${w}x${h}`, () => {
    test.use({ viewport: { width: w, height: h } });

    test("default layout is not cramped; Flags are not clipped", async ({ page }) => {
      await openSample(page, "hello");
      await page.keyboard.press("F5");
      await page.keyboard.press("F8");
      // every bottom-row panel is at least 250px wide and 150px tall
      for (const name of ["Disassembly", "Memory", "Screen", "Problems / Console"]) {
        const tab = page.locator(".dv-tab", { hasText: name }).first();
        await expect(tab).toBeVisible();
        const group = tab.locator("xpath=ancestor::*[contains(@class,'dv-groupview')][1]");
        const box = await group.boundingBox();
        expect(box?.width ?? 0, `${name} width`).toBeGreaterThan(250);
        expect(box?.height ?? 0, `${name} height`).toBeGreaterThan(150);
      }
      const editor = await page.getByTestId("code-editor").boundingBox();
      expect((editor?.width ?? 0) / w).toBeGreaterThan(0.35);
      // Flags tab: every flag box is fully inside the panel
      await page
        .getByRole("tab", { name: "Flags" })
        .or(page.locator(".dv-tab", { hasText: "Flags" }))
        .click();
      const panel = await page.getByTestId("flags-panel").boundingBox();
      const boxes = await page.locator('[data-testid^="flag-"]').all();
      expect(boxes.length).toBeGreaterThan(0);
      for (const b of boxes) {
        const bb = await b.boundingBox();
        expect(bb && panel && bb.y + bb.height <= panel.y + panel.height + 1).toBe(true);
      }
      await shot(page, `layout-${w}x${h}`);
    });
  });
}
