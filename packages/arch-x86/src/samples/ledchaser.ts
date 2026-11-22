export const ledChaserSource = `; LED chaser
; Open the "Devices" panel to watch the 16-LED bar.
;
; The LED bar is a 16-bit output port at 10h: bit n of the word lights LED n.
; (Port 10h is the low byte / LEDs 0-7, port 11h the high byte / LEDs 8-15.)
; A single lit LED runs to the left, then back to the right, three times.
; The program ends with a flash of all 16 LEDs.

#MAKE_COM#
ORG 100h

LED_PORT EQU 10h
SWEEPS   EQU 3

start:
    mov  bx, SWEEPS           ; BX counts the remaining sweeps
sweep:
    mov  ax, 0001h            ; AX = LED pattern, start with LED 0
left:
    out  LED_PORT, ax         ; show the pattern
    call delay
    shl  ax, 1                ; move the lit LED one step left
    jnz  left                 ; ...until it falls off the end (AX = 0)

    mov  ax, 8000h            ; start at LED 15 for the way back
right:
    out  LED_PORT, ax
    call delay
    shr  ax, 1
    jnz  right

    dec  bx
    jnz  sweep

    mov  ax, 0FFFFh           ; all LEDs on
    out  LED_PORT, ax
    mov  ah, 4Ch
    mov  al, 0
    int  21h

; Busy-wait: the bigger CX, the slower the chaser. Keep it small if you single-step.
delay:
    push cx
    mov  cx, 200
delay_loop:
    loop delay_loop
    pop  cx
    ret
`;
