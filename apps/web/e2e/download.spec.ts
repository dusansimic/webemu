import { expect, test } from "@playwright/test";
import { parseMz, relocateMz } from "@webemu/arch-x86";
import { strFromU8, unzipSync } from "fflate";
import {
  assemble,
  createX86Project,
  downloadItem,
  flat,
  openMenu,
  programChunks,
  programMeta,
  projectState,
} from "./download-helpers";
import { openSample } from "./helpers";

test("(dl-a) COM sample downloads a .com equal to the assembled image", async ({ page }) => {
  await openSample(page, "hello");
  await page.keyboard.press("F5");
  await page
    .getByTestId("status")
    .getByText(/paused/)
    .waitFor();
  const { name, bytes } = await downloadItem(page, "dl-bin-com");
  expect(name).toBe("main.com");
  const { base, bytes: image } = flat(await programChunks(page));
  expect(base % 0x10000).toBe(0x7100); // CS:100h at the default load segment
  expect(Array.from(bytes)).toEqual(Array.from(image));
  expect(bytes.length).toBeGreaterThan(0);
});

test("(dl-b) EXE template downloads a valid MZ file", async ({ page }) => {
  await createX86Project(page, "Exe Demo", "EXE program");
  await assemble(page);
  const { name, bytes } = await downloadItem(page, "dl-bin-exe");
  expect(name).toMatch(/\.exe$/);
  expect(bytes[0]).toBe(0x4d);
  expect(bytes[1]).toBe(0x5a);
  const mz = parseMz(bytes);
  expect(mz).toBeDefined();
  if (!mz) return;
  const meta = await programMeta(page);
  expect(mz.relocationCount).toBe(meta.relocations.length);
  expect(mz.relocationCount).toBeGreaterThan(0);
  const startSeg = ((meta.loadSegment ?? 0x0700) + 0x10) & 0xffff;
  const loaded = relocateMz(mz, startSeg);
  const chunks = await programChunks(page);
  const expected = new Uint8Array(loaded.length);
  for (const c of chunks) {
    const at = c.loadAddr - startSeg * 16;
    if (at >= 0) expected.set(c.bytes, at);
  }
  expect(Array.from(loaded)).toEqual(Array.from(expected));
});

test("(dl-c) binary and listing are gated on assemble / stale state", async ({ page }) => {
  await openSample(page, "hello");
  await openMenu(page);
  await expect(page.getByTestId("dl-bin")).toBeDisabled();
  await expect(page.getByTestId("dl-listing")).toHaveAttribute("data-disabled", "");
  await expect(page.getByTestId("dl-reason")).toHaveText("Assemble first");
  await page.keyboard.press("Escape");

  await page.keyboard.press("F5");
  await page
    .getByTestId("status")
    .getByText(/paused/)
    .waitFor();
  await openMenu(page);
  await expect(page.getByTestId("dl-bin-com")).toBeEnabled();
  await expect(page.getByTestId("dl-listing")).not.toHaveAttribute("data-disabled", "");
  await page.keyboard.press("Escape");

  await page.evaluate(() => {
    const w = window as unknown as {
      __webemu: {
        project: {
          getState(): {
            entry: string;
            files: Record<string, string>;
            setFile(p: string, t: string): void;
          };
        };
      };
    };
    const p = w.__webemu.project.getState();
    p.setFile(p.entry, `${p.files[p.entry]}\n; edited\n`);
  });
  await openMenu(page);
  await expect(page.getByTestId("dl-bin")).toBeDisabled();
  await expect(page.getByTestId("dl-reason")).toHaveText("Source changed — re-assemble");
  await page.keyboard.press("Escape");

  await page.keyboard.press("F5");
  await page
    .getByTestId("status")
    .getByText(/paused/)
    .waitFor();
  await openMenu(page);
  await expect(page.getByTestId("dl-bin-com")).toBeEnabled();
});

test("(dl-d) listing contains source lines and a symbol table", async ({ page }) => {
  await openSample(page, "hello");
  await page.keyboard.press("F5");
  await page
    .getByTestId("status")
    .getByText(/paused/)
    .waitFor();
  const { name, bytes } = await downloadItem(page, "dl-listing");
  expect(name).toBe("main.lst");
  const text = new TextDecoder().decode(bytes);
  expect(text).toContain("mov  dx, offset message");
  expect(text).toContain("; Symbols");
});

test("(dl-e) source download equals the editor text; zip holds every project file", async ({
  page,
}) => {
  await openSample(page, "hello");
  const st = await projectState(page);
  const src = await downloadItem(page, "dl-source");
  expect(src.name).toBe(st.activeFile.split("/").pop());
  expect(new TextDecoder().decode(src.bytes)).toBe(st.files[st.activeFile]);

  const zip = await downloadItem(page, "dl-zip");
  expect(zip.name).toMatch(/\.zip$/);
  const entries = unzipSync(zip.bytes);
  expect(Object.keys(entries).sort()).toEqual(Object.keys(st.files).sort());
  for (const [path, text] of Object.entries(st.files)) {
    expect(strFromU8(entries[path] as Uint8Array)).toBe(text);
  }
});
