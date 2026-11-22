export interface X86Template {
  id: string;
  name: string;
  source: string;
}

const COM = `; COM program: loaded at offset 100h, all segments equal.
#MAKE_COM#
ORG 100h

start:
    mov  dx, offset message   ; DS:DX -> '$'-terminated string
    mov  ah, 09h              ; DOS: print string
    int  21h
    ret                       ; returns to the PSP, which ends the program

message db 'Hello, world!', 0Dh, 0Ah, '$'
`;

const BIN = `; BIN program: raw bytes placed at LOAD_SEGMENT:LOAD_OFFSET.
#MAKE_BIN#
#LOAD_SEGMENT=0700h#
#LOAD_OFFSET=0000h#
#CS=0700h#
#IP=0000h#
#DS=0700h#
#ES=0700h#
#SS=0700h#
#SP=0FFFEh#

start:
    mov  ax, 0B800h           ; text-mode video memory
    mov  es, ax
    mov  byte ptr es:[0], 'A'
    mov  byte ptr es:[1], 1Fh ; white on blue
    hlt
`;

const BOOT = `; Boot sector: loaded by the BIOS at 0000:7C00, must end with 55AAh.
#MAKE_BOOT#
ORG 7C00h

start:
    mov  si, offset msg
print:
    lodsb
    or   al, al
    jz   done
    mov  ah, 0Eh              ; BIOS teletype output
    int  10h
    jmp  print
done:
    hlt
    jmp  done

msg db 'Booted!', 0

; pad up to the signature at offset 510
db 510 - ($ - 7C00h) dup (0)
dw 0AA55h
`;

const EXE = `; EXE program: separate data, stack and code segments.
#MAKE_EXE#

data SEGMENT
    message db 'Hello from an EXE!', 0Dh, 0Ah, '$'
data ENDS

stack SEGMENT STACK
    dw 128 dup (?)
stack ENDS

code SEGMENT
    ASSUME cs:code, ds:data, ss:stack
start:
    mov  ax, data             ; segment names evaluate to their paragraph
    mov  ds, ax
    mov  dx, offset message
    mov  ah, 09h
    int  21h
    mov  ax, 4C00h            ; DOS: terminate with code 0
    int  21h
code ENDS

END start
`;

export const x86Templates: X86Template[] = [
  { id: "com", name: "COM program", source: COM },
  { id: "bin", name: "BIN program", source: BIN },
  { id: "boot", name: "BOOT sector", source: BOOT },
  { id: "exe", name: "EXE program", source: EXE },
];
