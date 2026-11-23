import { expect, type Page, test } from "@playwright/test";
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

/**
 * Regression: dockview sashes (z-index 99) must not paint over Radix portals (z-50).
 * Finds a visible sash overlapping `contentSel`, then checks what is hit-tested at the
 * centre of the overlap. Fails (not vacuous) if no sash overlaps.
 */
async function expectNoSashOver(page: Page, contentSel: string) {
  const result = await page.evaluate((sel) => {
    const content = document.querySelector(sel);
    if (!content) return { error: `no ${sel}` };
    const c = content.getBoundingClientRect();
    // Radix modals set `pointer-events: none` on <body>, which sashes inherit and so
    // are skipped by hit-testing; re-enable it so only stacking order decides.
    const style = document.createElement("style");
    style.textContent = ".dv-sash { pointer-events: auto !important; }";
    document.head.append(style);
    for (const sash of document.querySelectorAll(".dv-sash")) {
      const s = sash.getBoundingClientRect();
      const left = Math.max(c.left, s.left);
      const right = Math.min(c.right, s.right);
      const top = Math.max(c.top, s.top);
      const bottom = Math.min(c.bottom, s.bottom);
      if (right <= left || bottom <= top) continue;
      const x = (left + right) / 2;
      const y = (top + bottom) / 2;
      const hit = document.elementFromPoint(x, y);
      return {
        found: true,
        x,
        y,
        inside: !!hit && content.contains(hit),
        isSash: !!hit?.closest(".dv-sash"),
      };
    }
    return { found: false };
  }, contentSel);
  expect("error" in result ? result.error : "", "content present").toBe("");
  expect(result.found, `a .dv-sash intersects ${contentSel}`).toBe(true);
  expect(result.inside, "hit element is inside the portal content").toBe(true);
  expect(result.isSash, "hit element is not a sash").toBe(false);
}

test.describe("portals stack above dockview sashes", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("settings dialog covers sashes and has a blurred backdrop", async ({ page }) => {
    await openSample(page, "hello");
    await page.getByRole("button", { name: "Settings" }).click();
    await page.getByTestId("settings-dialog").waitFor();
    await expectNoSashOver(page, '[data-slot="dialog-content"]');
    const filter = await page.locator('[data-slot="dialog-overlay"]').evaluate((el) => {
      const cs = getComputedStyle(el);
      return cs.backdropFilter || cs.getPropertyValue("-webkit-backdrop-filter");
    });
    expect(filter).toContain("blur(");
  });

  test("layout dropdown covers sashes", async ({ page }) => {
    await openSample(page, "hello");
    await page.getByRole("button", { name: "Layout menu" }).click();
    await page.locator('[data-slot="dropdown-menu-content"]').waitFor();
    await expectNoSashOver(page, '[data-slot="dropdown-menu-content"]');
  });
});
