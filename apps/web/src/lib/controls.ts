import type { RunStatus } from "@webemu/emu-core";

export interface ControlInput {
  loaded: boolean;
  stale: boolean;
  assembling: boolean;
  status: RunStatus;
  canStepBack: boolean;
}

export interface Controls {
  assemble: boolean;
  stepInto: boolean;
  stepOver: boolean;
  stepOut: boolean;
  stepBack: boolean;
  run: boolean;
  pause: boolean;
  reset: boolean;
  /** F5 loads when nothing is loaded or the source is stale, otherwise runs. */
  primary: "assemble" | "run";
}

/** Which toolbar actions are available for the current session state. */
export function computeControls(i: ControlInput): Controls {
  const running = i.status === "running";
  const idle = !running && !i.assembling;
  const stepable = i.loaded && idle && (i.status === "paused" || i.status === "idle");
  const primary = !i.loaded || i.stale ? "assemble" : "run";
  return {
    assemble: !i.assembling,
    stepInto: stepable,
    stepOver: stepable,
    stepOut: stepable,
    stepBack: i.loaded && idle && i.canStepBack && i.status !== "waiting-input",
    run: stepable,
    pause: i.loaded && (running || i.status === "waiting-input"),
    reset: i.loaded && !i.assembling,
    primary,
  };
}
