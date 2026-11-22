/**
 * Downloads the SingleStepTests 8088 v2 suite (per-opcode .json.gz + metadata.json) into
 * `.cache/singlestep/8088/`. Idempotent: existing non-empty files are skipped.
 *
 *   node --experimental-strip-types tools/fetch-tests.ts [--undefined] [name-prefix ...]
 *
 * Optional name prefixes (e.g. `00 F6`) restrict the download to matching files.
 * `--undefined` fetches the optional `v2_undefined` set (tricky undefined forms) into
 * `.cache/singlestep/8088-undefined/` instead.
 */
import { createWriteStream } from "node:fs";
import { mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { get } from "node:https";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = "SingleStepTests/8088";
const BRANCH = "main";
const undefinedSet = process.argv.includes("--undefined");
const DIR = undefinedSet ? "v2_undefined" : "v2";
const CONCURRENCY = 10;
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, ".cache", "singlestep", undefinedSet ? "8088-undefined" : "8088");

// GITHUB_TOKEN (set in CI) lifts the 60 req/h unauthenticated API limit shared by runner IPs.
// Only sent to api.github.com, never to raw downloads or redirect targets.
const headers = { "User-Agent": "webemu-fetch-tests" };
const apiHeaders: Record<string, string> = process.env.GITHUB_TOKEN
  ? { ...headers, Authorization: `Bearer ${process.env.GITHUB_TOKEN}` }
  : headers;

function httpGet(url: string, redirects = 5): Promise<import("node:http").IncomingMessage> {
  return new Promise((resolve, reject) => {
    const h = new URL(url).hostname === "api.github.com" ? apiHeaders : headers;
    get(url, { headers: h }, (res) => {
      const loc = res.headers.location;
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && loc) {
        res.resume();
        if (redirects <= 0) return reject(new Error(`too many redirects: ${url}`));
        return resolve(httpGet(new URL(loc, url).toString(), redirects - 1));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode} for ${url}`));
      }
      resolve(res);
    }).on("error", reject);
  });
}

async function getText(url: string): Promise<string> {
  const res = await httpGet(url);
  const chunks: Buffer[] = [];
  for await (const c of res) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

async function exists(path: string): Promise<boolean> {
  try {
    return (await stat(path)).size > 0;
  } catch {
    return false;
  }
}

async function download(url: string, dest: string): Promise<void> {
  const tmp = `${dest}.part`;
  const res = await httpGet(url);
  await new Promise<void>((resolve, reject) => {
    const out = createWriteStream(tmp);
    res.pipe(out);
    out.on("finish", () => resolve());
    out.on("error", reject);
    res.on("error", reject);
  });
  await rename(tmp, dest);
}

async function main(): Promise<void> {
  const filters = process.argv
    .slice(2)
    .filter((a) => !a.startsWith("--"))
    .map((s) => s.toUpperCase());
  await mkdir(outDir, { recursive: true });
  const listing = JSON.parse(
    await getText(`https://api.github.com/repos/${REPO}/contents/${DIR}?ref=${BRANCH}`),
  ) as { name: string; type: string }[];
  const names = listing
    .filter((e) => e.type === "file" && (e.name.endsWith(".json.gz") || e.name === "metadata.json"))
    .map((e) => e.name)
    .filter(
      (n) =>
        n === "metadata.json" ||
        filters.length === 0 ||
        filters.some((f) => n.toUpperCase().startsWith(f)),
    );
  for (const f of await readdir(outDir)) if (f.endsWith(".part")) await rm(join(outDir, f));

  let done = 0;
  let fetched = 0;
  let failed = 0;
  const queue = [...names];
  const worker = async () => {
    for (let name = queue.shift(); name !== undefined; name = queue.shift()) {
      const dest = join(outDir, name);
      try {
        if (!(await exists(dest))) {
          await download(
            `https://raw.githubusercontent.com/${REPO}/${BRANCH}/${DIR}/${name}`,
            dest,
          );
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
