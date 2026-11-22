/**
 * Downloads the SingleStepTests 65x02 NMOS 6502 suite (`6502/v1/<opcode>.json`) into
 * `.cache/singlestep/6502/`. Idempotent: existing non-empty files are skipped.
 *
 *   node --experimental-strip-types tools/fetch-tests-6502.ts [--all] [--limit N] [opcode-hex ...]
 *
 * Every upstream file holds 10 000 tests (about 5 MB) with one test per line. By default only the
 * first `--limit` tests (1000) of each file are fetched with an HTTP range request and stored as a
 * valid, shorter JSON array; `--all` downloads the complete files (about 1.3 GB in total).
 * Optional opcode prefixes (e.g. `a9 b1`) restrict the download to matching files.
 */
import { mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { get } from "node:https";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = "SingleStepTests/65x02";
const BRANCH = "main";
const DIR = "6502/v1";
const CONCURRENCY = 8;
const BYTES_PER_TEST = 800;
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, ".cache", "singlestep", "6502");
const headers = { "User-Agent": "webemu-fetch-tests" };

const args = process.argv.slice(2);
const all = args.includes("--all");
const limitIdx = args.indexOf("--limit");
const limit = limitIdx >= 0 ? Number(args[limitIdx + 1]) : 1000;
const filters = args
  .filter((a, i) => !a.startsWith("--") && !(limitIdx >= 0 && i === limitIdx + 1))
  .map((s) => s.toLowerCase());

function fetchBytes(url: string, range?: string, redirects = 5): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    get(url, { headers: range ? { ...headers, Range: `bytes=${range}` } : headers }, (res) => {
      const loc = res.headers.location;
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && loc) {
        res.resume();
        if (redirects <= 0) return reject(new Error(`too many redirects: ${url}`));
        return resolve(fetchBytes(new URL(loc, url).toString(), range, redirects - 1));
      }
      if (res.statusCode !== 200 && res.statusCode !== 206) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode} for ${url}`));
      }
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve(Buffer.concat(chunks)));
      res.on("error", reject);
    }).on("error", reject);
  });
}

async function exists(path: string): Promise<boolean> {
  try {
    return (await stat(path)).size > 0;
  } catch {
    return false;
  }
}

/** First `n` tests (one per line) of the array text, re-closed as a valid JSON array. */
function truncateTests(text: string, n: number): { json: string; count: number } {
  const lines = text.split("\n");
  const tests: string[] = [];
  for (const line of lines) {
    const t = line.trim().replace(/,$/, "");
    if (t.startsWith("{") && t.endsWith("}")) tests.push(t);
    if (tests.length >= n) break;
  }
  return { json: `[\n${tests.join(",\n")}\n]\n`, count: tests.length };
}

async function fetchOne(name: string): Promise<void> {
  const dest = join(outDir, name);
  const url = `https://raw.githubusercontent.com/${REPO}/${BRANCH}/${DIR}/${name}`;
  if (all) {
    await writeFile(`${dest}.part`, await fetchBytes(url));
    await rename(`${dest}.part`, dest);
    return;
  }
  let size = limit * BYTES_PER_TEST;
  for (;;) {
    const buf = await fetchBytes(url, `0-${size - 1}`);
    const whole = buf.length < size; // file shorter than the requested range
    const { json, count } = truncateTests(buf.toString("utf8"), limit);
    if (count >= limit || whole) {
      await writeFile(`${dest}.part`, json);
      await rename(`${dest}.part`, dest);
      return;
    }
    size *= 2;
  }
}

async function main(): Promise<void> {
  await mkdir(outDir, { recursive: true });
  const names = Array.from(
    { length: 256 },
    (_, i) => `${i.toString(16).padStart(2, "0")}.json`,
  ).filter((n) => filters.length === 0 || filters.some((f) => n.startsWith(f)));
  for (const f of await readdir(outDir)) if (f.endsWith(".part")) await rm(join(outDir, f));
  let done = 0;
  let fetched = 0;
  let failed = 0;
  const queue = [...names];
  const worker = async () => {
    for (let name = queue.shift(); name !== undefined; name = queue.shift()) {
      try {
        if (!(await exists(join(outDir, name)))) {
          await fetchOne(name);
          fetched++;
        }
      } catch (e) {
        failed++;
        console.error(`failed ${name}: ${(e as Error).message}`);
      }
      done++;
      if (done % 20 === 0 || done === names.length) console.log(`${done}/${names.length}`);
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  console.log(
    `done: ${fetched} downloaded, ${names.length - fetched - failed} cached, ${failed} failed`,
  );
  console.log(`-> ${outDir}`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
