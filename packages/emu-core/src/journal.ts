/** One recorded step: state needed to undo it. */
export interface JournalEntry {
  /** Register file before the step. */
  regs: Uint8Array;
  /** Packed pairs `[addr, oldByte, addr, oldByte, ...]` in write order. */
  writes: number[];
  /** Machine/debugger side state before the step. */
  extra?: unknown;
}

/** Visit an entry's writes newest-first (the order needed to restore memory). */
export function forEachWriteReverse(
  entry: JournalEntry,
  fn: (addr: number, oldByte: number) => void,
): void {
  const w = entry.writes;
  for (let i = w.length - 2; i >= 0; i -= 2) fn(w[i] ?? 0, w[i + 1] ?? 0);
}

const INITIAL_WRITE_LOG = 1024; // power of two

/**
 * Ring buffer of executed steps for step-back. Oldest entries are dropped when full.
 *
 * Storage is preallocated and reused, so recording a step allocates nothing in steady state:
 * register blobs live in one `Uint8Array` (`(capacity + 1) * regSize`), overwritten bytes live
 * in one shared, growable, power-of-two ring log (`wAddr`/`wOld`) addressed by absolute write
 * counters, and each entry only stores the absolute index of its first write. The extra slot
 * (`capacity + 1` physical entries) holds the open entry while the ring is full, so a
 * cancelled step never destroys the oldest committed one. Free slots always hold
 * `undefined` extras (cleared on drop, undo, cancel and `clear`).
 */
export class Journal {
  private readonly slots: number;
  private readonly wStart: Float64Array;
  private readonly extras: unknown[];
  private regSize = 0;
  private regStore = new Uint8Array(0);
  private wAddr = new Uint32Array(INITIAL_WRITE_LOG);
  private wOld = new Uint8Array(INITIAL_WRITE_LOG);
  private wMask = INITIAL_WRITE_LOG - 1;
  /** Absolute index of the oldest retained write / one past the newest write. */
  private wTail = 0;
  private wHead = 0;
  private start = 0;
  private count = 0;
  private open_ = false;
  private openSlot = 0;
  private droppedCount = 0;

  constructor(readonly capacity = 100_000) {
    if (!(capacity >= 1)) throw new RangeError("journal capacity must be >= 1");
    this.slots = capacity + 1;
    this.wStart = new Float64Array(this.slots);
    this.extras = new Array<unknown>(this.slots);
  }

  /** Number of committed entries. */
  get size(): number {
    return this.count;
  }

  /** How many entries were dropped because the ring was full. */
  get dropped(): number {
    return this.droppedCount;
  }

  get canUndo(): boolean {
    return this.count > 0;
  }

  /** True while a step is open (between `begin`/`open` and `commit`/`cancel`). */
  get isOpen(): boolean {
    return this.open_;
  }

  /** Backing store of register blobs; valid for offsets returned by {@link open}. */
  get regsBuffer(): Uint8Array {
    return this.regStore;
  }

  /**
   * Open a new entry without copying anything: returns the offset in {@link regsBuffer} where
   * the caller must write `regSize` register bytes (e.g. `cpu.saveRegsInto`). An unfinished
   * previous entry is discarded.
   */
  open(regSize: number): number {
    if (this.open_) this.cancel();
    if (regSize !== this.regSize) {
      this.clear();
      this.regSize = regSize;
      this.regStore = new Uint8Array(this.slots * regSize);
    }
    let slot = this.start + this.count;
    if (slot >= this.slots) slot -= this.slots;
    this.openSlot = slot;
    this.open_ = true;
    this.wStart[slot] = this.wHead;
    return slot * regSize;
  }

  /** Open a new entry holding a copy of `regsBefore`. An unfinished previous one is discarded. */
  begin(regsBefore: Uint8Array, extra?: unknown): void {
    const off = this.open(regsBefore.length);
    this.regStore.set(regsBefore, off);
    this.extras[this.openSlot] = extra;
  }

  /** Attach side state to the open entry (ignored when none is open). */
  setExtra(extra: unknown): void {
    if (this.open_) this.extras[this.openSlot] = extra;
  }

  /** Record an overwritten byte. Ignored when no entry is open. */
  recordWrite(addr: number, oldByte: number): void {
    if (!this.open_) return;
    const head = this.wHead;
    if (head - this.wTail > this.wMask) this.growWrites();
    const i = head & this.wMask;
    this.wAddr[i] = addr;
    this.wOld[i] = oldByte;
    this.wHead = head + 1;
  }

  private growWrites(): void {
    const oldMask = this.wMask;
    const size = (oldMask + 1) * 2;
    const addr = new Uint32Array(size);
    const old = new Uint8Array(size);
    const mask = size - 1;
    for (let a = this.wTail; a < this.wHead; a++) {
      addr[a & mask] = this.wAddr[a & oldMask] as number;
      old[a & mask] = this.wOld[a & oldMask] as number;
    }
    this.wAddr = addr;
    this.wOld = old;
    this.wMask = mask;
  }

  private build(slot: number, end: number): JournalEntry {
    const writes: number[] = [];
    for (let a = this.wStart[slot] as number; a < end; a++) {
      writes.push(this.wAddr[a & this.wMask] as number, this.wOld[a & this.wMask] as number);
    }
    const off = slot * this.regSize;
    return {
      regs: this.regStore.subarray(off, off + this.regSize),
      writes,
      extra: this.extras[slot],
    };
  }

  /** The open entry, if any (read-only snapshot; allocates). */
  peek(): JournalEntry | null {
    return this.open_ ? this.build(this.openSlot, this.wHead) : null;
  }

  /** Number of writes recorded in the open entry (0 when none is open). */
  get openWrites(): number {
    return this.open_ ? this.wHead - (this.wStart[this.openSlot] as number) : 0;
  }

  /** True if the open entry's register blob equals `now` (length-checked). */
  openRegsEqual(now: Uint8Array): boolean {
    if (!this.open_ || now.length !== this.regSize) return false;
    const off = this.openSlot * this.regSize;
    for (let i = 0; i < now.length; i++) if (this.regStore[off + i] !== now[i]) return false;
    return true;
  }

  commit(): void {
    if (!this.open_) return;
    this.open_ = false;
    if (this.count === this.capacity) {
      if (this.extras[this.start] !== undefined) this.extras[this.start] = undefined;
      this.start = this.start + 1 === this.slots ? 0 : this.start + 1;
      this.droppedCount++;
      this.wTail = this.wStart[this.start] as number;
    } else {
      this.count++;
    }
  }

  /** Throw away the open entry without recording it. */
  cancel(): void {
    if (!this.open_) return;
    this.open_ = false;
    this.wHead = this.wStart[this.openSlot] as number;
    this.extras[this.openSlot] = undefined;
  }

  /**
   * Pop the newest entry and hand it to `apply`, which must restore memory
   * (see {@link forEachWriteReverse}) and then registers. The entry is only valid during the
   * call. Returns false if empty.
   */
  undo(apply: (entry: JournalEntry) => void): boolean {
    if (this.open_) this.cancel();
    if (this.count === 0) return false;
    let slot = this.start + this.count - 1;
    if (slot >= this.slots) slot -= this.slots;
    const e = this.build(slot, this.wHead);
    this.count--;
    this.wHead = this.wStart[slot] as number;
    this.extras[slot] = undefined;
    apply(e);
    return true;
  }

  clear(): void {
    this.extras.fill(undefined);
    this.start = 0;
    this.count = 0;
    this.open_ = false;
    this.wTail = 0;
    this.wHead = 0;
    this.droppedCount = 0;
  }
}
