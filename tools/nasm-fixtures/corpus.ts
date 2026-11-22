/**
 * Golden corpus for the 8086 assembler. Each entry is one instruction form (plus optional labels)
 * assembled at `org 100h`. `generate.ts` assembles the NASM variant with a local NASM and stores
 * the bytes in `packages/arch-x86/src/asm/__fixtures__/nasm.json`; the vitest suite assembles `ours`
 * with the emu8086 dialect and compares.
 *
 * - `ours`  : emu8086/MASM text (without the `org 100h` header the test adds).
 * - `nasm`  : NASM text when the syntax differs; otherwise derived by `toNasm(ours)`.
 * - `bytes` : hand-verified hex (Intel SDM opcode tables) for forms NASM has no syntax for (ESC,
 *             standalone segment prefixes ...). These entries are not run through NASM.
 * - `data`  : append the shared variable block (bvar/wvar/dvar) after the instruction.
 */

export interface CorpusEntry {
  id: string;
  ours: string;
  nasm?: string;
  bytes?: string;
  data?: boolean;
}

export const DATA_OURS = "bvar db 11h\nwvar dw 2233h\ndvar dd 44556677h";
export const DATA_NASM = "bvar: db 0x11\nwvar: dw 0x2233\ndvar: dd 0x44556677";

/** Mechanical dialect conversion for the common syntax differences. */
export function toNasm(ours: string): string {
  return ours
    .replace(/\b(byte|word|dword|near|short|far)\s+ptr\b/gi, "$1")
    .replace(/\b(es|cs|ss|ds):\s*\[([^\]]*)\]/gi, "[$1:$2]")
    .replace(/\bdb\s+(\d+)\s+dup\s*\(([^)]*)\)/gi, "times $1 db $2");
}

const entries: CorpusEntry[] = [];
const add = (ours: string, extra: Partial<CorpusEntry> = {}) => {
  entries.push({ id: `e${entries.length + 1}`, ours, ...extra });
};

// ───────────────────────── ALU group ─────────────────────────
const ALU = ["add", "or", "adc", "sbb", "and", "sub", "xor", "cmp"];
for (const op of ALU) {
  add(`${op} al, bl`);
  add(`${op} ch, dh`);
  add(`${op} ax, bx`);
  add(`${op} si, di`);
  add(`${op} sp, bp`);
  add(`${op} al, 5`);
  add(`${op} bl, 5`);
  add(`${op} cl, 0FFh`);
  add(`${op} ax, 5`);
  add(`${op} cx, -1`);
  add(`${op} bx, 7Fh`);
  add(`${op} ax, 1000h`);
  add(`${op} bx, 1234h`);
  add(`${op} dx, 80h`);
  add(`${op} ax, 0FF7Fh`);
  add(`${op} ax, 0FF80h`);
  add(`${op} dl, [bx]`);
  add(`${op} cx, [bx+si]`);
  add(`${op} [bx], al`);
  add(`${op} [si], dx`);
  add(`${op} ax, [bp+di+2]`);
  add(`${op} byte ptr [bx], 5`);
  add(`${op} word ptr [bx], 5`);
  add(`${op} word ptr [bx+2], 1234h`);
  add(`${op} byte ptr [si+80h], 1`);
}

// ───────────────────────── MOV ─────────────────────────
for (const [d, s] of [
  ["al", "bl"],
  ["ah", "bh"],
  ["cl", "dh"],
  ["dl", "ch"],
  ["ax", "bx"],
  ["cx", "dx"],
  ["sp", "bp"],
  ["si", "di"],
  ["bx", "ax"],
])
  add(`mov ${d}, ${s}`);
for (const r of ["al", "cl", "dl", "bl", "ah", "ch", "dh", "bh"]) add(`mov ${r}, 12h`);
for (const r of ["ax", "cx", "dx", "bx", "sp", "bp", "si", "di"]) add(`mov ${r}, 1234h`);
add("mov ax, 0");
add("mov bx, -1");
add("mov dl, -128");
add("mov byte ptr [bx], 5");
add("mov word ptr [bx], 5");
add("mov byte ptr [bp+si+10h], 0FFh");
add("mov word ptr [1234h], 0ABCDh");
add("mov byte ptr [1234h], 7");
for (const s of ["es", "ss", "ds"]) add(`mov ${s}, ax`);
add("mov ds, bx");
add("mov es, [bx]");
add("mov ss, word ptr [si+4]");
add("mov ax, ds");
add("mov cx, cs");
add("mov dx, es");
add("mov bx, ss");
add("mov [bx], ds");
add("mov word ptr [bp+2], cs");
add("mov al, [1234h]", { nasm: "mov al, [0x1234]" });
add("mov ax, [1234h]", { nasm: "mov ax, [0x1234]" });
add("mov [1234h], al", { nasm: "mov [0x1234], al" });
add("mov [1234h], ax", { nasm: "mov [0x1234], ax" });
add("mov ax, [0]");
add("mov al, es:[1234h]", { nasm: "mov al, [es:0x1234]" });
add("mov cx, [1234h]", { nasm: "mov cx, [0x1234]" });
add("mov [1234h], dl", { nasm: "mov [0x1234], dl" });

