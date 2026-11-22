/** jsdom has no layout: give every element a size so virtualized lists render rows. */
export function mockLayout(width = 800, height = 400): void {
  for (const [prop, value] of [
    ["offsetHeight", height],
    ["offsetWidth", width],
    ["clientHeight", height],
    ["clientWidth", width],
  ] as const) {
    Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get: () => value });
  }
  Object.defineProperty(HTMLElement.prototype, "getBoundingClientRect", {
    configurable: true,
    value: () => ({ x: 0, y: 0, top: 0, left: 0, right: width, bottom: height, width, height }),
  });
}

/** Make `scrollTop` / `scrollTo` stateful so virtualizers can scroll in jsdom. */
export function mockScroll(): void {
  const tops = new WeakMap<Element, number>();
  Object.defineProperty(HTMLElement.prototype, "scrollTop", {
    configurable: true,
    get(this: Element) {
      return tops.get(this) ?? 0;
    },
    set(this: Element, v: number) {
      tops.set(this, v);
    },
  });
  Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
    configurable: true,
    get(this: HTMLElement) {
      const first = this.firstElementChild as HTMLElement | null;
      return Number.parseInt(first?.style.height ?? "", 10) || 0;
    },
  });
  Object.defineProperty(HTMLElement.prototype, "scrollTo", {
    configurable: true,
    value(this: HTMLElement, opts?: ScrollToOptions | number) {
      const top = typeof opts === "number" ? 0 : (opts?.top ?? 0);
      tops.set(this, top);
      this.dispatchEvent(new Event("scroll"));
    },
  });
}
