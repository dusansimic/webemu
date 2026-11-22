export const loopsSource = `; Loops and arithmetic
; Sums an array of words with a loop, computes 5! with MUL, and prints the
; results as decimal numbers using the print_num procedure.

#MAKE_COM#
ORG 100h

start:
    ; --- sum the array ---
    mov  si, offset numbers   ; SI walks through the array
    mov  cx, 5                ; CX = number of elements (LOOP counts it down)
    xor  ax, ax               ; AX = running sum = 0
sum_loop:
    add  ax, [si]             ; add the current word
    add  si, 2                ; words are 2 bytes wide
    loop sum_loop             ; CX = CX - 1; jump while CX != 0

    mov  dx, offset sum_msg
    call print_str
    call print_num            ; AX holds the sum
    call newline

    ; --- factorial of 5 ---
    mov  ax, 1                ; result
    mov  cx, 5                ; multiplier counts 5, 4, 3, 2, 1
fact_loop:
    mul  cx                   ; DX:AX = AX * CX (result is small, DX stays 0)
    loop fact_loop

    mov  dx, offset fact_msg
    call print_str
    call print_num
    call newline

    mov  ax, 4C00h            ; exit, code 0
    int  21h

; ---------------------------------------------------------------------------
; print_num: prints AX as an unsigned decimal number.
; Idea: divide by 10 repeatedly; each remainder is the next digit, but they
; come out last-digit-first, so push them on the stack and pop them later.
; ---------------------------------------------------------------------------
print_num proc
    push ax
    push bx
    push cx
    push dx
    mov  bx, 10
    xor  cx, cx               ; CX counts digits
divide:
    xor  dx, dx               ; DX:AX / BX -> AX = quotient, DX = remainder
    div  bx
    push dx                   ; remember the digit
    inc  cx
    test ax, ax
    jnz  divide
show:
    pop  dx                   ; digits come back in the right order
    add  dl, '0'              ; 0..9 -> '0'..'9'
    mov  ah, 02h              ; print character in DL
    int  21h
    loop show
    pop  dx
    pop  cx
    pop  bx
    pop  ax
    ret
print_num endp

print_str proc                ; prints the '$'-terminated string at DS:DX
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

numbers  dw 10, 20, 30, 40, 50
sum_msg  db 'Sum of 5 numbers = $'
fact_msg db '5! = $'
`;