const MODES = [
  "bx+si",
  "bx+di",
  "bp+si",
  "bp+di",
  "si",
  "di",
  "bp",
  "bx",
  "1234h",
  "bx+si+5",
  "bx+di+5",
  "bp+si+5",
  "bp+di+5",
  "si+5",
  "di+5",
  "bp+5",
  "bx+5",
  "bx-5",
  "bp-1",
  "si-80h",
  "bx+7Fh",
  "bx+80h",
  "bp+di+1234h",
  "si+1234h",
  "bx+si-81h",
  "di+0FFFFh",
];
for (const m of MODES) {
  add(`mov cx, word ptr [${m}]`);
  add(`mov byte ptr [${m}], dl`);
  add(`lea bx, [${m}]`);
}
add("mov ax, es:[bx]");
add("mov ax, cs:[bx+si]");
add("mov ss:[bp], ax", { nasm: "mov [ss:bp], ax" });
add("mov dx, [es:bx+2]", { nasm: "mov dx, [es:bx+2]" });
add("mov al, ds:[bx]");
add("mov cx, [ss:bx]");
add("mov ax, [bx+0]");
add("mov ax, [bx+si+0]");

// ───────────────────────── PUSH / POP / INC / DEC ─────────────────────────
const R16 = ["ax", "cx", "dx", "bx", "sp", "bp", "si", "di"];
const R8 = ["al", "cl", "dl", "bl", "ah", "ch", "dh", "bh"];
for (const r of R16) {
  add(`push ${r}`);
  add(`pop ${r}`);
  add(`inc ${r}`);
  add(`dec ${r}`);
}
for (const r of R8) {
  add(`inc ${r}`);
  add(`dec ${r}`);
}
for (const s of ["es", "cs", "ss", "ds"]) add(`push ${s}`);
for (const s of ["es", "ss", "ds"]) add(`pop ${s}`);
add("push word ptr [bx]");
add("push [bx+si+4]", { nasm: "push word [bx+si+4]" });
add("pop word ptr [bx+2]");
add("pop [si]", { nasm: "pop word [si]" });
add("inc byte ptr [bx]");
add("inc word ptr [bx+2]");
add("dec byte ptr [si+100h]");
add("dec word ptr [bp-2]");

// ───────────────────────── group 3 / shifts / test / xchg ─────────────────────────
for (const op of ["not", "neg", "mul", "imul", "div", "idiv"]) {
  add(`${op} bl`);
  add(`${op} bx`);
  add(`${op} byte ptr [bx]`);
  add(`${op} word ptr [si+2]`);
}
for (const op of ["rol", "ror", "rcl", "rcr", "shl", "sal", "shr", "sar"]) {
  add(`${op} bl, 1`);
  add(`${op} bx, 1`);
  add(`${op} dl, cl`);
  add(`${op} ax, cl`);
  add(`${op} byte ptr [bx], 1`);
  add(`${op} word ptr [bx+di], cl`);
}
add("test al, bl");
add("test ax, bx");
add("test [bx], cl", { nasm: "test [bx], cl" });
add("test dx, [bx]");
add("test al, 5");
add("test ax, 1234h");
add("test bl, 80h");
add("test cx, 5");
add("test byte ptr [bx], 1");
add("test word ptr [si], 0FF00h");
add("xchg ax, bx");
add("xchg bx, ax");
add("xchg ax, ax");
add("xchg bx, cx");
add("xchg cl, dl");
add("xchg [bx], cx");
add("xchg cx, [bx]");
add("xchg al, [si]");
add("xchg byte ptr [bx], dh");

// ───────────────────────── LEA / LDS / LES / IN / OUT ─────────────────────────
add("lea ax, [bx+si]");
add("lea dx, [bp-4]");
add("lea si, [1234h]", { nasm: "lea si, [0x1234]" });
add("lds si, [bx]");
add("lds bx, [bp+4]");
add("les di, [bx+si]");
add("les bx, [1234h]", { nasm: "les bx, [0x1234]" });
add("in al, 60h");
add("in ax, 60h");
add("in al, dx");
add("in ax, dx");
add("out 61h, al");
add("out 61h, ax");
add("out dx, al");
add("out dx, ax");

