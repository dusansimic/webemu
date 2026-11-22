export const helloSource = `; Hello, World!
; The smallest useful DOS program: print a string with INT 21h, function 09h.
;
; Every DOS "system call" is an interrupt: put the function number in AH,
; the arguments in other registers, then execute INT 21h.

#MAKE_COM#          ; assemble as a COM file (loaded at offset 100h)
ORG 100h

start:
    mov  dx, offset message   ; DS:DX must point to the string
    mov  ah, 09h              ; AH = 09h: print the '$'-terminated string
    int  21h                  ; call DOS

    mov  ah, 4Ch              ; AH = 4Ch: terminate program
    mov  al, 0                ; AL = exit code
    int  21h

; Data lives after the code. 0Dh, 0Ah = carriage return + line feed.
; The '$' is NOT printed: it only marks the end of the string.
message db 'Hello, World!', 0Dh, 0Ah, '$'
`;
