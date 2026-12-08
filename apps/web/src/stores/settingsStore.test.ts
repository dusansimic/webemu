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

test("sanitize validates the theme preference", () => {
  expect(DEFAULT_SETTINGS.theme).toBe("system");
  expect(sanitizeSettings({ theme: "light" }).theme).toBe("light");
  expect(sanitizeSettings({ theme: "dark" }).theme).toBe("dark");
  expect(sanitizeSettings({ theme: "solarized" }).theme).toBe("system");
  expect(sanitizeSettings({ theme: 3 }).theme).toBe("system");
});
