import { describe, expect, test } from 'vitest';
import { asmOf, errorOf, run, TEMPLATES } from './helpers';

describe.each(TEMPLATES)('functions (%s)', (t) => {
  test('simple function with a return value', () => {
    expect(run('int sq(int n) { return n * n; }\nprintf("%d", sq(7));', '', t)).toBe('49');
  });

  test('recursion', () => {
    const c = 'int fact(int n) { if (n <= 1) return 1; return n * fact(n - 1); }\nprintf("%d", fact(7));';
    expect(run(c, '', t)).toBe('5040');
  });

  test('locals and two parameters', () => {
    const c = 'int maxv(int a, int b) { int m = a; if (b > m) m = b; return m; }\nprintf("%d %d", maxv(3, 9), maxv(8, 2));';
    expect(run(c, '', t)).toBe('9 8');
  });

  test('parameter order is preserved', () => {
    expect(run('int sub2(int a, int b) { return a - b; }\nprintf("%d", sub2(10, 3));', '', t)).toBe('7');
  });

  test('void function called twice', () => {
    expect(run('void hello() { printf("hi"); }\nhello(); hello();', '', t)).toBe('hihi');
  });

  test('function defined after it is used', () => {
    expect(run('printf("%d", twice(4));\nint twice(int x) { return x + x; }', '', t)).toBe('8');
  });

  test('functions use globals and loops', () => {
    const c = `int total = 0;
void addUp(int n) { int i; for (i = 1; i <= n; i++) total += i; }
addUp(4);
printf("%d", total);`;
    expect(run(c, '', t)).toBe('10');
  });

  test('local with the same name as a global hides it', () => {
    const c = 'int x = 1; int f() { int x = 5; return x; }\nprintf("%d%d", f(), x);';
    expect(run(c, '', t)).toBe('51');
  });

  test('char parameters and return values', () => {
    const c = "char up(char c) { return c - 32; }\nprintf(\"%c\", up('q'));";
    expect(run(c, '', t)).toBe('Q');
  });

  test('locals keep their values across a loop and ++', () => {
    const c = 'int count(int n) { int c = 0; while (n > 0) { c++; n = n / 10; } return c; }\nprintf("%d", count(12345));';
    expect(run(c, '', t)).toBe('5');
  });

  test('int main() is the program body', () => {
    expect(run('#include <stdio.h>\nint main() {\n  printf("ok");\n  return 0;\n}', '', t)).toBe('ok');
  });

  test('main with globals and helper functions', () => {
    const c = 'int g = 2;\nint dbl(int v) { return v * 2; }\nint main() { printf("%d", dbl(g)); return 0; }';
    expect(run(c, '', t)).toBe('4');
  });

  test('names that clash with assembler words', () => {
    const c = 'int loop = 1, name = 2, ax = 3, end = 4; int Sum = 5, sum = 6;\nprintf("%d%d%d%d%d%d", loop, name, ax, end, Sum, sum);';
    expect(run(c, '', t)).toBe('123456');
    const asm = asmOf(c, t);
    expect(asm).toContain('loop_v');
    expect(asm).toContain('sum_v');
  });

  test('common short names like c, i, n stay as they are', () => {
    const asm = asmOf("char c = 'x'; int i = 1, n = 2; printf(\"%c%d%d\", c, i, n);", t);
    expect(asm).toMatch(/^c\s+db 'x'$/m);
    expect(asm).toMatch(/^i\s+dw 1$/m);
    expect(run("char c = 'x'; printf(\"%c\", c);", '', t)).toBe('x');
  });

  test('function named like an assembler word', () => {
    expect(run('int add(int a, int b) { return a + b; }\nprintf("%d", add(2, 3));', '', t)).toBe('5');
  });
});

describe('function output shape and errors', () => {
  test('functions become procs with a BP frame', () => {
    const asm = asmOf('int sq(int n) { return n * n; }\nprintf("%d", sq(3));');
    expect(asm).toContain('sq proc');
    expect(asm).toContain('sq endp');
    expect(asm).toContain('mov ax, [bp+4]');
    expect(asm).toMatch(/call sq\n\s+add sp, 2/);
  });

  test('calling an undefined function', () => {
    expect(errorOf('foo();')).toBe("Line 1: function 'foo' is not defined");
  });

  test('wrong number of arguments', () => {
    expect(errorOf('int f(int a) { return a; }\nf(1, 2);')).toBe('Line 2: f takes 1 value but got 2');
  });

  test('printf with too few values', () => {
    expect(errorOf('printf("%d");')).toBe('Line 1: printf needs 1 value for its format but got 0');
  });

  test('using a void function as a value', () => {
    expect(errorOf('void f() { }\nint x = f();')).toBe("Line 2: f does not return a value");
  });

  test('arrays inside functions', () => {
    expect(errorOf('void f() {\n int a[3];\n}')).toBe(
      'Line 2: arrays inside functions are not supported (declare them at the top)',
    );
  });

  test('break outside a loop', () => {
    expect(errorOf('break;')).toBe("Line 1: 'break' can only be used inside a loop");
  });
});
