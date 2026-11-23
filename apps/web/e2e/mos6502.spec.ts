import { expect, test } from "@playwright/test";
import { downloadItem, flat, programChunks } from "./download-helpers";
import { screenRows, setDelay, shot, status } from "./helpers";

/** Projects page -> "Open sample" -> the MOS 6502 sample with this id. */
async function openSample6502(page: import("@playwright/test").Page, id: string) {
  await page.goto("/");
  await page.getByRole("button", { name: "Open sample" }).click();
  await page.getByTestId(`sample-mos6502-${id}`).click();
  await page.waitForURL(/\/p\//);
  await page.getByTestId("status").waitFor();
  await page.getByTestId("code-editor").waitFor();
}

test("(6502-a) New Project dialog lists MOS 6502 and creates a project", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New project" }).click();
  await page.getByRole("combobox").first().click();
  await expect(page.getByRole("option", { name: "MOS 6502" })).toBeVisible();
  await page.getByRole("option", { name: "MOS 6502" }).click();
  await expect(page.getByRole("combobox").first()).toContainText("MOS 6502");
  await shot(page, "6502-new-project");
});

test("(6502-b) calls sample: Stack panel shows $01xx addresses, SP marker and return address", async ({
  page,
}) => {
  await openSample6502(page, "calls");
  await page.keyboard.press("F5");
  await expect(status(page)).toContainText("paused");
  for (let i = 0; i < 3; i++) await page.keyboard.press("F8"); // ldx, lda, jsr put
  await expect(status(page)).toContainText("3 steps");
  await page.getByRole("tab", { name: "Stack" }).click();
  await expect(page.getByTestId("stack-note-0")).toContainText("← SP");
  await expect(page.getByTestId("stack-addr-0")).toHaveText("01FB");
  await expect(page.getByTestId("stack-addr-1")).toHaveText("01FC");
  await expect(page.getByTestId("stack-note-1")).toContainText(/ret → start\+0x[0-9A-F]+/);
  await shot(page, "6502-stack");
});

test("(6502-c) hello runs to halt and prints on the screen", async ({ page }) => {
  await openSample6502(page, "hello");
  await setDelay(page, 0);
  await page.keyboard.press("F5");
  await expect(status(page)).toContainText("paused");
  await page.keyboard.press("F9");
  await expect(status(page)).toContainText("halted");
  await expect.poll(async () => (await screenRows(page))[0]).toBe("Hello, 6502!");
  await shot(page, "6502-hello");
});

test("(6502-d) .prg starts with the load address and .bin is the raw image", async ({ page }) => {
  await openSample6502(page, "hello");
  await page.keyboard.press("F5");
  await expect(status(page)).toContainText("paused");
  const prg = await downloadItem(page, "dl-bin-prg");
  const bin = await downloadItem(page, "dl-bin-bin");
  const { base, bytes } = flat(await programChunks(page));
  expect(prg.name).toMatch(/\.prg$/);
  expect(prg.bytes[0]).toBe(base & 0xff);
  expect(prg.bytes[1]).toBe(base >> 8);
  expect(Array.from(prg.bytes.slice(2))).toEqual(Array.from(bytes));
  expect(Array.from(bin.bytes)).toEqual(Array.from(bytes));
});
