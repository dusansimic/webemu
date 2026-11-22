export interface Template6502 {
  id: string;
  name: string;
  source: string;
}

const HELLO = `; Hello world on the memory-mapped text screen.
; The screen is 40x25 characters, one byte per cell, at $0400-$07E7.
; The program ends with BRK (the emulator halts there).

SCREEN = $0400

        .org $0600

start:  ldx #0
loop:   lda message,x      ; next character
        beq done           ; zero terminator
        sta SCREEN,x       ; write it to the screen
        inx
        bne loop
done:   brk

message: .asciiz "Hello, 6502!"
`;

const COUNTER = `; Counter loop: prints the digits 0-9 on the first row of the screen
; and keeps the running total in zero page.

SCREEN = $0400
total  = $10               ; zero-page variable

        .org $0600

start:  lda #0
        sta total
        ldx #0
loop:   txa
        clc
        adc #'0'           ; digit -> ASCII
        sta SCREEN,x
        lda total          ; total = total + X
        clc
        adc #1
        sta total
        inx
        cpx #10
        bne loop
        brk
`;

export const templates6502: Template6502[] = [
  { id: "hello", name: "Hello world", source: HELLO },
  { id: "counter", name: "Counter loop", source: COUNTER },
];
