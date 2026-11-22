export const arraysSource = `; Variables and arrays
; DB defines bytes, DW words, DUP repeats a value, '?' leaves it uninitialised.
; SI and DI are index registers: [SI] is the byte/word at the address in SI.

#MAKE_COM#
ORG 100h

start:
    ; --- strings are arrays of bytes: convert to upper case in place ---
    mov  dx, offset text_msg
    call print_str
    mov  dx, offset text      ; show the original
    call print_str
    call newline

    mov  si, offset text      ; SI -> first character
upper_loop:
    mov  al, [si]
    cmp  al, '$'              ; stop at the terminator
    je   upper_done
    cmp  al, 'a'              ; below 'a' -> not a lower-case letter
    jb   upper_next
    cmp  al, 'z'              ; above 'z' -> not a lower-case letter
    ja   upper_next
    sub  al, 20h              ; 'a' (61h) -> 'A' (41h)
    mov  [si], al             ; store it back
upper_next:
    inc  si
    jmp  upper_loop
upper_done:
    mov  dx, offset upper_msg
    call print_str
    mov  dx, offset text
    call print_str
    call newline

    ; --- fill an array with squares: squares[i] = i * i ---
    mov  di, offset squares   ; DI -> destination
    mov  cx, 5
    xor  bx, bx               ; BX = i
fill_loop:
    mov  ax, bx
    mul  bl                   ; AX = AL * BL = i * i
    mov  [di], al             ; squares is an array of bytes
    inc  di
    inc  bx
    loop fill_loop

    ; --- print the array ---
    mov  dx, offset sq_msg
    call print_str
    mov  si, offset squares
    mov  cx, 5
print_loop:
    mov  al, [si]
    xor  ah, ah
    call print_num
    mov  dl, ' '
    mov  ah, 02h
    int  21h
    inc  si
    loop print_loop
    call newline
    ret

print_num proc                ; AX -> unsigned decimal
    push ax
    push bx
    push cx
    push dx
    mov  bx, 10
    xor  cx, cx
d1:
    xor  dx, dx
    div  bx
    push dx
    inc  cx
    test ax, ax
    jnz  d1
d2:
    pop  dx
    add  dl, '0'
    mov  ah, 02h
    int  21h
    loop d2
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

; ----- data -----
text_msg  db 'Text:  $'
upper_msg db 'Upper: $'
sq_msg    db 'Squares: $'
text      db 'hello, world 123', '$'
squares   db 5 dup(0)         ; five bytes, all zero
words     dw 1000, 2000, 3000 ; an array of words (not used above, try it in the debugger)
buffer    db 8 dup(?)         ; eight uninitialised bytes
`;
