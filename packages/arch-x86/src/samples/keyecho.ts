export const keyEchoSource = `; Keyboard echo
; BIOS keyboard service INT 16h, AH=00h waits for a key and returns
;     AL = ASCII code, AH = scan code.
; Characters are echoed with the BIOS teletype service INT 10h, AH=0Eh.
; Press ESC to quit. (While waiting, the emulator pauses with "waiting for input".)

#MAKE_COM#
ORG 100h

start:
    mov  dx, offset prompt
    mov  ah, 09h
    int  21h

key_loop:
    mov  ah, 00h              ; wait for a key
    int  16h
    cmp  al, 27               ; ESC?
    je   quit
    cmp  al, 0Dh              ; Enter: echo CR and also add LF
    jne  echo
    mov  ah, 0Eh
    int  10h
    mov  al, 0Ah
echo:
    mov  ah, 0Eh              ; teletype: print AL, advance the cursor
    int  10h
    jmp  key_loop

quit:
    mov  dx, offset bye
    mov  ah, 09h
    int  21h
    ret

prompt db 'Type something (ESC quits):', 0Dh, 0Ah, '$'
bye    db 0Dh, 0Ah, 'Bye!', 0Dh, 0Ah, '$'
`;
