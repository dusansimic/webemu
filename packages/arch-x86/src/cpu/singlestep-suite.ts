/// <reference types="node" />
import { afterAll, describe, expect, it } from "vitest";
import { runFile, SstRig, sstAvailable, sstFiles, sstLimit } from "./singlestep-lib";

/** Shard `shard` of `of`: the suite is split over several test files so Vitest threads run in parallel. */
export function defineSingleStepSuite(shard: number, of: number): void {
  if (!sstAvailable()) {
    describe(`SingleStepTests 8088 (shard ${shard})`, () => {
      it.skip("cache missing: run `mise run fetch-tests` to download the suite", () => {});
    });
    return;
  }
  const limit = sstLimit();
  const files = sstFiles().filter((_, i) => i % of === shard);
  describe(`SingleStepTests 8088 (shard ${shard}/${of}, ${limit === Number.POSITIVE_INFINITY ? "all" : limit} per file)`, () => {
    const rig = new SstRig();
    let total = 0;
    let failedTests = 0;
    const failing: string[] = [];
    afterAll(() => {
      const pct = total === 0 ? 100 : (100 * (total - failedTests)) / total;
      console.log(
        `SingleStepTests shard ${shard}/${of}: ${total - failedTests}/${total} passed (${pct.toFixed(3)}%)${failing.length ? `; failing opcodes: ${failing.join(", ")}` : ""}`,
      );
    });
    for (const stem of files) {
      it(`opcode ${stem}`, { timeout: 120_000 }, () => {
        const r = runFile(rig, stem, limit);
        total += r.total;
        failedTests += r.failed;
        if (r.failed > 0) failing.push(`${stem} (${r.failed}/${r.total})`);
        if (r.failed > 0)
          console.log(`FAIL ${stem}: ${r.failed}/${r.total}\n  ${r.samples.join("\n  ")}`);
        expect(r.failed / r.total).toBeLessThanOrEqual(Number(process.env.SST_TOLERANCE ?? 0));
      });
    }
  });
}
