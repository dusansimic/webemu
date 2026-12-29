import { expect, test } from "@playwright/test";
import { openSample, screenRows, sessionState, setDelay, shot, status } from "./helpers";

test("(a) hello: F5, F8 x3 -> steps in badge, AX/DX changed", async ({ page }) => {
  await openSample(page, "hello");
  await page.keyboard.press("F5");
  await expect(status(page)).toContainText("paused");
  for (let i = 0; i < 3; i++) await page.keyboard.press("F8");
  await expect(status(page)).toContainText("3 steps");
  // after `mov dx,..; mov ah,09h; int 21h` DX and AX differ from the initial state
  const dx = await sessionState<string>(page, "s => s.snapshot.regs.DX.toString()");
  const ax = await sessionState<string>(page, "s => s.snapshot.regs.AX.toString()");
  expect(dx).not.toBe("0");
  expect(ax).not.toBe("0");
  // step once more: the Registers panel highlights what the last step changed
  await page.keyboard.press("F8");
  await expect(status(page)).toContainText("4 steps");
  await expect(page.locator('[data-testid^="reg-"][data-changed="true"]').first()).toBeVisible();
  await shot(page, "a-hello-steps");
});

test("(a2) Explain panel describes the last instruction", async ({ page }) => {
  await openSample(page, "hello");
  await page.keyboard.press("F5");
  await expect(status(page)).toContainText("paused");
  await page.keyboard.press("F8");
  await page.getByRole("tab", { name: "Explain" }).click();
  await expect(page.getByTestId("explain-instr")).toContainText(/mov\s+dx/i);
  await expect(page.getByTestId("explain-reg-DX")).toHaveAttribute("data-changed", "true");
  await shot(page, "a2-explain");
});

test("(b) Step Back restores IP", async ({ page }) => {
  await openSample(page, "hello");
  await page.keyboard.press("F5");
  await expect(status(page)).toContainText("paused");
  await page.keyboard.press("F8");
  await page.keyboard.press("F8");
  await expect(status(page)).toContainText("2 steps");
  const pc2 = await sessionState<number>(page, "s => s.snapshot.pc");
  await page.keyboard.press("F8");
  await expect(status(page)).toContainText("3 steps");
  expect(await sessionState<number>(page, "s => s.snapshot.pc")).not.toBe(pc2);
  await page.keyboard.press("F7");
  await expect(status(page)).toContainText("2 steps");
  expect(await sessionState<number>(page, "s => s.snapshot.pc")).toBe(pc2);
  await shot(page, "b-step-back");
});

test("(c) video: run to halt, Screen canvas is not empty", async ({ page }) => {
  await openSample(page, "video");
  await setDelay(page, 0);
  await page.keyboard.press("F5");
  await expect(status(page)).toContainText("paused");
  await page.keyboard.press("F9");
  await expect(status(page)).toContainText("halted");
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
    .toBeGreaterThan(100);
  await shot(page, "c-video");
});

test("(d) keyecho: type ab, Esc -> halted, text on screen", async ({ page }) => {
  await openSample(page, "keyecho");
  await setDelay(page, 0);
  await page.keyboard.press("F5");
  await expect(status(page)).toContainText("paused");
  await page.keyboard.press("F9");
  await expect(status(page)).toContainText("waiting-input");
  await page.getByTestId("screen-focus").click();
  await page.keyboard.type("ab");
  await page.keyboard.press("Escape");
  await expect(status(page)).toContainText("halted");
  const rows = await screenRows(page);
  const text = rows.join("\n");
  expect(text).toContain("Type something");
  expect(text).toContain("ab");
  expect(text).toContain("Bye!");
  await shot(page, "d-keyecho");
});

test("(e) breakpoint via gutter: F9 stops there", async ({ page }) => {
  await openSample(page, "hello");
  await setDelay(page, 0);
  // line 12: `mov ah, 09h`
  const line = page.locator(".cm-line").nth(11);
  await expect(line).toContainText("mov  ah");
  const lb = await line.boundingBox();
  const gb = await page.locator(".cm-bp-gutter").boundingBox();
  if (!lb || !gb) throw new Error("editor not laid out");
  await page.mouse.click(gb.x + gb.width / 2, lb.y + lb.height / 2);
  await expect
    .poll(() =>
      sessionState<unknown>(page, "s => 0").then(() =>
        page.evaluate(() => {
          const w = window as unknown as {
            __webemu: {
              project: { getState(): { prefs: { breakpoints: Record<string, number[]> } } };
            };
          };
          return Object.values(w.__webemu.project.getState().prefs.breakpoints).flat();
        }),
      ),
    )
    .toEqual([12]);
  await page.keyboard.press("F5");
  await expect(status(page)).toContainText("paused");
  await page.keyboard.press("F9");
  await expect(status(page)).toContainText("paused");
  await expect
    .poll(() => sessionState<string | undefined>(page, "s => s.lastStop && s.lastStop.reason"))
    .toBe("breakpoint");
  await expect(status(page)).toContainText("1 steps");
  await shot(page, "e-breakpoint");
});

