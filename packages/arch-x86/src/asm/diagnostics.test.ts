import { describe, expect, it } from "vitest";
import { asm, errors, fmt } from "./test-utils";

/** [source (after an `org 100h` line, so line 2 is the first source line), expected errors]. */
const CASES: [string, string[]][] = [
  ["mov [bx], 5", ["2:4-8 operand size unknown, use BYTE PTR or WORD PTR"]],
  ["mov al, 300", ["2:8-11 value 300 out of range for 8-bit operand (-128..255)"]],
  [
    "mov ds, 100",
    [
      "2:8-11 segment register DS cannot be loaded with an immediate; load a general register first (MOV AX, value / MOV DS, AX)",
    ],
  ],
  ["mov ax, bl", ["2:8-10 operand size mismatch: AX (16-bit) vs BL (8-bit)"]],
  ["mov cs, ax", ["2:4-6 MOV to CS is not allowed (use a far JMP/CALL to change CS)"]],
  ["mov ds, es", ["2:8-10 cannot move between segment registers; go through a general register"]],
  [
    "mov [bx], [si]",
    [
      "2:10-14 MOV cannot have two memory operands (8086 has no memory-to-memory MOV; use a register or MOVSB/MOVSW)",
    ],
  ],
  ["mov ax, nosuch", ['2:8-14 undefined symbol "nosuch"']],
  ["frob ax", ['2:0-4 unknown instruction or directive "frob"']],
  ["mov ax,", ["2:7-8 operand expected"]],
  ["add ax", ["2:4-6 ADD takes 2 operands, 1 given"]],
  [
    "mov al, w1\nw1 dw 1",
    [
      "2:8-10 operand size mismatch: AL (8-bit) vs variable w1 (word) (use WORD PTR/BYTE PTR, or OFFSET w1 for its address)",
    ],
  ],
  [
    "shl ax, 5",
    [
      '2:8-9 the 8086 can only SHL by 1 or by CL (a count of 5 needs an 80186+; use "MOV CL, 5" and "SHL ..., CL")',
    ],
  ],
  [
    "push 5",
    [
      "2:5-6 PUSH with an immediate operand needs an 80186+; on the 8086 load it into a register first",
    ],
  ],
  ["pop cs", ["2:4-6 POP CS is not available (use a far JMP to change CS)"]],
  ["jmp nowhere", ['2:4-11 undefined symbol "nowhere"']],
  ["mov ax, [bx+bx]", ["2:12-14 BX used twice in an address"]],
  ["mov ax, [ax]", ["2:9-11 AX cannot be used in an address (8086 allows BX, BP, SI, DI)"]],
  ["mov ax, [bx+bp]", ["2:12-14 BX and BP cannot be combined in one address"]],
  ["mov ax, [si+di]", ["2:12-14 SI and DI cannot be combined in one address"]],
  ["int 256", ["2:4-7 value 256 out of range for 8-bit operand (-128..255)"]],
  ["in al, 300", ["2:7-10 port 300 out of range (0..255); use DX for ports above 255"]],
  ["lea ax, bx", ["2:8-10 LEA needs a memory operand as source"]],
  ["db 300", ["2:3-6 value 300 out of range for DB (-128..255)"]],
  ["dw 70000", ["2:3-8 value 70000 out of range for DW (-32768..65535)"]],
  ["x equ 5\nx equ 6", ['3:0-1 symbol "x" is already defined (line 2)']],
  ["lbl:\nlbl:", ['3:0-3 symbol "lbl" is already defined (line 2)']],
  ["mov eax, 1", ["2:4-7 register EAX does not exist on the 8086"]],
  ["pusha", ['2:0-5 "PUSHA" is not an 8086 instruction (needs an 80186/80386 or later)']],
  ["org 70000", ["2:4-9 ORG address 70000 out of range (0..FFFFh)"]],
  ["mov ax, 1 +", ["2:11-12 expression expected"]],
  ["mov ax, 5/0", ["2:8-11 division by zero"]],
  ["ret ax", ["2:4-6 RET operand must be an immediate byte count"]],
  ["nop 5", ["2:4-5 NOP takes no operands"]],
  ["endp", ["2:0-4 ENDP without matching PROC"]],
  ["mov [si+1000h*2], ax", []], // constant folding in displacement is fine
  [
    "mov ax, [bx*2]",
    [
      "2:9-11 register BX cannot be used inside an address expression (8086 allows only [BX|BP] + [SI|DI] + displacement)",
    ],
  ],
  ["xchg ax, 5", ["2:9-10 XCHG operands cannot be immediates"]],
  ["db 'abc", ["2:3-7 unterminated string literal"]],
  ["mov ax, 12xyz", ['2:8-13 invalid number "12xyz"']],
  ["include 'nope.inc'", ['2:8-18 cannot find include file "nope.inc"']],
  [
    "je far_away\ndb 200 dup (0)\nfar_away:",
    [
      '2:3-11 conditional jump out of range (distance 198; JE reaches -128..127 on the 8086). Invert the condition and use JMP, e.g. "J<not cc> skip / JMP target / skip:", or enable the expandJcc option',
    ],
  ],
  [
    "jmp short far_away\ndb 200 dup (0)\nfar_away:",
    ["2:4-18 target out of range for SHORT jump (distance 198, short jumps reach -128..127)"],
  ],
  ["mov ah, 'ab'", ["2:8-12 value 24930 out of range for 8-bit operand (-128..255)"]],
  ["mov ax, offset", ["2:14-15 expression expected"]],
  ["mov cl, [bx", ['2:8-9 missing "]"']],
  ["call 1:", ['2:5-7 expected "segment:offset"']],
  ["segment_x ends", ["2:10-14 ENDS without matching SEGMENT"]],
  [
    "assume ds data",
    [
      '2:7-14 invalid ASSUME item; expected "segreg:segment-name" (for example ASSUME CS:code, DS:data)',
    ],
  ],
  ["mov", ["2:0-3 MOV takes 2 operands, 0 given"]],
  ["mov ax, bx, cx", ["2:4-14 MOV takes 2 operands, 3 given"]],
];

