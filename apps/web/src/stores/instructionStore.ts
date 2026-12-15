import { create } from "zustand";

/** Values the instruction dialog shows. They are copied when the dialog opens and never change. */
export interface InstructionRequest {
  /** Address of the first byte. */
  addr: number;
  /** Bytes from `addr`. Can be longer than `coverLen`, so the last instruction is complete. */
  bytes: Uint8Array;
  /** How many bytes the dialog explains (default: all). One row can hold several instructions. */
  coverLen: number;
  /** Segment of the code (segmented architectures). */
  segment?: number;
  /** Register values when the dialog opened. */
  regs?: Record<string, bigint>;
  /** The instruction runs at the current PC, so the register values are the ones it will use. */
  atPc: boolean;
  source?: { file: string; line: number };
  /** Index of the byte that was clicked. The dialog highlights its part. */
  byte?: number;
}

export type InstructionOpenArgs = Omit<InstructionRequest, "coverLen"> & { coverLen?: number };

export interface InstructionState {
  request: (InstructionRequest & { id: number }) | null;
  open(args: InstructionOpenArgs): void;
  close(): void;
}

let nextId = 0;

export const useInstructionStore = create<InstructionState>()((set) => ({
  request: null,
  open(args) {
    const bytes = Uint8Array.from(args.bytes);
    const req: InstructionRequest & { id: number } = {
      ...args,
      id: ++nextId,
      bytes,
      coverLen: Math.min(args.coverLen ?? bytes.length, bytes.length),
    };
    if (args.regs) req.regs = { ...args.regs };
    set({ request: req });
  },
  close: () => set({ request: null }),
}));
