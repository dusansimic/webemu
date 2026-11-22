export const videoSource = `; Direct video memory
; In 80x25 colour text mode the screen is memory at B800:0000. Every character
; cell takes two bytes: [character code][attribute].
;
; Attribute byte:  bits 7   = blink
;                  bits 6-4 = background colour (0-7)
;                  bits 3-0 = foreground colour (0-15)
; Cell (row, col) is at offset (row * 80 + col) * 2.

#MAKE_COM#
ORG 100h

start:
    mov  ax, 0B800h           ; segment of the text screen
    mov  es, ax               ; ES:DI will address screen cells

    ; --- row 1: a title in white on blue (attribute 1Fh) ---
    mov  di, (1 * 80 + 2) * 2 ; row 1, column 2
    mov  si, offset heading
head_loop:
    mov  al, [si]             ; next character
    cmp  al, 0                ; 0 ends the string
    je   head_done
    mov  es:[di], al          ; character byte
    mov  byte ptr es:[di+1], 1Fh ; attribute byte
    inc  si
    add  di, 2                ; next cell
    jmp  head_loop
head_done:

    ; --- row 3: sixteen background colours, labelled 0..F ---
    mov  di, (3 * 80 + 2) * 2
    mov  si, offset digits
    mov  ah, 0                ; AH = colour number 0..15
bg_loop:
    mov  al, [si]             ; hex digit to display
    mov  es:[di], al
    mov  bl, ah
    mov  cl, 4
    shl  bl, cl               ; shifts by more than 1 need the count in CL
    or   bl, 0Fh              ; white foreground
    mov  es:[di+1], bl
    inc  si
    add  di, 2
    inc  ah
    cmp  ah, 16
    jb   bg_loop

    ; --- row 5: sixteen foreground colours as solid blocks ---
    mov  di, (5 * 80 + 2) * 2
    mov  cx, 16
    mov  bl, 0                ; foreground colour
fg_loop:
    mov  byte ptr es:[di], 0DBh ; full block character
    mov  es:[di+1], bl        ; attribute = colour on black
    add  di, 2
    inc  bl
    loop fg_loop

    ; Move the hardware cursor below our drawing (INT 10h, AH=02h).
    mov  ah, 02h
    mov  bh, 0                ; page 0
    mov  dh, 8                ; row
    mov  dl, 0                ; column
    int  10h
    ret                       ; returns to the PSP -> program ends

heading db 'Direct video memory', 0
digits db '0123456789ABCDEF'
`;
