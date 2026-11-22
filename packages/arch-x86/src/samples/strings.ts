export const stringsSource = `; String instructions
; MOVSB / CMPSB / SCASB work with fixed registers:
;     MOVSB: copy byte DS:[SI] -> ES:[DI]      CMPSB: compare DS:[SI] with ES:[DI]
;     SCASB: compare AL with ES:[DI]
; and then step SI/DI by +1 (CLD, direction flag = 0) or -1 (STD).
; The REP prefixes repeat them CX times (REPE/REPNE also test ZF).
; In a COM program DS = ES, so both segments are the same.

#MAKE_COM#
ORG 100h

start:
    cld                       ; make SI/DI move forward

    ; --- REP MOVSB: copy 5 bytes ---
    mov  si, offset source
    mov  di, offset dest
    mov  cx, 5
    rep  movsb
    mov  dx, offset copy_msg
    call print_str
    mov  dx, offset dest
    call print_str
    call newline

    ; --- REPE CMPSB: compare two buffers ---
    mov  si, offset source
    mov  di, offset dest
    mov  cx, 5
    repe cmpsb                ; repeat while equal (ZF=1) and CX != 0
    mov  dx, offset same_msg
    jz   cmp_print            ; ZF=1: every byte matched
    mov  dx, offset diff_msg
cmp_print:
    call print_str

    ; --- REPNE SCASB: find a character ---
    mov  di, offset haystack
    mov  cx, 11               ; at most 11 bytes
    mov  al, 'W'              ; looking for 'W'
    repne scasb               ; repeat while NOT equal
    jne  not_found
    sub  di, offset haystack  ; DI is one past the match
    dec  di                   ; index of the match
    mov  ax, di
    mov  dx, offset found_msg
    call print_str
    call print_num
    call newline
    ret
not_found:
    mov  dx, offset nf_msg
    call print_str
    ret

print_num proc
    push ax
    push bx
    push cx
    push dx
    mov  bx, 10
    xor  cx, cx
n1:
    xor  dx, dx
    div  bx
    push dx
    inc  cx
    test ax, ax
    jnz  n1
n2:
    pop  dx
    add  dl, '0'
    mov  ah, 02h
    int  21h
    loop n2
    pop  dx
    pop  cx
    pop  bx
    pop  ax
    ret
print_num endp

print_str proc
    push ax
    mov  ah, 09h
    int  21h
    pop  ax
    ret
print_str endp

newline proc
    push ax
    push dx
    mov  ah, 02h
    mov  dl, 0Dh
    int  21h
    mov  dl, 0Ah
    int  21h
    pop  dx
    pop  ax
    ret
newline endp

copy_msg  db 'Copied:   $'
same_msg  db 'Buffers are equal', 0Dh, 0Ah, '$'
diff_msg  db 'Buffers differ', 0Dh, 0Ah, '$'
found_msg db 'W found at index $'
nf_msg    db 'W not found', 0Dh, 0Ah, '$'
source    db 'HELLO'
dest      db 5 dup(' '), '$'
haystack  db 'Hello World'
`;