// ───────────────────────── no-operand ─────────────────────────
for (const m of [
  "nop",
  "hlt",
  "clc",
  "stc",
  "cmc",
  "cld",
  "std",
  "cli",
  "sti",
  "cbw",
  "cwd",
  "wait",
  "lahf",
  "sahf",
  "pushf",
  "popf",
  "aaa",
  "aas",
  "daa",
  "das",
  "iret",
  "into",
  "xlatb",
  "ret",
  "retf",
  "movsb",
  "movsw",
  "cmpsb",
  "cmpsw",
  "stosb",
  "stosw",
  "lodsb",
  "lodsw",
  "scasb",
  "scasw",
  "salc",
])
  add(m);
add("xlat", { nasm: "xlatb" });
add("aam");
add("aad");
add("aam 5");
add("aad 5");
add("ret 4");
add("ret 0FFFFh");
add("retf 8");
add("retf 0");
add("int 3");
add("int 21h");
add("int 0");
add("int 0FFh");
add("int 10h");

// string instructions with prefixes / operands
add("rep movsb");
add("rep movsw");
add("rep stosb");
add("rep stosw");
add("rep lodsb");
add("repe cmpsb");
add("repz cmpsw");
add("repne scasb");
add("repnz scasw");
add("lock add [bx], al");
add("lock inc word ptr [bx]");
add("lock xchg [bx], cx");
add("es: movsb", { nasm: "es movsb" });
add("cs: lodsb", { nasm: "cs lodsb" });
add("movs byte ptr [di], byte ptr [si]", { nasm: "movsb" });
add("movs word ptr es:[di], word ptr ds:[si]", { nasm: "movsw" });
add("cmps byte ptr [si], byte ptr [di]", { nasm: "cmpsb" });
add("stos byte ptr [di]", { nasm: "stosb" });
add("stos word ptr es:[di]", { nasm: "stosw" });
add("lodsb\nlods word ptr [si]", { nasm: "lodsb\nlodsw" });
add("scas byte ptr [di]", { nasm: "scasb" });
add("rep movs word ptr [di], word ptr [si]", { nasm: "rep movsw" });
add("movs byte ptr [di], byte ptr cs:[si]", { nasm: "cs movsb" });
add("xlat byte ptr [bx]", { nasm: "xlatb" });

// hand-verified (no NASM syntax)
add("esc 5, [bx]", { bytes: "d82f" });
add("esc 63, al", { bytes: "dff8" });
add("esc 0, byte ptr [bx+si]", { bytes: "d800" });
add("esc 8, word ptr [1234h]", { bytes: "d9063412" });
add("es:", { bytes: "26" });
add("ss:\nnop", { bytes: "3690" });
add("rep", { bytes: "f3" });
add("lock", { bytes: "f0" });
add("repne", { bytes: "f2" });

