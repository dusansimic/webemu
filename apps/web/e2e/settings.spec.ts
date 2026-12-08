import { expect, test } from "@playwright/test";
import { openSample } from "./helpers";

test("editor tab size is configurable and persists", async ({ page }) => {
  await openSample(page, "hello");
  const tabSize = () =>
    page.locator(".cm-content").evaluate((el) => getComputedStyle(el).getPropertyValue("tab-size"));
  await expect.poll(tabSize).toBe("8");

  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByLabel("Editor tab size").fill("4");
  await page.getByRole("button", { name: "Save" }).click();
  await expect.poll(tabSize).toBe("4");

  await page.reload();
  await page.getByTestId("code-editor").waitFor();
  await expect.poll(tabSize).toBe("4");
});
