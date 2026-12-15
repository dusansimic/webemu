import { expect, type Page, test } from "@playwright/test";
import { openSample, shot, status } from "./helpers";

const ACCEPTANCE = `org 100h
start: jmp fwd
nop
fwd: mov ax, [bx+si+4]
mov al, msg
je start
jmp far ptr start
int 21h
mov word ptr es:[di-2], 1234h
msg db 65
`;

/** 0700:0103 */
const FWD = 0x7103;

interface Handle {
  __webemu: {
    project: { getState(): { entry: string; setFile(p: string, t: string): void } };
    session: { getState(): { setRegister(id: string, v: bigint): Promise<void> } };
    layout: {
      getState(): {
        dockApi: {
          getPanel(id: string): {
            api: {
              close(): void;
              setActive(): void;
              moveTo(o: { group: unknown; position: string }): void;
            };
            group: unknown;
          } | null;
        } | null;
      };
    };
  };
}

async function loadAcceptance(page: Page): Promise<void> {
  await openSample(page, "hello");
  await page.evaluate((src) => {
    const p = (window as unknown as Handle).__webemu.project.getState();
    p.setFile(p.entry, src);
  }, ACCEPTANCE);
  await page.keyboard.press("F5");
  await expect(status(page)).toContainText("paused");
}

const listingRow = (page: Page, text: RegExp) =>
  page.getByTestId("listing-row").filter({ hasText: text });
const dialog = (page: Page) => page.getByTestId("instruction-dialog");
const cell = (page: Page, addr: number) => page.getByTestId(`mem-${addr}`);

async function openJmp(page: Page): Promise<void> {
  await listingRow(page, /jmp fwd/i)
    .getByRole("button", { name: "Explain EB 01" })
    .click();
  await expect(dialog(page)).toBeVisible();
}

async function expectSelected(page: Page, addr: number): Promise<void> {
  await expect(cell(page, addr)).toHaveAttribute("data-cursor", "true");
  await expect(cell(page, addr)).toBeInViewport();
  await expect(page.getByRole("grid", { name: "Memory" })).toBeFocused();
}

test.describe("desktop", () => {
  test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await loadAcceptance(page);
  });

  test("the acceptance program: jmp explains the distance, data rows have no button", async ({
    page,
  }) => {
    await openJmp(page);
    const d = dialog(page);
    await expect(d.getByRole("heading", { name: "JMP 0103h" })).toBeVisible();
    await expect(d.getByTestId("instr-calc")).toContainText("0102h + 01h = 0103h");
    await expect(d.getByTestId("instr-address-link")).toHaveText("0700:0103");
    await expect(d.getByTestId("instr-label")).toHaveText("fwd");
    await shot(page, "instr-jmp-dark");
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();

    await expect(listingRow(page, /msg db 65/i)).toBeVisible();
    await expect(listingRow(page, /msg db 65/i).getByTestId("instr-bytes")).toHaveCount(0);
  });

  test("the ModRM example shows the register calculation", async ({ page }) => {
    await page.evaluate(() =>
      (window as unknown as Handle).__webemu.session.getState().setRegister("DI", 0x200n),
    );
    await listingRow(page, /es:\[di-2\]/i)
      .getByRole("button", { name: /Explain 26 C7 45 FE 34 12/ })
      .click();
    const d = dialog(page);
    await expect(d.getByTestId("instr-part")).toHaveCount(5);
    await expect(d.getByTestId("instr-bits")).toHaveText(["1", "01", "000", "101"]);
    await expect(d.getByTestId("instr-calc")).toContainText("DI 0200h - 02h = 01FEh");
    await expect(d.getByTestId("instr-address-link")).toHaveText("0700:01FE");
    await expect(d.getByTestId("instr-live-note")).toContainText("DI");
    await shot(page, "instr-modrm-dark");
  });

  test("clicking one byte highlights its part", async ({ page }) => {
    await listingRow(page, /je start/i)
      .locator('[data-byte="1"]')
      .click();
    const active = dialog(page).locator('[data-testid="instr-part"][data-active="true"]');
    await expect(active).toHaveCount(1);
    await expect(active).toHaveAttribute("data-kind", "distance");
  });

  test("keyboard: Enter opens, Escape closes and returns the focus", async ({ page }) => {
    const btn = listingRow(page, /jmp fwd/i).getByTestId("instr-bytes");
    await btn.focus();
    await page.keyboard.press("Enter");
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page).locator('[data-active="true"]')).toHaveCount(0);
    // stepping shortcuts do nothing while the dialog shows frozen values
    await page.keyboard.press("F8");
    await expect(status(page)).not.toContainText("1 steps");
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
    await expect(btn).toBeFocused();
  });

  test("link with the Memory panel visible", async ({ page }) => {
    await openJmp(page);
    await dialog(page).getByTestId("instr-address-link").click();
    await expect(dialog(page)).toBeHidden();
    await expectSelected(page, FWD);
  });

  test("link with the Memory panel behind another tab", async ({ page }) => {
    await page.evaluate(() => {
      const api = (window as unknown as Handle).__webemu.layout.getState().dockApi;
      const mem = api?.getPanel("memory");
      const screen = api?.getPanel("screen");
      if (!mem || !screen) throw new Error("panels missing");
      mem.api.moveTo({ group: screen.group, position: "center" });
      screen.api.setActive();
    });
    await expect(page.getByTestId("memory-panel")).toBeHidden();
    await openJmp(page);
    await dialog(page).getByTestId("instr-address-link").click();
    await expect(page.getByTestId("memory-panel")).toBeVisible();
    await expectSelected(page, FWD);
  });

  test("link with the Memory panel closed", async ({ page }) => {
    await page.evaluate(() =>
      (window as unknown as Handle).__webemu.layout
        .getState()
        .dockApi?.getPanel("memory")
        ?.api.close(),
    );
    await expect(page.getByTestId("memory-panel")).toHaveCount(0);
    await openJmp(page);
    await dialog(page).getByTestId("instr-address-link").click();
    await expect(page.getByTestId("memory-panel")).toBeVisible();
    await expectSelected(page, FWD);
  });

  test("interrupt vector selects four bytes", async ({ page }) => {
    await listingRow(page, /int 21h/i)
      .getByRole("button", { name: "Explain CD 21" })
      .click();
    await dialog(page).getByTestId("instr-address-link").click();
    await expectSelected(page, 0x84);
    await expect(page.getByTestId("memory-selection")).toContainText("length 4");
  });
});

test("light theme", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await loadAcceptance(page);
  await openJmp(page);
  await expect(dialog(page)).toBeVisible();
  await shot(page, "instr-jmp-light");
});

test.describe("mobile", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the dialog fits 390 px and its link opens the Memory tab", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await openSample(page, "hello");
    await page.evaluate((src) => {
      const p = (window as unknown as Handle).__webemu.project.getState();
      p.setFile(p.entry, src);
    }, ACCEPTANCE);
    await page.keyboard.press("F5");
    await expect(status(page)).toContainText("paused");
    await page.getByRole("tab", { name: "Disassembly", exact: true }).click();
    await openJmp(page);
    const box = await dialog(page).boundingBox();
    expect(box?.x).toBeGreaterThanOrEqual(0);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390);
    await shot(page, "instr-mobile");
    await dialog(page).getByTestId("instr-address-link").click();
    await expect(page.getByRole("tab", { name: "Memory", exact: true })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expectSelected(page, FWD);
  });
});
