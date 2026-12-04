# C2Emu — C to emu8086 Converter: Design

Date: 2026-12-04
Owner: Marcus (retniw000)
Repo: `retniw000/C2Emu`

## 1. Intent

Marcus is learning 8086 assembly in emu8086 (MASM-style, DOS `INT 21h`) from zero.
He wants to write program logic in familiar C syntax and get assembly that pastes
straight into emu8086 and runs. It must be a portable Windows app: no installer,
no setup, works offline.

## 2. Goals, non-goals, anti-goals

**Goals**
- Convert a practical subset of C into emu8086-ready assembly, instantly and offline.
- Statements can be written loose at top level: no `main` needed.
- One portable `.exe`, published on GitHub Releases by GitHub Actions.
- Output template switchable between `.COM` (`org 100h`) and `.model small`.

**Non-goals**
- Full C (no structs, floats, pointers-to-pointers, unions, preprocessor, full stdlib).
- Optimised output. Clear, conventional code beats short code.
- AI / LLM generation (considered and dropped, see §4).

**Anti-goals (would count as failure even if it "works")**
- Output that emu8086 refuses to assemble.
- Silently wrong output for unsupported C — must error instead, with the line number.
- Anything requiring an install step, internet, or extra runtime.
- C source lines echoed as comments in the output (Marcus explicitly does not want them).

## 3. Constraints

- Windows 10/11 x64. Tauri's WebView2 is preinstalled there; no other runtime.
- Built with GitHub Actions, same pattern as Morph and ScanIt; `.exe` attached to Releases.
- Output must use syntax emu8086 accepts (MASM-style: `mov ax, x`, `DW`, `DB`, `DUP(?)`, `proc`/`endp`, `'...$'` strings).

## 4. Approaches considered

| Approach | Trade-off | Outcome |
|---|---|---|
| Prompt → asm via a local LLM (llama.cpp/Ollama) | Flexible, but small models are unreliable at 8086/emu8086 quirks; multi-GB model download | Dropped by Marcus in favour of C input |
| **A. Own small C→emu8086 compiler** | Subset of C only; output is clean, conventional, deterministic, instant, tiny exe | **Picked** |
| B. Wrap a real 16-bit compiler (Open Watcom / SmallerC) + post-process | Full C, but unreadable compiler output, big runtime, frequent emu8086 incompatibilities | Rejected |
| C. Local LLM translating C→asm | Least reliable; wrong translations are harmful to a learner | Rejected |

## 5. Decided

### 5.1 Input language (supported subset)

- **Types:** `int` (16-bit signed, `DW`), `char` (8-bit, `DB`), 1-D arrays of both, `char` arrays initialised from string literals.
- **Declarations:** with or without initialiser, comma lists (`int a = 1, b;`).
- **Operators:** `+ - * / %`, unary `-` `!`, `== != < <= > >=`, `&& ||` (short-circuit), `= += -= *= /= %=`, `++ --` (prefix and postfix), array indexing `a[i]`, parentheses.
- **Literals:** decimal ints, char literals (`'A'`, `'\n'`), string literals (only as `printf`/`scanf` formats or `char` array initialisers).
- **Control flow:** `if`/`else if`/`else`, `while`, `do … while`, `for`, `break`, `continue`, `return`.
- **Functions:** `int`/`char`/`void` functions with `int`/`char` parameters and locals; recursion supported; return value in `AX`.
- **I/O:**
  - `printf` with `%d`, `%c`, `%s` (char array, null-terminated), `\n`, `\t`, `%%`.
  - `scanf` with `%d`, `%c`, `%s` (into char array, stops at the first space like C); `&` on the argument is accepted and ignored.
  - **Full-line string input (spaces allowed):** `gets(s)`, `fgets(s, n, stdin)`, and `scanf("%[^\n]", s)` read everything up to Enter. Input never overflows the array: extra characters are not stored.
  - Also accept `putchar(c)`, `getchar()`, and `puts(s)` (prints the string, then a new line).
- **Program shape:** top-level statements are the program body. Function definitions may appear anywhere. If Marcus writes `int main()` / `void main()`, its body is used as the program body. `#include` lines are accepted and ignored. Single-line `//` and block `/* */` comments are ignored.
- **Anything else** → error: `Line N: <feature> is not supported`.

### 5.2 Output

- **No source comments** in the output.
- **Template switch** in the UI:
  - **COM:** `org 100h` → `jmp start` → data → `start:` → code → `ret` → procs.
  - **EXE:** `.model small` / `.stack 100h` / `.data` / `.code` / `main proc` / `mov ax, @data` / `mov ds, ax` → code → `mov ah, 4Ch` / `int 21h` / `main endp` → procs → `end main`.
- Globals and top-level variables become named data (`sum dw ?`, `arr dw 10 dup(?)`, `name db 20 dup(0)`).
- Format-string text becomes `msgN db '...', '$'`; `\n` → `0Dh, 0Ah`.
- Helper routines (`print_num`, `read_num`, `print_str`, `read_str`) are emitted only when used.
- Arithmetic: `imul` for `*`, `cwd` + `idiv` for `/` and `%` (remainder from `DX`).
- Identifiers that collide with registers or assembler reserved words (`ax`, `loop`, `end`, `offset`, `name`, …) are renamed consistently with a suffix (`loop_v`).
- Labels are readable and numbered per construct (`if_else1`, `while_top2`, `for_end3`), not `L17`.

### 5.3 App

- Tauri 2 + Svelte (matches Morph). Compiler in TypeScript, no backend calls.
- Layout: C editor (left), assembly output (right, read-only, selectable), error strip below.
- Toolbar: template switch (COM / EXE), Convert (also Ctrl+Enter), Copy, Save .asm, Open .c.
- Converts live as you type (debounced) as well as on button press.
- Dark theme, monospace editor with syntax highlighting.
- Remembers last code and template choice between launches.
- Release: portable raw `.exe` (no MSI/NSIS installer) attached to GitHub Releases.

## 6. Left to the builder

- Parser technique (hand-written recursive descent recommended), AST shape, codegen structure.
- Editor component (CodeMirror 6 or a lighter textarea with highlighting).
- Stack-frame details for functions (BP-based frame: params at `[bp+4]…`, locals at `[bp-2]…`).
- Exact helper routine implementations, provided they work in emu8086 and handle negative numbers.
- Test setup: compiler unit tests with golden outputs, plus a CI step that assembles generated output for both templates with a MASM-compatible assembler (e.g., UASM/JWasm) to catch syntax breakage.
- Icon and visual polish.
