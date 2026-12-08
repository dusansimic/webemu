import {
  type DeviceEntry,
  findDevices,
  isLedBar,
  isSevenSeg,
  isSwitches,
  type LedBarViewLike,
  ledBits,
  litSegments,
  portText,
  SEGMENT_NAMES,
  type SevenSegViewLike,
  type SwitchesViewLike,
} from "@/lib/devicesView";
import { cn } from "@/lib/utils";
import { useSessionStore } from "@/stores/sessionStore";

function LedBar({ view }: { view: LedBarViewLike }) {
  return (
    <div className="flex gap-1" data-testid="led-bar">
      {ledBits(view).map(({ bit, on }) => (
        <div key={bit} className="flex flex-col items-center gap-0.5">
          <div
            data-testid={`led-${bit}`}
            data-on={on}
            className={cn(
              "size-4 rounded-full border",
              on
                ? "border-red-300 bg-red-500 shadow-[0_0_8px_2px_rgb(239_68_68/0.7)]"
                : "border-border bg-muted",
            )}
          />
          <span className="font-mono text-[10px] text-muted-foreground">{bit}</span>
        </div>
      ))}
    </div>
  );
}

/** Segment polygons in a 40x72 box (a top, b top right, c bottom right, d bottom, e bottom left, f top left, g middle). */
const SEG_POINTS: Record<string, string> = {
  a: "8,4 32,4 28,9 12,9",
  b: "34,6 34,32 29,30 29,11",
  c: "34,40 34,66 29,61 29,42",
  d: "8,68 32,68 28,63 12,63",
  e: "6,40 6,66 11,61 11,42",
  f: "6,6 6,32 11,30 11,11",
  g: "9,36 31,36 27,40 13,40 9,36 13,32 27,32",
};

function Digit({ byte, index }: { byte: number; index: number }) {
  const lit = litSegments(byte);
  return (
    <svg
      viewBox="0 0 44 72"
      className="h-16 w-10"
      role="img"
      aria-label={`digit ${index}`}
      data-testid={`digit-${index}`}
      data-byte={byte}
    >
      {SEGMENT_NAMES.filter((n) => n !== "dp").map((n) => (
        <polygon
          key={n}
          points={SEG_POINTS[n]}
          data-seg={n}
          data-on={lit[n]}
          className={lit[n] ? "fill-amber-500 dark:fill-amber-400" : "fill-muted"}
        />
      ))}
      <circle
        cx="39"
        cy="66"
        r="3"
        data-seg="dp"
        data-on={lit.dp}
        className={lit.dp ? "fill-amber-500 dark:fill-amber-400" : "fill-muted"}
      />
    </svg>
  );
}

function SevenSeg({ view }: { view: SevenSegViewLike }) {
  return (
    <div className="flex gap-2 rounded-md bg-black/60 p-2" data-testid="seven-seg">
      {view.digits.map((b, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: digit position is its identity
        <Digit key={i} byte={b} index={i} />
      ))}
    </div>
  );
}

function Switches({ id, view }: { id: string; view: SwitchesViewLike }) {
  const setDeviceInput = useSessionStore((s) => s.setDeviceInput);
  const bits = Array.from({ length: view.count }, (_, i) => view.count - 1 - i);
  const interactive = view.interactive === true;
  return (
    <div className="flex gap-1.5" data-testid="switches">
      {bits.map((b) => {
        const on = ((view.value >>> b) & 1) === 1;
        return (
          <div key={b} className="flex flex-col items-center gap-0.5">
            <button
              type="button"
              data-testid={`switch-${b}`}
              data-on={on}
              disabled={!interactive}
              aria-pressed={on}
              aria-label={`switch ${b}`}
              onClick={() => void setDeviceInput(id, view.value ^ (1 << b))}
              className={cn(
                "flex h-7 w-4 rounded-sm border p-0.5",
                interactive ? "cursor-pointer" : "cursor-default",
                on ? "items-start bg-emerald-500/30" : "items-end bg-muted",
              )}
            >
              <div
                className={cn(
                  "h-3 w-full rounded-[2px]",
                  on ? "bg-emerald-600 dark:bg-emerald-400" : "bg-zinc-400 dark:bg-zinc-500",
                )}
              />
            </button>
            <span className="font-mono text-[10px] text-muted-foreground">{b}</span>
          </div>
        );
      })}
    </div>
  );
}

function renderView(d: DeviceEntry) {
  const v = d.view;
  if (isLedBar(v)) return <LedBar view={v} />;
  if (isSevenSeg(v)) return <SevenSeg view={v} />;
  if (isSwitches(v)) return <Switches id={d.id} view={v} />;
  return (
    <pre
      className="max-h-40 overflow-auto rounded bg-muted p-2 font-mono text-xs"
      data-testid="device-json"
    >
      {JSON.stringify(v, null, 2)}
    </pre>
  );
}

/** "Devices" panel: renders every virtual device the machine reports in `views.devices` by `kind`. */
export function DevicesPanel() {
  const views = useSessionStore((s) => s.views);
  const devices = findDevices(views);
  if (devices.length === 0) {
    return (
      <div className="p-3 text-sm text-muted-foreground" data-testid="devices-empty">
        This machine has no virtual devices.
      </div>
    );
  }
  return (
    <div className="flex h-full flex-col gap-3 overflow-auto p-3" data-testid="devices-panel">
      {devices.map((d) => {
        const port = typeof d.view.port === "number" ? portText(d.view.port) : "";
        return (
          <section key={d.id} className="flex flex-col gap-1.5" data-testid={`device-${d.id}`}>
            <h3 className="flex items-baseline gap-2 text-xs font-medium text-muted-foreground">
              <span>{d.name}</span>
              {port && <span className="font-mono">port {port}</span>}
              {isSwitches(d.view) && d.view.interactive !== true && <span>(read-only)</span>}
            </h3>
            {renderView(d)}
          </section>
        );
      })}
    </div>
  );
}
