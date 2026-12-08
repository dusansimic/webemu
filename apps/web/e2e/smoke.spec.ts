import { expect, test } from "@playwright/test";

/**
 * Smoke tests against the production build (`vite preview`).
 * UI only: `window.__webemu` does not exist in production builds.
 */

test.beforeEach(async ({ page }) => {
  // run without the per-instruction delay so programs finish quickly
  await page.addInitScript(() => {
    try {
      localStorage.setItem("webemu.delay.v1", "0");
    } catch {}
  });
});

/** Open a sample; empty `archPrefix` means "any arch except 6502" (the x86 family). */
async function openSample(page: import("@playwright/test").Page, archPrefix: string, id: string) {
  await page.goto("/");
  await page.getByRole("button", { name: "Open sample" }).click();
  const sel = archPrefix
    ? `[data-testid="sample-${archPrefix}-${id}"]`
    : `[data-testid^="sample-"][data-testid$="-${id}"]:not([data-testid^="sample-mos6502-"])`;
  await page.locator(sel).first().click();
  await page.waitForURL(/\/p\//);
  await page.getByTestId("status").waitFor();
  await page.getByTestId("code-editor").waitFor();
}

async function runToHalt(page: import("@playwright/test").Page) {
  const status = page.getByTestId("status");
  await page.keyboard.press("F5");
  await expect(status).toContainText("paused");
  await page.keyboard.press("F9");
  await expect(status).toContainText("halted");
}

test("(a) projects page loads", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle("webemu");
  await expect(page.getByRole("heading", { name: "webemu", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Open sample" })).toBeVisible();
  await expect(page.getByRole("button", { name: "New project" })).toBeVisible();
});

test("(b) x86 hello sample assembles, runs to halt and draws on the screen", async ({ page }) => {
  await openSample(page, "", "hello");
  await runToHalt(page);
  // the screen is a canvas: check that it holds more than one colour
  const canvas = page.getByTestId("screen-canvas");
  await expect(canvas).toBeVisible();
  await expect
    .poll(() =>
      canvas.evaluate((el) => {
        const c = el as HTMLCanvasElement;
        const d = c.getContext("2d")?.getImageData(0, 0, c.width, c.height).data;
        if (!d) return 0;
        const first = [d[0], d[1], d[2]].join();
        let diff = 0;
        for (let i = 0; i < d.length; i += 4)
          if ([d[i], d[i + 1], d[i + 2]].join() !== first) diff++;
        return diff;
      }),
    )
    .toBeGreaterThan(50);
});

test("(c) a new project survives a reload", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New project" }).click();
  await page.getByPlaceholder("My program").fill("smoke persist");
  await page.getByRole("button", { name: "Create" }).click();
  await page.waitForURL(/\/p\//);
  await page.goto("/");
  const list = page.getByTestId("project-list");
  await expect(list).toContainText("smoke persist");
  await page.reload();
  await expect(page.getByTestId("project-list")).toContainText("smoke persist");
});

test("(d) 6502 hello sample runs to halt", async ({ page }) => {
  await openSample(page, "mos6502", "hello");
  await runToHalt(page);
});

test("(e) deep link to an unknown project route renders the app", async ({ page }) => {
  const res = await page.goto("/p/does-not-exist");
  expect(res?.status()).toBe(200);
  await expect(page.locator("#root")).not.toBeEmpty();
  await expect(page).toHaveTitle("webemu");
  // unknown project: the app shows its own UI (IDE shell or projects page), never a blank page
  await expect(page.locator("#root *").first()).toBeVisible();
});

test("(f) theme class follows the colour scheme in the production build", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.reload();
  await expect(page.locator("html")).toHaveClass(/dark/);
});
