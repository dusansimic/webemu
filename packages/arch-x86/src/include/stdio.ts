/**
 * `stdio.inc`: a small console I/O macro library for the emu8086-style dialect. Original design
 * (not a copy of any other macro package). Everything goes through DOS INT 21h, so it works on
 * the "pc-dos" machine. Available to every project through `INCLUDE 'stdio.inc'` unless the
 * project defines its own file with that name.
 *
 * Conventions: all macros preserve every register and the flags, except where stated
 * (GET_CHAR returns its result in AL, EXIT never returns). Labels are LOCAL. Operands that
 * name a register must not be SP.
 */
export const STDIO_INC_NAME = "stdio.inc";

export const stdioInc = `; ============================================================================
; stdio.inc - console I/O macros (INT 21h). INCLUDE 'stdio.inc'
;
;   PRINT 'text'      print text (any characters, including $)
;   PRINTLN 'text'    print text, then a new line
;   NEWLINE           print CR LF
;   PUTC ch           print one character: PUTC 'A', PUTC 13, PUTC DL
;   PRINT_NUM val     print a 16-bit value as signed decimal:  PRINT_NUM AX
;   PRINT_UNUM val    print a 16-bit value as unsigned decimal
;   PRINT_HEX val     print a 16-bit value as 4 hex digits
;   GET_CHAR          wait for a key and echo it; the character is returned in AL
;   GET_LINE buf      read a line into buf (see LINE_BUFFER); typed text ends up as a
;                     zero-terminated string at buf+2, its length is the byte at buf+1
;                     (DOS echoes the Enter as a new line)
;   LINE_BUFFER b, n  define a line buffer b for at most n-1 characters
;   EXIT code         terminate the program with an exit code: EXIT 0
;
; All macros preserve registers and flags (GET_CHAR changes AL only).
; PRINT/PRINTLN place their text inside the code stream and jump over it.
; ============================================================================

NEWLINE MACRO
    PUSHF
    PUSH AX
    PUSH DX
    MOV  AH, 02h
    MOV  DL, 0Dh
    INT  21h
    MOV  DL, 0Ah
    INT  21h
    POP  DX
    POP  AX
    POPF
ENDM

PUTC MACRO ch
    PUSHF
    PUSH AX
    PUSH DX
    MOV  DL, ch
    MOV  AH, 02h
    INT  21h
    POP  DX
    POP  AX
    POPF
ENDM

PRINT MACRO text
    LOCAL msg, skip, again, done
    JMP  skip
msg DB text, 0
skip:
    PUSHF
    PUSH AX
    PUSH DX
    PUSH SI
    PUSH DS
    PUSH CS
    POP  DS
    MOV  SI, OFFSET msg
again:
    LODSB
    OR   AL, AL
    JZ   done
    MOV  DL, AL
    MOV  AH, 02h
    INT  21h
    JMP  again
done:
    POP  DS
    POP  SI
    POP  DX
    POP  AX
    POPF
ENDM

PRINTLN MACRO text
    PRINT text
    NEWLINE
ENDM

PRINT_NUM MACRO val
    LOCAL positive, digits, emit
    PUSHF
    PUSH AX
    PUSH BX
    PUSH CX
    PUSH DX
    MOV  AX, val
    OR   AX, AX
    JNS  positive
    PUSH AX
    MOV  DL, '-'
    MOV  AH, 02h
    INT  21h
    POP  AX
    NEG  AX
positive:
    XOR  CX, CX
    MOV  BX, 10
digits:
    XOR  DX, DX
    DIV  BX
    PUSH DX
    INC  CX
    OR   AX, AX
    JNZ  digits
emit:
    POP  DX
    ADD  DL, '0'
    MOV  AH, 02h
    INT  21h
    LOOP emit
    POP  DX
    POP  CX
    POP  BX
    POP  AX
    POPF
ENDM

PRINT_UNUM MACRO val
    LOCAL digits, emit
    PUSHF
    PUSH AX
    PUSH BX
    PUSH CX
    PUSH DX
    MOV  AX, val
    XOR  CX, CX
    MOV  BX, 10
digits:
    XOR  DX, DX
    DIV  BX
    PUSH DX
    INC  CX
    OR   AX, AX
    JNZ  digits
emit:
    POP  DX
    ADD  DL, '0'
    MOV  AH, 02h
    INT  21h
    LOOP emit
    POP  DX
    POP  CX
    POP  BX
    POP  AX
    POPF
ENDM

PRINT_HEX MACRO val
    LOCAL nibble, letter, shown
    PUSHF
    PUSH AX
    PUSH BX
    PUSH CX
    PUSH DX
    MOV  BX, val
    MOV  CH, 4
    MOV  CL, 4
nibble:
    ROL  BX, CL
    MOV  DL, BL
    AND  DL, 0Fh
    ADD  DL, '0'
    CMP  DL, '9'
    JBE  shown
letter:
    ADD  DL, 7
shown:
    MOV  AH, 02h
    INT  21h
    DEC  CH
    JNZ  nibble
    POP  DX
    POP  CX
    POP  BX
    POP  AX
    POPF
ENDM

GET_CHAR MACRO
    PUSHF
    PUSH BX
    MOV  BH, AH
    MOV  AH, 01h
    INT  21h
    MOV  AH, BH
    POP  BX
    POPF
ENDM

LINE_BUFFER MACRO bufname, size
bufname DB size, 0, size DUP(0)
ENDM

GET_LINE MACRO buf
    PUSHF
    PUSH AX
    PUSH BX
    PUSH DX
    MOV  DX, OFFSET buf
    MOV  AH, 0Ah
    INT  21h
    MOV  BX, OFFSET buf
    MOV  AL, [BX+1]
    XOR  AH, AH
    ADD  BX, AX
    MOV  BYTE PTR [BX+2], 0
    POP  DX
    POP  BX
    POP  AX
    POPF
ENDM

EXIT MACRO code
    MOV  AL, code
    MOV  AH, 4Ch
    INT  21h
ENDM
`;

/** Files every assembly can INCLUDE without having them in the project. Project files win. */
export const BUILTIN_INCLUDES: Readonly<Record<string, string>> = {
  [STDIO_INC_NAME]: stdioInc,
};
