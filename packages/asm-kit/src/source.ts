/** Virtual file system for INCLUDE resolution. Paths use `/` separators. */

export function normalizePath(p: string): string {
  const out: string[] = [];
  for (const part of p.replace(/\\/g, "/").split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") out.pop();
    else out.push(part);
  }
  return out.join("/");
}

export function dirname(p: string): string {
  const i = p.lastIndexOf("/");
  return i < 0 ? "" : p.slice(0, i);
}

export class VirtualFs {
  private readonly files = new Map<string, string>();
  private readonly lower = new Map<string, string>();

  constructor(files: Record<string, string>) {
    for (const [k, v] of Object.entries(files)) {
      const n = normalizePath(k);
      this.files.set(n, v);
      this.lower.set(n.toLowerCase(), n);
    }
  }

  has(path: string): boolean {
    return this.files.has(normalizePath(path));
  }

  read(path: string): string | undefined {
    return this.files.get(normalizePath(path));
  }

  /**
   * Resolve `rel` as written inside `from`: first relative to the including file's directory,
   * then relative to the root, then case-insensitively (DOS heritage). Returns the canonical key.
   */
  resolve(from: string, rel: string): string | undefined {
    const candidates = [
      normalizePath(`${dirname(normalizePath(from))}/${rel}`),
      normalizePath(rel),
    ];
    for (const c of candidates) if (this.files.has(c)) return c;
    for (const c of candidates) {
      const hit = this.lower.get(c.toLowerCase());
      if (hit !== undefined) return hit;
    }
    return undefined;
  }
}

/** Split text into lines (CRLF / LF / CR). */
export function splitLines(text: string): string[] {
  return text.split(/\r\n|\n|\r/);
}
