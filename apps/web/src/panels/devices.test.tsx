import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { findDevices, ledBits, litSegments } from "@/lib/devicesView";
import { useSessionStore } from "@/stores/sessionStore";
import { DevicesPanel } from "./DevicesPanel";

afterEach(() => {
  cleanup();
  useSessionStore.setState({ views: {} });
});

const entry = (id: string, view: Record<string, unknown>) => ({ id, name: `Dev ${id}`, view });

describe("devicesView helpers", () => {
  test("findDevices ignores malformed entries", () => {
    expect(findDevices(undefined)).toEqual([]);
    expect(findDevices({ devices: "x" })).toEqual([]);
    expect(
      findDevices({ devices: [{ id: 1 }, { id: "a", view: {} }, entry("ok", { kind: "k" })] }).map(
        (d) => d.id,
      ),
    ).toEqual(["ok"]);
  });
  test("ledBits is MSB first; litSegments reads a-g, dp", () => {
    expect(ledBits({ kind: "led-bar", leds: 4, value: 0b0101 })).toEqual([
      { bit: 3, on: false },
      { bit: 2, on: true },
      { bit: 1, on: false },
      { bit: 0, on: true },
    ]);
    const s = litSegments(0x86);
    expect([s.a, s.b, s.c, s.dp]).toEqual([false, true, true, true]);
  });
});

describe("DevicesPanel", () => {
  test("shows an empty state without devices", () => {
    useSessionStore.setState({ views: {} });
    render(<DevicesPanel />);
    expect(screen.getByTestId("devices-empty")).toBeTruthy();
  });

  test("renders led-bar, seven-seg, switches and an unknown kind", () => {
    useSessionStore.setState({
      views: {
        devices: [
          entry("led", { kind: "led-bar", leds: 16, value: 0x8001, port: 0x10 }),
          entry("seg", { kind: "seven-seg", digits: [0x06, 0x5b, 0, 0x80], port: 0x20 }),
          entry("sw", { kind: "switches", count: 8, value: 0b101, port: 0x30 }),
          entry("odd", { kind: "thermometer", celsius: 21 }),
        ],
      },
    });
    render(<DevicesPanel />);
    expect(screen.getByTestId("led-15").dataset.on).toBe("true");
    expect(screen.getByTestId("led-0").dataset.on).toBe("true");
    expect(screen.getByTestId("led-7").dataset.on).toBe("false");
    expect(screen.getByText("port 0010h")).toBeTruthy();
    const d1 = screen.getByTestId("digit-1");
    expect(d1.querySelector('[data-seg="a"]')?.getAttribute("data-on")).toBe("true");
    expect(d1.querySelector('[data-seg="c"]')?.getAttribute("data-on")).toBe("false");
    expect(
      screen.getByTestId("digit-3").querySelector('[data-seg="dp"]')?.getAttribute("data-on"),
    ).toBe("true");
    expect(screen.getByTestId("switch-0").dataset.on).toBe("true");
    expect(screen.getByTestId("switch-1").dataset.on).toBe("false");
    expect(screen.getByText("(read-only)")).toBeTruthy();
    expect(screen.getByTestId("device-json").textContent).toContain("thermometer");
  });

  test("interactive switches toggle their bit through setDeviceInput", () => {
    const setDeviceInput = vi.fn(async () => {});
    useSessionStore.setState({
      setDeviceInput,
      views: {
        devices: [
          entry("sw", { kind: "switches", count: 8, value: 0b101, port: 0x30, interactive: true }),
        ],
      },
    });
    render(<DevicesPanel />);
    expect(screen.queryByText("(read-only)")).toBeNull();
    fireEvent.click(screen.getByTestId("switch-1"));
    expect(setDeviceInput).toHaveBeenLastCalledWith("sw", 0b111);
    fireEvent.click(screen.getByTestId("switch-0"));
    expect(setDeviceInput).toHaveBeenLastCalledWith("sw", 0b100);
  });

  test("non-interactive switches are disabled", () => {
    const setDeviceInput = vi.fn(async () => {});
    useSessionStore.setState({
      setDeviceInput,
      views: { devices: [entry("sw", { kind: "switches", count: 8, value: 0 })] },
    });
    render(<DevicesPanel />);
    fireEvent.click(screen.getByTestId("switch-3"));
    expect(setDeviceInput).not.toHaveBeenCalled();
  });
});
