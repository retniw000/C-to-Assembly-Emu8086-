// Output shape of the emu8086.inc option (behaviour is covered by run() in every test file).
import { describe, expect, test } from 'vitest';
import { asmOf, runOne } from './helpers';

const lines = (s: string) => s.trimEnd().split('\n').length;

describe('emu8086.inc output', () => {
  const table = `int n, i;
scanf("%d", &n);
for (i = 1; i <= 10; i++) printf("%d x %d = %d\\n", n, i, n * i);`;

  test('includes the library and defines only what is used', () => {
    const asm = asmOf(table, 'com', true);
    expect(asm.startsWith("include 'emu8086.inc'\n")).toBe(true);
    expect(asm).toMatch(/define_scan_num\ndefine_print_num\ndefine_print_num_uns\n\nend\n$/);
    expect(asm).not.toMatch(/define_get_string|define_print_string/);
    expect(asm).not.toMatch(/ proc$/m); // no own helper procs
  });

  test('is much shorter than the self-contained version', () => {
    expect(lines(asmOf(table, 'com', true))).toBeLessThan(lines(asmOf(table, 'com', false)) / 2);
  });

  test('exe template puts defines before end main', () => {
    const asm = asmOf('char s[20]; gets(s); puts(s);', 'exe', true);
    expect(asm).toMatch(/main endp\n\ndefine_print_string\ndefine_get_string\n\nend main\n$/);
    expect(asm).toMatch(/mov dx, 20\n\s+call get_string/);
  });

  test('text uses print / printn / putc', () => {
    const asm = asmOf('printf("Hi\\nthere\\n\\n"); printf("it\'s"); putchar(\'x\');', 'com', true);
    expect(asm).toMatch(/printn 'Hi'\n\s+printn 'there'\n\s+putc 0Dh\n\s+putc 0Ah\n\s+print "it's"\n\s+putc 'x'/);
    expect(asm).not.toMatch(/int 21h/);
  });

  test('text a macro cannot carry falls back to a db string', () => {
    const asm = asmOf('printf("a\\tb\\n"); printf("\\"x\' y");', 'com', true);
    expect(asm).toMatch(/msg1 db 'a', 09h, 'b', 0Dh, 0Ah, '\$'/);
    expect(runOne('printf("a\\tb\\n"); printf("\\"x\' y");', '', 'com', true)).toBe('a\tb\r\n"x\' y');
  });

  test('scanf %s still stops at a space', () => {
    expect(runOne('char w[10]; scanf("%s", w); puts(w);', 'hi there\r', 'com', true)).toBe('hi hi\r\n');
  });

  test('a C variable named like a library word is renamed', () => {
    const asm = asmOf('int print = 3; int putc = 4; printf("%d", print + putc);', 'com', true);
    expect(asm).toMatch(/print_v dw 3/);
    expect(asm).toMatch(/putc_v\s+dw 4/);
    expect(runOne('int print = 3; int putc = 4; printf("%d", print + putc);', '', 'com', true)).toBe('7');
  });

  test('long loop bodies with print macros get far jumps', () => {
    const body = Array.from({ length: 6 }, (_, k) => `printf("line number ${k} of the loop body\\n");`).join(' ');
    const asm = asmOf(`int i; for (i = 0; i < 2; i++) { ${body} }`, 'com', true);
    expect(asm).toMatch(/jl skip\d+\n\s+jmp for_end1/);
  });
});