describe("diagnostics (line:col-endCol message)", () => {
  for (const [src, expected] of CASES) {
    it(JSON.stringify(src), () => {
      const p = asm(`org 100h\n${src}\n`);
      expect(errors(p).map(fmt)).toEqual(expected);
    });
  }

  it("covers at least 20 distinct error messages", () => {
    expect(CASES.filter(([, e]) => e.length > 0).length).toBeGreaterThanOrEqual(20);
  });

  it("continues after errors and reports each bad line", () => {
    const p = asm("org 100h\nmov al, 300\nnop\nfrob\nmov ds, 1\nhlt\n");
    expect(errors(p).map((d) => d.line)).toEqual([2, 4, 5]);
    // good lines are still assembled
    expect(p.sourceMap.map((e) => e.line)).toEqual([3, 6]);
  });

  it("never throws, even on garbage", () => {
    for (const junk of [
      "\0\0",
      "'",
      ":::",
      "mov mov mov",
      "db (((",
      "[[[",
      "x: y: z:",
      "macro",
      "endm",
    ]) {
      expect(() => asm(junk)).not.toThrow();
    }
  });

  it("reports diagnostics in included files with their own file name", () => {
    const p = asm({ "main.asm": "org 100h\ninclude 'lib.inc'\n", "lib.inc": "nop\nmov al, 999\n" });
    expect(errors(p)).toEqual([
      expect.objectContaining({ file: "lib.inc", line: 2, col: 8, endCol: 11 }),
    ]);
  });

  it("reports errors inside macros at the call site", () => {
    const p = asm("org 100h\nbad macro v\n mov al, v\nendm\nnop\nbad 999\n");
    const e = errors(p);
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({ line: 6, file: "main.asm" });
    expect(e[0]?.message).toContain('in expansion of macro "bad"');
  });

  it("warns about missing ORG in COM programs", () => {
    const p = asm("nop\n");
    expect(p.diagnostics).toEqual([
      expect.objectContaining({
        severity: "warning",
        line: 1,
        message: expect.stringContaining("ORG 100h"),
      }),
    ]);
  });

  it("warns that REP only applies to string instructions", () => {
    const p = asm("org 100h\nrep nop\n");
    expect(p.diagnostics.map((d) => d.severity)).toEqual(["warning"]);
  });
});
