import { describe, expect, test } from 'vitest';
import { asmOf, errorOf, run, TEMPLATES } from './helpers';

describe.each(TEMPLATES)('basics (%s)', (t) => {
  test('sum example prints and uses direct operands', () => {
    const c = 'int a = 5;\nint b = 7;\nint sum = a + b;\nprintf("Sum: %d\\n", sum);';
    expect(run(c, '', t)).toBe('Sum: 12\r\n');
    const asm = asmOf(c, t);
    expect(asm).toMatch(/mov ax, a\n\s+add ax, b\n\s+mov sum, ax/);
    expect(asm).not.toContain(';');
  });

  test('number edge cases print correctly', () => {
    expect(run('printf("%d %d %d %d", 0, -1, 32767, -32768);', '', t)).toBe('0 -1 32767 -32768');
  });

  test('division truncates toward zero like C', () => {
    expect(run('printf("%d %d", -7 / 2, -7 % 2);', '', t)).toBe('-3 -1');
  });

  test('operator precedence and parentheses', () => {
    expect(run('int x = 2 + 3 * 4 - (10 - 4) / 3; printf("%d", x);', '', t)).toBe('12');
  });

  test('variables in expressions on both sides', () => {
    expect(run('int a = 6, b = 4; int c = (a + b) * (a - b); printf("%d", c);', '', t)).toBe('20');
  });

  test("format text containing ' and $", () => {
    expect(run('printf("It\'s $5\\n");', '', t)).toBe("It's $5\r\n");
  });

  test('%c and %% formats', () => {
    expect(run("printf(\"%c%c\", 'O', 75);", '', t)).toBe('OK');
    expect(run('printf("100%%");', '', t)).toBe('100%');
  });

  test('assignment operators', () => {
    expect(run('int x = 10; x += 5; x -= 3; x *= 2; x /= 4; x %= 4; printf("%d", x);', '', t)).toBe('2');
  });

  test('increment and decrement', () => {
    expect(run('int x = 5; int y; x++; ++x; y = x--; printf("%d %d", x, y);', '', t)).toBe('6 7');
  });

  test('unary minus on variables', () => {
    expect(run('int x = 4; int y = -x; printf("%d", y);', '', t)).toBe('-4');
  });

  test('chained assignment', () => {
    expect(run('int a, b; a = b = 3; printf("%d%d", a, b);', '', t)).toBe('33');
  });

  test('empty and trivial programs compile and do nothing', () => {
    expect(run('', '', t)).toBe('');
    expect(run('// nothing', '', t)).toBe('');
    expect(run('#include <stdio.h>', '', t)).toBe('');
  });
});

describe('templates and output shape', () => {
  test('COM starts with org 100h', () => {
    expect(asmOf('printf("x");', 'com').startsWith('org 100h')).toBe(true);
  });

  test('EXE uses .model small and ends with end main', () => {
    const asm = asmOf('printf("x");', 'exe');
    expect(asm.startsWith('.model small')).toBe(true);
    expect(asm.trimEnd().endsWith('end main')).toBe(true);
    expect(asm).toContain('mov ax, @data');
  });

  test('print_num is only included when used', () => {
    expect(asmOf('printf("hi");')).not.toContain('print_num');
    expect(asmOf('printf("%d", 1);')).toContain('print_num proc');
  });

  test('identical messages are pooled', () => {
    const asm = asmOf('printf("a"); printf("a");');
    expect(asm.match(/db 'a\$'/g)).toHaveLength(1);
  });
});

describe('errors', () => {
  test('undeclared variable', () => {
    expect(errorOf('x = 1;')).toBe("Line 1: variable 'x' is not declared");
  });

  test('declared twice with a different type', () => {
    expect(errorOf('int x;\nchar x;')).toBe("Line 2: 'x' is already declared as int");
  });

  test('printf format needs a string literal', () => {
    expect(errorOf('int x; printf(x);')).toMatch(/^Line 1: printf needs a text format/);
  });

  test('numbers too big for 16 bits', () => {
    expect(errorOf('int x = 70000;')).toBe('Line 1: 70000 is too big for 16 bits (the limit is 65535)');
    expect(errorOf('int x;\nx = 99999 + 1;')).toBe('Line 2: 99999 is too big for 16 bits (the limit is 65535)');
  });

  test('char values must fit in a byte', () => {
    expect(errorOf('char c = 300;')).toBe("Line 1: 300 does not fit in a char (use -128 to 255)");
  });

  test('constant index outside the array', () => {
    expect(errorOf('int a[3];\na[5] = 1;')).toBe('Line 2: index 5 is outside a[3] (use 0 to 2)');
    expect(errorOf('int a[3]; printf("%d", a[-1]);')).toBe('Line 1: index -1 is outside a[3] (use 0 to 2)');
  });

  test('unsupported format specifier', () => {
    expect(errorOf('printf("%5d", 1);')).toBe("Line 1: printf format '%5d' is not supported (use %d, %c, %s)");
  });
});
