import { expect, test } from "@playwright/test";
import { openSample } from "./helpers";

const hasDark = (page: import("@playwright/test").Page) =>
  page.evaluate(() => document.documentElement.classList.contains("dark"));

test("(a) system theme follows the emulated colour scheme", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  expect(await hasDark(page)).toBe(false);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.reload();
  expect(await hasDark(page)).toBe(true);
});

test("(b) a chosen theme persists across reloads", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  expect(await hasDark(page)).toBe(true);
  await page.getByTestId("theme-toggle").click();
  await page.getByRole("menuitemradio", { name: "Light" }).click();
  expect(await hasDark(page)).toBe(false);
  await page.reload();
  expect(await hasDark(page)).toBe(false);
});

test("(c) system preference reacts live to OS changes", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  expect(await hasDark(page)).toBe(false);
  await page.emulateMedia({ colorScheme: "dark" });
  await expect.poll(() => hasDark(page)).toBe(true);
  await page.emulateMedia({ colorScheme: "light" });
  await expect.poll(() => hasDark(page)).toBe(false);
});

test("(d) editor background matches the page in light mode", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await openSample(page, "hello");
  const bg = await page.evaluate(() => {
    const ed = document.querySelector(".cm-editor") as HTMLElement;
    return {
      editor: getComputedStyle(ed).backgroundColor,
      body: getComputedStyle(document.body).backgroundColor,
    };
  });
  expect(bg.editor).toBe(bg.body);
  expect(bg.editor).toMatch(/^(rgb\(255, 255, 255\)|color\(srgb 1 1 1\)|oklch\(1 0 0\))/);
});
