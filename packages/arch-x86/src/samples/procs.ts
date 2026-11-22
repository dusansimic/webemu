export const procsSource = `; Procedures and the stack
; Shows CALL/RET, PUSH/POP and a BP-based stack frame for passing arguments.
;
; Stack facts for the 8086:
;   - it grows DOWNWARD: PUSH does SP = SP - 2, then stores the word at [SP]
;   - CALL pushes the return address (IP); RET pops it
;   - the stack is "last in, first out"

#MAKE_COM#
ORG 100h

start:
    ; --- 1. call a procedure with arguments passed on the stack ---
    mov  ax, 3
    push ax                   ; third argument  (pushed first -> deepest)
    mov  ax, 2
    push ax                   ; second argument
    mov  ax, 1
    push ax                   ; first argument
    call add3                 ; result is returned in AX; callee removes args
    mov  dx, offset add_msg
    call print_str
    call print_num
    call newline

    ; --- 2. reverse a string with PUSH and POP ---
    mov  si, offset word1
    mov  cx, 5
push_loop:
    mov  al, [si]
    xor  ah, ah
    push ax                   ; the stack remembers the letters in order...
    inc  si
    loop push_loop

    mov  dx, offset rev_msg
    call print_str
    mov  cx, 5
pop_loop:
    pop  dx                   ; ...and returns them in reverse order
    mov  ah, 02h
    int  21h                  ; print DL
    loop pop_loop
    call newline

    ret

; ---------------------------------------------------------------------------
; add3(a, b, c) -> AX = a + b + c
; Stack on entry:   [SP] = return address, [SP+2] = a, [SP+4] = b, [SP+6] = c
; A BP frame gives the arguments fixed names relative to BP:
;     [BP+0] = saved BP, [BP+2] = return address, [BP+4] = a, [BP+6] = b, [BP+8] = c
; ---------------------------------------------------------------------------
add3 proc
    push bp                   ; save the caller's BP
    mov  bp, sp               ; BP now marks this frame
    mov  ax, [bp+4]           ; a
    add  ax, [bp+6]           ; + b
    add  ax, [bp+8]           ; + c
    pop  bp                   ; restore caller's BP
    ret  6                    ; return AND drop the 3 argument words
add3 endp

print_num proc                ; prints AX as unsigned decimal
    push ax
    push bx
    push cx
    push dx
    mov  bx, 10
    xor  cx, cx
div_loop:
    xor  dx, dx
    div  bx
    push dx
    inc  cx
    test ax, ax
    jnz  div_loop
out_loop:
    pop  dx
    add  dl, '0'
    mov  ah, 02h
    int  21h
    loop out_loop
    pop  dx
    pop  cx
    pop  bx
    pop  ax
    ret
print_num endp

print_str proc                ; prints '$'-terminated string at DS:DX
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

add_msg db 'add3(1, 2, 3) = $'
rev_msg db 'ABCDE reversed: $'
word1   db 'ABCDE'
`;
