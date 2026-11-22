/** Allowed step delays (ms): log-ish slider stops (index ↔ ms). */
export const DELAY_STEPS = [0, 10, 50, 100, 200, 500, 1000, 2000] as const;

export function delayToIndex(ms: number): number {
  let best = 0;
  for (let i = 0; i < DELAY_STEPS.length; i++) {
    if ((DELAY_STEPS[i] as number) <= ms) best = i;
  }
  return best;
}

export function indexToDelay(i: number): number {
  return DELAY_STEPS[Math.min(DELAY_STEPS.length - 1, Math.max(0, Math.round(i)))] as number;
}
