export const flagsSource = `; Flags demo
; Arithmetic instructions update the FLAGS register. This program performs a
; few operations and prints the flags they produce:
;
;   CF (carry)    unsigned result does not fit  (or a borrow happened)
;   ZF (zero)     result is zero
;   SF (sign)     highest bit of the result is 1 (negative as a signed number)
;   OF (overflow) signed result does not fit (e.g. 127 + 1)
;
; Each test prints its label first, then runs the instruction, then calls
; show_flags immediately - the flags are read before anything else changes them.

#MAKE_COM#
ORG 100h

start:
    mov  dx, offset t1
    call print_str
    mov  al, 255
    add  al, 1                ; 255 + 1 = 256: wraps to 0 -> CF=1, ZF=1
    call show_flags

    mov  dx, offset t2
    call print_str
    mov  al, 127
    add  al, 1                ; 127 + 1 = 128 = -128 signed -> OF=1, SF=1, CF=0
    call show_flags

    mov  dx, offset t3
    call print_str
    mov  al, 5
    sub  al, 5                ; 5 - 5 = 0 -> ZF=1
    call show_flags

    mov  dx, offset t4
    call print_str
    mov  al, 3
    cmp  al, 5                ; CMP = SUB without storing: 3 - 5 borrows -> CF=1, SF=1
    call show_flags

    mov  dx, offset t5
    call print_str
    mov  al, 10
    cmp  al, 3                ; 10 - 3 = 7 -> all four flags clear
    call show_flags

    mov  dx, offset t6
    call print_str
    mov  al, -128             ; 80h, the most negative signed byte
    sub  al, 1                ; -128 - 1 does not fit: OF=1 (and CF=0, SF=0)
    call show_flags
    ret

; show_flags: prints "CF=x  ZF=x  SF=x  OF=x" for the flags at the moment of the call.
; PUSHF pushes the FLAGS register; POP BX moves it into a register we can test.
show_flags proc
    pushf
    pop  bx
    mov  dx, offset cf_txt
    mov  cx, 0001h            ; CF is bit 0
    call print_flag
    mov  dx, offset zf_txt
    mov  cx, 0040h            ; ZF is bit 6
    call print_flag
    mov  dx, offset sf_txt
    mov  cx, 0080h            ; SF is bit 7
    call print_flag
    mov  dx, offset of_txt
    mov  cx, 0800h            ; OF is bit 11
    call print_flag
    mov  dx, offset crlf
    call print_str
    ret
show_flags endp

; print_flag: prints the label at DX, then 1 if (BX and CX) is non-zero, else 0.
print_flag proc
    mov  ah, 09h
    int  21h
    mov  dl, '0'
    test bx, cx
    jz   pf_out
    mov  dl, '1'
pf_out:
    mov  ah, 02h
    int  21h
    ret
print_flag endp

print_str proc
    mov  ah, 09h
    int  21h
    ret
print_str endp

t1 db '255 + 1   : $'
t2 db '127 + 1   : $'
t3 db '5 - 5     : $'
t4 db 'cmp 3, 5  : $'
t5 db 'cmp 10, 3 : $'
t6 db '-128 - 1  : $'
cf_txt db 'CF=$'
zf_txt db '  ZF=$'
sf_txt db '  SF=$'
of_txt db '  OF=$'
crlf   db 0Dh, 0Ah, '$'
`;
