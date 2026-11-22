/**
 * Sample-program registry. UI code stays architecture-agnostic: each architecture plugs its
 * samples in with `registerSamples(archId, samples)` from ONE bootstrap place
 * (`lib/builtinSamples.ts`) and the UI only ever calls `samplesFor` / `listSampleGroups`.
 */
export interface SampleDef {
  id: string;
  title: string;
  description: string;
  /** Program text of the project's entry file. */
  source: string;
  /** Dialect the sample is written in; defaults to the architecture's first dialect. */
  dialectId?: string;
}

const registry = new Map<string, SampleDef[]>();

/** Add (or replace by id) the samples offered for an architecture. */
export function registerSamples(archId: string, samples: readonly SampleDef[]): void {
  const byId = new Map((registry.get(archId) ?? []).map((s) => [s.id, s] as const));
  for (const s of samples) byId.set(s.id, s);
  registry.set(archId, [...byId.values()]);
}

export function samplesFor(archId: string): SampleDef[] {
  return registry.get(archId) ?? [];
}

export function findSample(archId: string, sampleId: string): SampleDef | undefined {
  return samplesFor(archId).find((s) => s.id === sampleId);
}

/** Architectures that have samples, in registration order. */
export function sampleArchIds(): string[] {
  return [...registry.entries()].filter(([, v]) => v.length > 0).map(([k]) => k);
}

/** Test helper. */
export function clearSamples(): void {
  registry.clear();
}
