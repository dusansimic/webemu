# Panels

Every IDE panel is a React component that takes **no props** and reads what it needs from stores.
The same component renders inside dockview (desktop) and inside the tab strip (`< 768px`).

## Adding a panel

1. Create `src/panels/FooPanel.tsx` exporting `FooPanel` (or replace a placeholder body).
2. Add one line to `PANELS` in `src/panels/index.ts`: `{ id: "foo", title: "Foo", component: FooPanel }`.
3. Place it in `src/layout/defaultLayout.ts` (`add("foo", { referencePanel, direction })`).
   Panels missing from a user's saved layout are appended automatically; "Layout menu > Show Foo"
   re-opens a closed tab.

Placeholders (replace the body, keep the file and id): `DisasmPanel` (`disasm`), `MemoryPanel` (`memory`),
`StackPanel` (`stack`), `VariablesPanel` (`variables`), `ScreenPanel` (`screen`).

## Rules

- **Arch-agnostic.** Never write register names. Use `useArch()` / `useDialect()` (`@/lib/hooks`) and the
  plugin metadata: `registers`, `flags`, `registerLayout`, `addressing`, `stack`, `pcRegister`, `endianness`.
  Format values with `formatValue`, parse input with `parseValue` / `parseField` (`@/lib/inspector`).
  Derive 8-bit halves from `RegisterDesc.aliasOf` (`byteSplit`, `aliasesOf`, `regValue`, `resolveWrite`
  in `@/lib/registers`).
- **Read state with selectors**: `useSessionStore((s) => s.snapshot)`. Avoid subscribing to the whole store.
- **Write through session actions** (they log errors to the console instead of throwing): `setRegister`,
  `writeMemory`, `readMemory`, `input`, `step`, `run`, `pause`, `reset`, `setMemoryWatch`.
- Inline editing: `InlineValue` (`@/components/InlineValue`). Double-click edits, Enter commits; return an
  error string from `onCommit` to reject the input.

## Stores (`src/stores`)

| Store                 | Purpose                                                                                                                                                                                                                                                                                                                                                            |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `useProjectStore`     | open project: `files`, `entry`, `archId`, `dialectId`, `prefs.{vars,breakpoints}`; debounced (500 ms) autosave to IndexedDB. Actions: `setFile`, `addFile`, `renameFile`, `deleteFile`, `toggleBreakpoint`, `setVarFormat` / `setVarPref`, `flush`                                                                                                                 |
| `useProjectsStore`    | project list CRUD: `load`, `create`, `importFile`, `rename`, `remove`                                                                                                                                                                                                                                                                                              |
| `useSessionStore`     | `program`, `stale`, `status`, `snapshot`, `prevSnapshot`, `views`, `memory[watchId]`, `delayMs`, `lastStop`, `diagnostics`, `liveProgram` (symbols), `log`; actions `assembleAndLoad`, `step(mode)`, `stepBack`, `run`, `pause`, `reset`, `setBreakpoints`, `setRegister`, `writeMemory`, `readMemory`, `input`, `setDelay`, `setMemoryWatch`, `removeMemoryWatch` |
| `useInspectorStore`   | `setTarget({kind:"register", id})` or `setTarget({kind:"memory", addr, bits})` (bits 8, 16, 32 or 64) opens the Register Inspector                                                                                                                                                                                                                                 |
| `useEditorStore`      | `jumpTo(file, line, col?)` moves the editor cursor; `activeFile`                                                                                                                                                                                                                                                                                                   |
| `useInstructionStore` | `open({ addr, bytes, coverLen?, segment?, regs?, atPc, source?, byte? })` copies the values and opens `InstructionDialog` (mounted once in `IdePage`); `close()`. The dialog decodes with `arch.disassembler.breakdown` (absent: `InstrBytes` shows plain bytes)                                                                                                   |
| `useMemoryViewStore`  | `show(addr, size)` sets `request` and calls `openPanel("memory", "Memory")`. `MemoryPanel` selects the bytes, scrolls, focuses the grid and clears the request (it waits until the grid is visible)                                                                                                                                                                |
| `useLayoutStore`      | dock layout reset, re-open panels, mobile active tab                                                                                                                                                                                                                                                                                                               |

Worker events are buffered and applied once per animation frame (`flush()` applies them immediately).
`snapshot.steps` identifies a state: `prevSnapshot` only rotates when `steps` changes.

### Memory watches (Memory / Stack / Variables panels)

```ts
const { setMemoryWatch, removeMemoryWatch } = useSessionStore.getState();
setMemoryWatch({ id: "memory:main", addr, len }); // data arrives as `memory` events
const bytes = useSessionStore((s) => s.memory["memory:main"]?.bytes);
removeMemoryWatch("memory:main"); // on unmount
```

### Source map helpers

`SourceMapIndex.from(program)` gives `lookupAddr(addr)`, `lookupLine(file, line)`, `linesOf(file)`,
`macroCallLines(file)`.

## Tests

Vitest + Testing Library. Stores are tested against an in-process `EmulatorService`
(`src/test/harness.tsx`, `createHarness()`); panel tests seed `useProjectStore` / `useSessionStore` with
`setState` and mock actions.

## Colors

Panels must work in light and dark themes. Prefer semantic tokens (`bg-background`, `text-foreground`,
`text-muted-foreground`, `bg-muted`, `border-border`). When you need a palette color, give a light
default and a `dark:` variant (for example `text-amber-700 dark:text-amber-200`). Use shades 600-800 for
light text. The emulated screen canvas stays black in both themes.