// ───────────────────────── jumps with fixed layouts ─────────────────────────
const padOurs = (n: number) => `db ${n} dup (90h)`;
const padNasm = (n: number) => `times ${n} db 0x90`;
function jump(instr: (t: string) => string, kind: "fwd" | "back", pad: number, tag = "") {
  const t = kind === "fwd" ? "fwd" : "back";
  const i = instr(t);
  const ours = kind === "fwd" ? `${i}\n${padOurs(pad)}\nfwd:\nnop` : `back:\n${padOurs(pad)}\n${i}`;
  const nasm = kind === "fwd" ? `${i}\n${padNasm(pad)}\nfwd:\nnop` : `back:\n${padNasm(pad)}\n${i}`;
  add(ours, { nasm: toNasm(nasm) + tag });
}
const CONDS = [
  "jo",
  "jno",
  "jb",
  "jc",
  "jnae",
  "jae",
  "jnb",
  "jnc",
  "je",
  "jz",
  "jne",
  "jnz",
  "jbe",
  "jna",
  "ja",
  "jnbe",
  "js",
  "jns",
  "jp",
  "jpe",
  "jnp",
  "jpo",
  "jl",
  "jnge",
  "jge",
  "jnl",
  "jle",
  "jng",
  "jg",
  "jnle",
];
for (const c of CONDS) jump((t) => `${c} ${t}`, "fwd", 5);
for (const c of ["je", "jnz", "jl", "jcxz"]) jump((t) => `${c} ${t}`, "back", 10);
for (const c of ["loop", "loope", "loopz", "loopne", "loopnz", "jcxz"]) {
  jump((t) => `${c} ${t}`, "fwd", 7);
  jump((t) => `${c} ${t}`, "back", 7);
}
// range boundaries
jump((t) => `jne ${t}`, "back", 126); // rel = -128
jump((t) => `je ${t}`, "fwd", 127); // rel = +127
jump((t) => `jmp ${t}`, "back", 126); // -128 -> short
jump((t) => `jmp ${t}`, "back", 127); // -129 -> near
jump((t) => `jmp ${t}`, "fwd", 127); // +127 -> short
jump((t) => `jmp ${t}`, "fwd", 128); // +128 -> near
jump((t) => `jmp ${t}`, "fwd", 3);
jump((t) => `jmp ${t}`, "fwd", 0);
jump((t) => `jmp ${t}`, "back", 0);
jump((t) => `jmp ${t}`, "back", 300);
jump((t) => `jmp ${t}`, "fwd", 300);
jump((t) => `jmp short ${t}`, "fwd", 10);
jump((t) => `jmp short ${t}`, "back", 10);
jump((t) => `jmp near ptr ${t}`, "fwd", 10);
jump((t) => `jmp near ptr ${t}`, "back", 10);
jump((t) => `call ${t}`, "fwd", 10);
jump((t) => `call ${t}`, "back", 10);
jump((t) => `call ${t}`, "fwd", 300);
jump((t) => `call near ptr ${t}`, "fwd", 4);
add("jmp ax");
add("jmp bx");
add("jmp si");
add("call dx");
add("call di");
add("jmp word ptr [bx]");
add("jmp [bx]", { nasm: "jmp word [bx]" });
add("jmp word ptr [bx+si+4]");
add("call word ptr [si]");
add("call [bp+2]", { nasm: "call word [bp+2]" });
add("jmp dword ptr [bx]", { nasm: "jmp far [bx]" });
add("call dword ptr [bx+di]", { nasm: "call far [bx+di]" });
add("jmp far ptr [si]", { nasm: "jmp far [si]" });
add("jmp 1000h:20h", { nasm: "jmp 0x1000:0x20" });
add("call 0F000h:0FFF0h", { nasm: "call 0xF000:0xFFF0" });
add("jmp 0:7C00h", { nasm: "jmp 0:0x7C00" });
// back/forward chain with several jumps (convergence)
add(`jmp l3\nl1: jmp l2\n${padOurs(130)}\nl2: jmp l1\n${padOurs(4)}\nl3: jmp l2\nnop`, {
  nasm: `jmp l3\nl1: jmp l2\n${padNasm(130)}\nl2: jmp l1\n${padNasm(4)}\nl3: jmp l2\nnop`,
});

// ───────────────────────── variables / offsets ─────────────────────────
const V = { data: true };
add("mov al, bvar", { ...V, nasm: "mov al, [bvar]" });
add("mov ax, wvar", { ...V, nasm: "mov ax, [wvar]" });
add("mov wvar, ax", { ...V, nasm: "mov [wvar], ax" });
add("mov bvar, al", { ...V, nasm: "mov [bvar], al" });
add("mov cx, wvar", { ...V, nasm: "mov cx, [wvar]" });
add("mov bvar, dl", { ...V, nasm: "mov [bvar], dl" });
add("mov dx, offset wvar", { ...V, nasm: "mov dx, wvar" });
add("mov bx, offset bvar", { ...V, nasm: "mov bx, bvar" });
add("mov si, offset dvar", { ...V, nasm: "mov si, dvar" });
add("mov ax, offset wvar + 2", { ...V, nasm: "mov ax, wvar + 2" });
add("lea dx, wvar", { ...V, nasm: "lea dx, [wvar]" });
add("lea bx, bvar[si]", { ...V, nasm: "lea bx, [bvar+si]" });
add("mov al, bvar[bx]", { ...V, nasm: "mov al, [bvar+bx]" });
add("mov ax, wvar[si]", { ...V, nasm: "mov ax, [wvar+si]" });
add("mov ax, [wvar+2]", { ...V, nasm: "mov ax, [wvar+2]" });
add("mov ax, wvar+2", { ...V, nasm: "mov ax, [wvar+2]" });
add("mov [bx+wvar], ax", { ...V, nasm: "mov [bx+wvar], ax" });
add("mov al, [bvar+bx+si]", { ...V, nasm: "mov al, [bvar+bx+si]" });
add("inc bvar", { ...V, nasm: "inc byte [bvar]" });
add("inc wvar", { ...V, nasm: "inc word [wvar]" });
add("add wvar, 5", { ...V, nasm: "add word [wvar], 5" });
add("cmp bvar, 10", { ...V, nasm: "cmp byte [bvar], 10" });
add("add ax, wvar", { ...V, nasm: "add ax, [wvar]" });
add("sub bvar, bl", { ...V, nasm: "sub [bvar], bl" });
add("lds si, dvar", { ...V, nasm: "lds si, [dvar]" });
add("les di, dvar", { ...V, nasm: "les di, [dvar]" });
add("jmp dword ptr dvar", { ...V, nasm: "jmp far [dvar]" });
add("call wvar", { ...V, nasm: "call [wvar]" });
add("mov byte ptr wvar, 1", { ...V, nasm: "mov byte [wvar], 1" });
add("mov word ptr bvar, 1", { ...V, nasm: "mov word [bvar], 1" });
add("push wvar", { ...V, nasm: "push word [wvar]" });
add("shl wvar, 1", { ...V, nasm: "shl word [wvar], 1" });
add("neg bvar", { ...V, nasm: "neg byte [bvar]" });
add("mov dx, offset fwdlabel\nfwdlabel: nop", { nasm: "mov dx, fwdlabel\nfwdlabel: nop" });
add("mov ax, offset fwdlabel\ndb 200 dup (0)\nfwdlabel: nop", {
  nasm: "mov ax, fwdlabel\ntimes 200 db 0\nfwdlabel: nop",
});
add("add ax, offset endl\nendl:", { nasm: "add ax, endl\nendl:" });

