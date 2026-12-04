// Pasting a whole C program: #include, int main(void) { ... return 0; } and getch() need no editing.
import { describe, expect, test } from 'vitest';
import { asmOf, run } from './helpers';

const full = `#include <stdio.h>
#include <conio.h>

int main(void)
{
    int a = 8, b = 4;
    int c = a / b;
    printf("%d\\n", c);
    getch();
    return 0;
}
`;

describe('whole C programs', () => {
  test('convert the same as the bare statements', () => {
    const bare = 'int a = 8, b = 4;\nint c = a / b;\nprintf("%d\\n", c);\ngetch();';
    for (const t of ['com', 'exe'] as const)
      for (const lib of [false, true])
        for (const regs of [false, true]) expect(asmOf(full, t, lib, regs)).toBe(asmOf(bare, t, lib, regs));
    expect(run(full, 'x')).toBe('2\r\n');
  });

  test('return 0; at the end leaves no jump', () => {
    const asm = asmOf('int main() { int c = 8 / 4; return 0; }', 'com', true, true);
    expect(asm).not.toMatch(/prog_end/);
    expect(asm).toMatch(/mov cx, ax\n\s+ret$/m);
  });

  test('an early return still ends the program', () => {
    const c = 'int main() { int x = 1; if (x) { printf("a"); return 0; } printf("b"); return 0; }';
    expect(asmOf(c, 'com', true, true)).toMatch(/jmp prog_end[\s\S]*prog_end:\n\s+ret/);
    expect(run(c)).toBe('a');
  });

  test('getch waits without showing the key; getche shows it', () => {
    expect(asmOf('getch();', 'com')).toMatch(/mov ah, 7\n\s+int 21h/);
    expect(run('char k = getche(); printf("[%c]", k);', 'z')).toBe('z[z]');
    expect(run('char k = getch(); printf("[%c]", k);', 'z')).toBe('[z]');
  });

  test('a value stored and read straight back is not reloaded', () => {
    const asm = asmOf('int c = 8 / 4; printf("%d", c);', 'com', true, false);
    expect(asm).toMatch(/mov c, ax\n\s+call print_num/);
  });
});