test("(e2) lineinput: step into the 0Ah INT, keys echo, Enter completes the step", async ({
  page,
}) => {
  await openSample(page, "lineinput");
  await page.keyboard.press("F5");
  await expect(status(page)).toContainText("paused");
  for (let i = 0; i < 5; i++) await page.keyboard.press("F8");
  await expect(status(page)).toContainText("5 steps");
  await page.keyboard.press("F8"); // the INT 21h with AH=0Ah
  await expect(status(page)).toContainText("waiting-input");
  await page.getByTestId("screen-focus").click();
  await page.keyboard.type("hey");
  await expect.poll(() => screenRows(page).then((r) => r.join("\n"))).toContain("Enter text: hey");
  await expect(status(page)).toContainText("waiting-input");
  await page.keyboard.press("Enter");
  await expect(status(page)).toContainText("paused");
  await shot(page, "e2-lineinput-step");
});

test("(e3) lineinput: pause during the wait, run again, finish the line", async ({ page }) => {
  await openSample(page, "lineinput");
  await setDelay(page, 0);
  await page.keyboard.press("F5");
  await expect(status(page)).toContainText("paused");
  await page.keyboard.press("F9");
  await expect(status(page)).toContainText("waiting-input");
  await page.keyboard.press("F9"); // pause
  await expect(status(page)).toContainText("paused");
  await page.keyboard.press("F9");
  await expect(status(page)).toContainText("waiting-input");
  await page.getByTestId("screen-focus").click();
  await page.keyboard.type("hey");
  await expect.poll(() => screenRows(page).then((r) => r.join("\n"))).toContain("Enter text: hey");
  await page.keyboard.press("Enter");
  await expect(status(page)).toContainText("halted");
  expect((await screenRows(page)).join("\n")).toContain("Reversed:   yeh");
  await shot(page, "e3-lineinput-pause");
});

test("(e4) lineinput: a breakpoint on the 0Ah INT stops once", async ({ page }) => {
  await openSample(page, "lineinput");
  await setDelay(page, 0);
  // line 19: `int 21h` after `mov ah, 0Ah`
  const line = page.locator(".cm-line").nth(18);
  await expect(line).toContainText("int");
  const lb = await line.boundingBox();
  const gb = await page.locator(".cm-bp-gutter").boundingBox();
  if (!lb || !gb) throw new Error("editor not laid out");
  await page.mouse.click(gb.x + gb.width / 2, lb.y + lb.height / 2);
  await page.keyboard.press("F5");
  await expect(status(page)).toContainText("paused");
  await page.keyboard.press("F9");
  await expect
    .poll(() => sessionState<string | undefined>(page, "s => s.lastStop && s.lastStop.reason"))
    .toBe("breakpoint");
  await page.keyboard.press("F9");
  await expect(status(page)).toContainText("waiting-input");
  await page.getByTestId("screen-focus").click();
  await page.keyboard.type("hey");
  await expect.poll(() => screenRows(page).then((r) => r.join("\n"))).toContain("Enter text: hey");
  await expect(status(page)).toContainText("waiting-input");
  await page.keyboard.press("Enter");
  await expect(status(page)).toContainText("halted");
  expect((await screenRows(page)).join("\n")).toContain("Reversed:   yeh");
});

test("(f) Variables: change format to CHAR on a string var", async ({ page }) => {
  await openSample(page, "hello");
  await page.keyboard.press("F5");
  await expect(status(page)).toContainText("paused");
  await page.getByRole("tab", { name: "Variables" }).click();
  const select = page.getByTestId("var-format-message");
  await expect(select).toBeVisible();
  await select.selectOption({ label: "CHAR" });
  await expect(page.getByTestId("var-value-message")).toContainText("Hello");
  await shot(page, "f-variables-char");
});

test.describe("mobile", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("(g) 390x844 shows the tab fallback with every panel", async ({ page }) => {
    await openSample(page, "hello");
    await expect(page.getByTestId("mobile-layout")).toBeVisible();
    const tabs = page.getByRole("tab");
    expect(await tabs.count()).toBeGreaterThanOrEqual(11);
    for (const name of ["Editor", "Registers", "Flags", "Explain", "Disassembly", "Screen"]) {
      await expect(page.getByRole("tab", { name, exact: true })).toBeAttached();
    }
    await shot(page, "g-mobile");
  });
});

test("deleting all code while a program is loaded keeps the IDE open", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await openSample(page, "hello");
  await page.keyboard.press("F5");
  await expect(status(page)).toContainText("paused");
  await expect(page.locator(".cm-current-instr")).toBeVisible();
  const content = page.locator(".cm-content");
  await content.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Delete");
  await expect(content).toHaveText("");
  await page.keyboard.type("nop");
  await expect(content).toHaveText("nop");
  await expect(status(page)).toBeVisible();
  expect(errors).toEqual([]);
});
