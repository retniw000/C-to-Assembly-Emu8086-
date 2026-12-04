# C2Emu: C to emu8086

C2Emu turns C code into 8086 assembly that you can paste straight into **emu8086** and run.
It's a single portable `.exe`: no installer, no internet, nothing to set up.

**[Download C2Emu.exe from Releases](https://github.com/retniw000/C-to-Assembly-Emu8086-/releases/latest)**

## How to use it

1. Open `C2Emu.exe`.
2. Type C on the left. You don't need `main()`: plain statements are fine.
3. The assembly appears on the right as you type.
4. Pick the template your class uses: **COM** (`org 100h`) or **EXE** (`.model small`).
5. Leave **emu8086.inc** and **registers** ticked for the shortest output, or untick them (see below).
6. Click **Copy** or **Save .asm**, then open it in emu8086 and run.

If a line can't be converted, the bar at the bottom says which line and why. Click the message to jump to that line.

## Example

```c
int a = 5;
int b = 7;
int sum = a + b;
printf("Sum: %d\n", sum);
```

becomes

```asm
include 'emu8086.inc'

org 100h

    jmp start

a   dw 5
b   dw 7
sum dw ?

start:
    mov ax, a
    add ax, b
    mov sum, ax
    print 'Sum: '
    mov ax, sum
    call print_num
    putc 0Dh
    putc 0Ah
    ret

define_print_num
define_print_num_uns

end
```

## Auto-correct, Run panel and short code

**Auto-correct.** Common C mistakes are fixed instead of stopping at an error, and each fix is listed under
the assembly (click one to jump to its line): missing `;` `)` `]` `}` or closing `"`, misspelled calls
(`prinft` → `printf`, `Printf`, `scan` → `scanf`), misspelled variables (`totl` → `total`), an undeclared
variable (declared as `int`), `scanf("%d", x)` without `&`, `Int` → `int`, and `clrscr()` / `system("pause")`,
which emu8086 does not need, are removed.

**Self-check and Run panel.** Every conversion is run in a built-in 8086 emulator. The Run panel shows what
the program prints, its final registers, and whether it finished, is waiting for a key, or loops forever.
Type keyboard input in the **Input** box (a new line is Enter). If the short version (emu8086.inc /
registers / folding) ever crashes or prints something different from the plain self-contained version, the
plain version is shown instead and the status bar says why.

**Always some output.** If your C code prints nothing, `printf` lines for its variables are added at the end
(`c = 2`), so emu8086's screen shows the results.

**Fewer instructions.** Constant parts are worked out ahead: `int c = 8 / 4;` becomes `mov cx, 0002H`, and
`total = total + i` becomes `add si, dx`. Results match the 8086's 16-bit arithmetic.

## Registers

With **registers** ticked (the default), variables are kept in CX, DX, SI and DI instead of memory, and numbers
are written like `0008H`, so the code reads like hand-written assembly:

```c
int c = 8 / 4;
int d = 8 * 4;
```

```asm
org 100h

    mov ax, 0008H
    mov bx, 0004H
    cwd
    idiv bx
    mov cx, ax
    mov ax, 0008H
    mov bx, 0004H
    mul bx
    mov dx, ax
    ret
```

`cwd` sets DX before the division: `div`/`idiv` divide DX:AX, so leftover DX would give a wrong answer or a
divide error. When an instruction or call would overwrite a register that still holds a variable (DX during a
division, CX for `scan_num`), it is saved with `push`/`pop` around it.

Variables after the fourth, arrays, and variables used inside your own functions stay in memory.
Untick **registers** to keep every variable in memory (`dw` / `db`).

## emu8086.inc or self-contained

With **emu8086.inc** ticked (the default), input and output use the library that ships with emu8086:
`print` / `printn` / `putc` for text, `scan_num` for `scanf("%d")`, `print_num` for `%d`, `get_string` for
`gets` / `fgets`, `print_string` for `%s` and `puts`. Only the `define_...` lines you need are added. This makes
the output about half as long.

Untick it if your class wants everything written out by hand: the output then uses only `int 21h` and adds its
own `print_num`, `read_num`, `read_str` procedures.

Two small differences with the library: `scanf("%d")` ends at Enter only (not at a space), and when a
`gets` buffer is full, extra keys are no longer shown.

## What C it understands

| Area | Supported |
|---|---|
| Types | `int` (16-bit), `char`, arrays of both (`int a[10]`, `char name[20] = "Ana"`) |
| Operators | `+ - * / %`, `== != < <= > >=`, `&& \|\| !`, `= += -= *= /= %=`, `++ --` |
| Control | `if` / `else if` / `else`, `while`, `do … while`, `for`, `break`, `continue`, `return` |
| Functions | your own `int` / `char` / `void` functions, parameters, local variables, recursion |
| Output | `printf` with `%d %c %s %%` and `\n`, `putchar`, `puts` |
| Input | `scanf` with `%d %c %s`, full lines with spaces: `gets(s)`, `fgets(s, n, stdin)`, `scanf("%[^\n]", s)`, `getchar()`, `getch()` / `getche()` (conio.h) |
| Whole programs | paste them as they are: `#include` lines and comments are ignored, `int main()` / `int main(void) { ... }` is unwrapped, and `return 0;` at the end adds nothing |

Not supported (you get a clear error instead of wrong code): pointers, `struct`, `float`/`double`, `switch`, 2-D arrays, arrays inside functions.

## Build it yourself

Needs Node 22 and Rust.

```sh
npm ci
npm test                      # converter tests (runs the output in an 8086 simulator)
npx tauri build --no-bundle   # -> src-tauri/target/release/c2emu.exe
```

Every push to `main` builds the exe and publishes it to Releases under the version in `package.json` (for example `v1.0.0`). Bump the version for a new release.