// ───────────────────────── expressions ─────────────────────────
add("mov ax, 2+3*4", { nasm: "mov ax, 2+3*4" });
add("mov ax, (2+3)*4");
add("mov ax, 100h shr 4", { nasm: "mov ax, 0x100>>4" });
add("mov ax, 1 shl 8", { nasm: "mov ax, 1<<8" });
add("mov al, 0F0h and 3Ch", { nasm: "mov al, 0xF0&0x3C" });
add("mov al, 0F0h or 0Fh", { nasm: "mov al, 0xF0|0x0F" });
add("mov al, 5 xor 3", { nasm: "mov al, 5^3" });
add("mov ax, 17 mod 5", { nasm: "mov ax, 17 % 5" });
add("mov ax, 100/7");
add("mov ax, -2");
add("mov ax, not 0", { nasm: "mov ax, ~0" });
add("mov al, 'A'");
add("mov al, 'A'+1");
add("mov ax, 'AB'", { nasm: "mov ax, 'BA'" });
add("mov ax, 101b");
add("mov ax, 17o");
add("mov ax, 0x1F");
add("mov ax, 0FFFFh");
add("mov al, 255");
add("mov al, -128");
add("mov ax, 65535");
add("mov ax, -32768");
add("mov bx, $", { nasm: "mov bx, $" });
add("mov bx, $+3", { nasm: "mov bx, $+3" });
add("mov ax, high 1234h", { nasm: "mov ax, 0x12" });
add("mov ax, low 1234h", { nasm: "mov ax, 0x34" });

// ───────────────────────── data directives ─────────────────────────
add("db 1, 2, 3");
add("db 'abc', 0");
add("db \"Hi\", 0Dh, 0Ah, '$'", { nasm: 'db "Hi", 0x0D, 0x0A, "$"' });
add("dw 1234h, 5678h");
add("dw 0, -1, 65535");
add("dd 12345678h");
add("dd -1");
add("db 3 dup (7)", { nasm: "times 3 db 7" });
add("db 2 dup (1, 2)", { nasm: "times 2 db 1, 2" });
add("dw 2 dup (3 dup (1))", { nasm: "times 6 dw 1" });
add("db 4 dup (?)", { nasm: "times 4 db 0" });
add("dw ?", { nasm: "dw 0" });
add("db -1, 255, -128");
add("dw 'AB'", { nasm: "dw 'BA'" });
add("mov al, 1\nx db 5\nmov bl, 2", { nasm: "mov al, 1\nx: db 5\nmov bl, 2" });
add("lbl: db 9", { nasm: "lbl: db 9" });
add("dw offset lbl2\nlbl2:", { nasm: "dw lbl2\nlbl2:" });
add("align_test db 1\nalign 4", { nasm: "align_test: db 1\nalign 4, nop" });
add("db 1\neven", { nasm: "db 1\nalign 2, nop" });

export const corpus: CorpusEntry[] = entries;
