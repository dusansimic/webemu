import { templates6502 } from "../asm/templates";

export interface Sample6502 {
  id: string;
  title: string;
  description: string;
  source: string;
}

const template = (id: string): string => {
  const t = templates6502.find((x) => x.id === id);
  if (!t) throw new Error(`missing 6502 template ${id}`);
  return t.source;
};

const CALLS = `; Subroutines and the stack: JSR pushes the return address (minus one) on page 1,
; PHA/PLA save and restore the accumulator. Step through and watch the Stack panel.

SCREEN = $0400

        .org $0600

start:  ldx #0
        lda #'H'
        jsr put
        lda #'i'
        jsr put
        lda #'!'
        jsr put
        brk

; put: write A at SCREEN+X and advance X (A is preserved)
put:    pha
        sta SCREEN,x
        inx
        pla
        rts
`;

const ECHO = `; Keyboard echo: click the Screen panel and type. Esc ends the program.
; Keyboard: $D010 status (bit 7 = key waiting), $D011 data. Any write to them acknowledges the key.

SCREEN = $0400
KBD_STATUS = $D010
KBD_DATA = $D011

        .org $0600

start:  ldx #0
wait:   lda KBD_STATUS
        bpl wait           ; bit 7 clear: no key yet
        lda KBD_DATA
        sta KBD_STATUS     ; acknowledge
        cmp #27            ; Esc?
        beq done
        sta SCREEN,x
        inx
        bne wait
done:   brk
`;

/** Educational example programs for the bare 64K machine. */
export const samples6502: Sample6502[] = [
  {
    id: "hello",
    title: "Hello, 6502",
    description: "Write a string to the memory-mapped text screen.",
    source: template("hello"),
  },
  {
    id: "counter",
    title: "Counter loop",
    description: "Index loop that prints digits and keeps a total in zero page.",
    source: template("counter"),
  },
  {
    id: "calls",
    title: "Subroutines and the stack",
    description: "JSR/RTS and PHA/PLA: watch the return address on page 1.",
    source: CALLS,
  },
  {
    id: "keyecho",
    title: "Keyboard echo",
    description: "Poll the keyboard registers and echo keys to the screen until Esc.",
    source: ECHO,
  },
];
