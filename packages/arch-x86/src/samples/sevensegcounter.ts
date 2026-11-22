export const sevenSegCounterSource = `; Counter on the 7-segment display
; Open the "Devices" panel to see the 4-digit display.
;
; The display has one output port per digit: 20h = leftmost digit ... 23h = rightmost.
; Every bit of the byte switches one segment:
;
;        a (bit 0)
;       ---
;   f  |   | b          bit 5 = f   bit 1 = b
;      | g |            bit 6 = g
;   e  |   | c          bit 4 = e   bit 2 = c
;       ---   . dp      bit 3 = d   bit 7 = dp
;        d
;
; The program counts from 0 to 99 and shows "Cn" on the left two digits
; and the count on the right two digits. The decimal point of digit 1 is on.

#MAKE_COM#
ORG 100h

DIGIT0 EQU 20h

start:
    mov  al, 39h              ; "C"
    out  DIGIT0, al
    mov  al, 54h + 80h        ; "n" with the decimal point
    out  DIGIT0 + 1, al

    xor  bx, bx               ; BX = counter
count:
    mov  ax, bx
    mov  cl, 10
    div  cl                   ; AL = tens, AH = ones
    mov  dh, ah               ; keep the ones digit

    xor  ah, ah
    mov  si, ax
    mov  al, [font + si]      ; segment pattern for the tens digit
    out  DIGIT0 + 2, al

    xor  ah, ah
    mov  al, dh
    mov  si, ax
    mov  al, [font + si]      ; ... and for the ones digit
    out  DIGIT0 + 3, al

    call delay
    inc  bx
    cmp  bx, 100
    jb   count

    mov  ah, 4Ch
    mov  al, 0
    int  21h

delay:
    push cx
    mov  cx, 100
delay_loop:
    loop delay_loop
    pop  cx
    ret

; Segment patterns for the digits 0-9 (bit 0 = a ... bit 6 = g).
font db 3Fh, 06h, 5Bh, 4Fh, 66h, 6Dh, 7Dh, 07h, 7Fh, 6Fh
`;
