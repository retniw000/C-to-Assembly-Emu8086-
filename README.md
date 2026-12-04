# C2Emu: C to emu8086

C2Emu turns C code into 8086 assembly that you can paste straight into **emu8086** and run.
It's a single portable `.exe`: no installer, no internet, nothing to set up.

**[Download C2Emu.exe from Releases](https://github.com/retniw000/C-to-Assembly-Emu8086-/releases/latest)**

## How to use it

1. Open `C2Emu.exe`.
2. Type C on the left. You don't need `main()`: plain statements are fine.
3. The assembly appears on the right as you type.
4. Pick the template your class uses: **COM** (`org 100h`) or **EXE** (`.model small`).
5. Click **Copy** or **Save .asm**, then open it in emu8086 and run.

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
org 100h

    jmp start

a    dw 5
b    dw 7
sum  dw ?
msg1 db 'Sum: $'
msg2 db 0Dh, 0Ah, '$'

start:
    mov ax, a
    add ax, b
    mov sum, ax
    lea dx, msg1
    mov ah, 9
    int 21h
    mov ax, sum
    call print_num
    lea dx, msg2
    mov ah, 9
    int 21h
    ret

print_num proc
    ...
print_num endp
```

## What C it understands

| Area | Supported |
|---|---|
| Types | `int` (16-bit), `char`, arrays of both (`int a[10]`, `char name[20] = "Ana"`) |
| Operators | `+ - * / %`, `== != < <= > >=`, `&& \|\| !`, `= += -= *= /= %=`, `++ --` |
| Control | `if` / `else if` / `else`, `while`, `do … while`, `for`, `break`, `continue`, `return` |
| Functions | your own `int` / `char` / `void` functions, parameters, local variables, recursion |
| Output | `printf` with `%d %c %s %%` and `\n`, `putchar`, `puts` |
| Input | `scanf` with `%d %c %s`, full lines with spaces: `gets(s)`, `fgets(s, n, stdin)`, `scanf("%[^\n]", s)` |
| Other | `#include` lines and comments are ignored; `int main() { ... }` also works |

Not supported (you get a clear error instead of wrong code): pointers, `struct`, `float`/`double`, `switch`, 2-D arrays, arrays inside functions.

## Build it yourself

Needs Node 22 and Rust.

```sh
npm ci
npm test                      # converter tests (runs the output in an 8086 simulator)
npx tauri build --no-bundle   # -> src-tauri/target/release/c2emu.exe
```

Every push to `main` builds the exe and publishes it to Releases under the version in `package.json` (for example `v1.0.0`). Bump the version for a new release.
