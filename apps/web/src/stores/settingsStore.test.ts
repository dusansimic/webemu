import { expect, test } from "vitest";
import { DEFAULT_SETTINGS, sanitizeSettings } from "./settingsStore";

test("sanitize keeps valid values, clamps and defaults the rest", () => {
  expect(sanitizeSettings(undefined)).toEqual(DEFAULT_SETTINGS);
  expect(sanitizeSettings({ fontSize: 99, accent: "blue", followPc: false })).toEqual({
    ...DEFAULT_SETTINGS,
    fontSize: 24,
    accent: "blue",
    followPc: false,
  });
  expect(sanitizeSettings({ fontSize: "x", accent: "pink", showLinearAddresses: 1 })).toEqual(
    DEFAULT_SETTINGS,
  );
});

test("tabSize defaults to 8 and is clamped, rounded and validated", () => {
  expect(DEFAULT_SETTINGS.tabSize).toBe(8);
  expect(sanitizeSettings({ fontSize: 13 }).tabSize).toBe(8);
  expect(sanitizeSettings({ tabSize: 99 }).tabSize).toBe(16);
  expect(sanitizeSettings({ tabSize: 0 }).tabSize).toBe(1);
  expect(sanitizeSettings({ tabSize: 3.6 }).tabSize).toBe(4);
  expect(sanitizeSettings({ tabSize: "x" }).tabSize).toBe(8);
});
