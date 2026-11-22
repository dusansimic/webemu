export const lineInputSource = `; Buffered line input
; DOS function 0Ah reads a whole line (with echo and backspace editing).
; The buffer at DS:DX has this layout:
;     byte 0 : maximum number of characters, including the final Enter (you set it)
;     byte 1 : number of characters actually typed (DOS fills it in)
;     byte 2.. : the characters, followed by 0Dh
; The program then prints the typed line reversed.

#MAKE_COM#
ORG 100h

start:
    mov  dx, offset prompt
    mov  ah, 09h
    int  21h

    mov  dx, offset buffer
    mov  ah, 0Ah              ; read a line
    int  21h

    mov  dx, offset reversed
    mov  ah, 09h
    int  21h

    xor  ch, ch
    mov  cl, [buffer+1]       ; CX = number of typed characters
    jcxz done                 ; nothing typed: nothing to print
    mov  si, offset buffer + 2
    add  si, cx               ; SI = just past the last character
rev_loop:
    dec  si                   ; step back to the previous character
    mov  dl, [si]
    mov  ah, 02h
    int  21h
    loop rev_loop
done:
    mov  dx, offset crlf
    mov  ah, 09h
    int  21h
    ret

prompt   db 'Enter text: $'
reversed db 'Reversed:   $'
crlf     db 0Dh, 0Ah, '$'
buffer   db 20, 0, 22 dup(0)  ; room for 19 characters + Enter
`;
