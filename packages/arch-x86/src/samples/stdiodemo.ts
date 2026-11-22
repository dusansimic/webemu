export const stdioDemoSource = `; Console I/O with the stdio.inc macro library
; INCLUDE 'stdio.inc' works in every project: the library is built in.
; Macros used here: PRINT, PRINTLN, NEWLINE, GET_LINE, LINE_BUFFER, PRINT_NUM, PRINT_HEX, EXIT.
; They keep all registers and flags, so you can use them anywhere.

#MAKE_COM#
ORG 100h

INCLUDE 'stdio.inc'

start:
    PRINT 'What is your name? '
    GET_LINE nbuf
    PRINT 'Hello, '
    mov  si, offset nbuf + 2     ; the typed text is a zero-terminated string
greet:
    mov  dl, [si]
    cmp  dl, 0
    je   greeted
    PUTC dl
    inc  si
    jmp  greet
greeted:
    PRINTLN '!'
    NEWLINE

    PRINTLN 'n   n squared   hex'
    mov  cx, 1
table:
    call show_row
    inc  cx
    cmp  cx, 8
    jbe  table

    PRINTLN 'Negative numbers work too:'
    mov  ax, -42
    PRINT_NUM ax
    NEWLINE
    EXIT 0

; Macros expand inline, so bigger bodies go into procedures: short jumps only reach 127 bytes.
show_row:
    PRINT_NUM cx
    PRINT '   '
    mov  ax, cx
    mul  cx                      ; AX = n * n
    PRINT_NUM ax
    PRINT '        '
    PRINT_HEX ax
    NEWLINE
    ret

LINE_BUFFER nbuf, 24
`;
