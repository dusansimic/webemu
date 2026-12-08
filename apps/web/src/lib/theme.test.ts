import { afterEach, expect, test } from "vitest";
import { applyTheme, resolveTheme, systemPrefersDark } from "./theme";

afterEach(() => {
  document.documentElement.className = "";
  document.documentElement.removeAttribute("style");
  document.documentElement.removeAttribute("data-theme");
});

test("resolveTheme", () => {
  expect(resolveTheme("system", true)).toBe("dark");
  expect(resolveTheme("system", false)).toBe("light");
  expect(resolveTheme("light", true)).toBe("light");
  expect(resolveTheme("dark", false)).toBe("dark");
});

test("systemPrefersDark is safe without matchMedia", () => {
  expect(typeof systemPrefersDark()).toBe("boolean");
});

test("applyTheme sets class, colorScheme and data-theme", () => {
  const root = document.documentElement;
  applyTheme("dark");
  expect(root.classList.contains("dark")).toBe(true);
  expect(root.classList.contains("light")).toBe(false);
  expect(root.style.colorScheme).toBe("dark");
  expect(root.dataset.theme).toBe("dark");
  applyTheme("light");
  expect(root.classList.contains("dark")).toBe(false);
  expect(root.classList.contains("light")).toBe(true);
  expect(root.style.colorScheme).toBe("light");
  expect(root.dataset.theme).toBe("light");
});
