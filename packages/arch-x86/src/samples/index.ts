import { arraysSource } from "./arrays";
import { flagsSource } from "./flags";
import { helloSource } from "./hello";
import { keyEchoSource } from "./keyecho";
import { ledChaserSource } from "./ledchaser";
import { lineInputSource } from "./lineinput";
import { loopsSource } from "./loops";
import { procsSource } from "./procs";
import { sevenSegCounterSource } from "./sevensegcounter";
import { stdioDemoSource } from "./stdiodemo";
import { stringsSource } from "./strings";
import { videoSource } from "./video";

export interface X86Sample {
  id: string;
  title: string;
  description: string;
  /** Output format the program is meant to be assembled as. */
  format: "com" | "exe" | "bin" | "boot";
  source: string;
}

/** Educational example programs (all COM, run on the "pc-dos" machine). */
export const x86Samples: X86Sample[] = [
  {
    id: "hello",
    title: "Hello, World",
    description: "Print a string with DOS INT 21h, function 09h.",
    format: "com",
    source: helloSource,
  },
  {
    id: "video",
    title: "Direct video memory",
    description: "Write characters and colour attributes straight into text memory at B800h.",
    format: "com",
    source: videoSource,
  },
  {
    id: "loops",
    title: "Loops and arithmetic",
    description: "Sum an array, compute a factorial and print decimal numbers.",
    format: "com",
    source: loopsSource,
  },
  {
    id: "procs",
    title: "Procedures and the stack",
    description: "CALL/RET, PUSH/POP and BP-based stack frames with arguments.",
    format: "com",
    source: procsSource,
  },
  {
    id: "arrays",
    title: "Variables and arrays",
    description: "DB/DW/DUP data, strings and array access through SI and DI.",
    format: "com",
    source: arraysSource,
  },
  {
    id: "strings",
    title: "String instructions",
    description: "REP MOVSB, REPE CMPSB and REPNE SCASB on buffers.",
    format: "com",
    source: stringsSource,
  },
  {
    id: "keyecho",
    title: "Keyboard echo",
    description: "Read keys with INT 16h and echo them with the BIOS teletype until ESC.",
    format: "com",
    source: keyEchoSource,
  },
  {
    id: "lineinput",
    title: "Line input",
    description: "Read a line with INT 21h function 0Ah and print it reversed.",
    format: "com",
    source: lineInputSource,
  },
  {
    id: "flags",
    title: "Flags demo",
    description: "See how ADD, SUB and CMP change CF, ZF, SF and OF.",
    format: "com",
    source: flagsSource,
  },
  {
    id: "led-chaser",
    title: "LED chaser (device)",
    description: "Drive the 16-LED bar on port 10h; open the Devices panel to watch it.",
    format: "com",
    source: ledChaserSource,
  },
  {
    id: "seven-seg-counter",
    title: "7-segment counter (device)",
    description: "Count 0-99 on the 4-digit 7-segment display (ports 20h-23h).",
    format: "com",
    source: sevenSegCounterSource,
  },
  {
    id: "stdio-demo",
    title: "stdio.inc macros",
    description: "PRINT, PRINT_NUM, GET_LINE and friends from the built-in stdio.inc library.",
    format: "com",
    source: stdioDemoSource,
  },
];
