import type { Page } from "@playwright/test";
import { test } from "@playwright/test";
import { assemble, createX86Project, openMenu } from "./download-helpers";
import { openSample } from "./helpers";

const OUT = "test-results/pr-screens";
const CLIP = { x: 720, y: 0, width: 720, height: 400 };

// Screenshots for PR descriptions only; opt in with PR_SCREENS=1.
test.skip(!process.env.PR_SCREENS, "set PR_SCREENS=1 to capture PR screenshots");

async function menuShot(page: Page, name: string) {
  await openMenu(page);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/${name}.png`, clip: CLIP });
}

test("pr screens: download menu x86 COM, enabled", async ({ page }) => {
  await openSample(page, "hello");
  await page.keyboard.press("F5");
  await page
    .getByTestId("status")
    .getByText(/paused/)
    .waitFor();
  await menuShot(page, "download-menu-enabled");
});

test("pr screens: download menu EXE", async ({ page }) => {
  await createX86Project(page, "Exe Demo", "EXE program");
  await assemble(page);
  await menuShot(page, "download-menu-exe");
});

test("pr screens: download menu disabled before assemble", async ({ page }) => {
  await openSample(page, "hello");
  await menuShot(page, "download-menu-disabled");
});

test("pr screens: download menu 6502", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Open sample" }).click();
  await page.getByTestId("sample-mos6502-hello").click();
  await page.waitForURL(/\/p\//);
  await page.getByTestId("code-editor").waitFor();
  await page.keyboard.press("F5");
  await page
    .getByTestId("status")
    .getByText(/paused/)
    .waitFor();
  await menuShot(page, "download-menu-6502");
});

test("pr screens: projects page zip button", async ({ page }) => {
  await openSample(page, "hello");
  await page.goto("/");
  const btn = page.getByRole("button", { name: /^Download .* as zip$/ }).first();
  await btn.waitFor();
  await btn.hover();
  await page.waitForTimeout(1200);
  await page.screenshot({
    path: `${OUT}/projects-zip-button.png`,
    clip: { x: 360, y: 330, width: 720, height: 160 },
  });
});
