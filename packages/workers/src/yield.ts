/**
 * Yield to the event loop so queued messages (pause(), input(), ...) run.
 * Browsers/workers: MessageChannel (not clamped like nested setTimeout).
 * Node/tests: setImmediate; last resort setTimeout(0).
 */
type Resolver = () => void;

let channel: MessageChannel | null = null;
const pending: Resolver[] = [];

function viaChannel(): Promise<void> {
  if (!channel) {
    channel = new MessageChannel();
    channel.port1.onmessage = () => pending.shift()?.();
  }
  const port = channel.port2;
  return new Promise<void>((resolve) => {
    pending.push(resolve);
    port.postMessage(null);
  });
}

export function yieldToEventLoop(): Promise<void> {
  const g = globalThis as { setImmediate?: (fn: () => void) => unknown };
  if (typeof g.setImmediate === "function") {
    const si = g.setImmediate;
    return new Promise<void>((resolve) => si(resolve));
  }
  if (typeof MessageChannel !== "undefined") return viaChannel();
  return new Promise<void>((resolve) => setTimeout(resolve, 0));
}
