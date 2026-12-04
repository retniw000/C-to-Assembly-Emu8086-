import { describe, expect, test } from 'vitest';
import { asmOf, errorOf, run, runOne, TEMPLATES } from './helpers';

describe.each(TEMPLATES)('arrays, chars and strings (%s)', (t) => {
  test('int array with initialiser list', () => {
    const c = 'int a[5] = {1,2,3,4,5}; int i, s = 0; for (i = 0; i < 5; i++) s += a[i]; printf("%d", s);';
    expect(run(c, '', t)).toBe('15');
  });

  test('array write and read with an expression index', () => {
    const c = 'int a[10]; int i; for (i = 0; i < 5; i++) a[i * 2] = i + 1; printf("%d%d%d", a[0], a[4], a[8]);';
    expect(run(c, '', t)).toBe('135');
  });

  test('array elements with ++ and +=', () => {
    expect(run('int a[3] = {5}; a[0]++; a[1] += 4; ++a[2]; printf("%d %d %d", a[0], a[1], a[2]);', '', t)).toBe('6 4 1');
  });

  test('char arrays print with %s and can be indexed', () => {
    expect(run('char s[10] = "abc"; printf("%s!", s); s[0] = \'X\'; printf("%s", s);', '', t)).toBe('abc!Xbc');
  });

  test('char arithmetic', () => {
    expect(run("char c = 'A'; c++; printf(\"%c\", c); c = c + 2; printf(\"%c\", c);", '', t)).toBe('BD');
  });

  test('char array loop until the 0 end marker', () => {
    const c = 'char s[20] = "hello"; int i = 0, n = 0; while (s[i] != 0) { n++; i++; } printf("%d", n);';
    expect(run(c, '', t)).toBe('5');
  });

  test('puts prints a line', () => {
    expect(run('char s[10] = "hi"; puts(s); puts("there");', '', t)).toBe('hi\r\nthere\r\n');
  });

  test('putchar of a newline moves to a new line', () => {
    expect(run("putchar('a'); putchar('\\n'); putchar(66);", '', t)).toBe('a\r\nB');
  });
});

describe.each(TEMPLATES)('input (%s)', (t) => {
  test('scanf %d reads a signed number', () => {
    expect(run('int x; scanf("%d", &x); printf("%d", x * 2);', '-21\r', t)).toBe('-21\r\n-42');
  });

  test('scanf with two numbers', () => {
    expect(run('int a, b; scanf("%d %d", &a, &b); printf("%d", a + b);', '3\r4\r', t)).toBe('3\r\n4\r\n7');
  });

  test('scanf %s reads one word', () => {
    expect(run('char n[10]; scanf("%s", n); printf("Hi %s", n);', 'Ana\r', t)).toBe('Ana\r\nHi Ana');
  });

  test('scanf %s stops at a space', () => {
    expect(run('char n[20]; scanf("%s", n); printf("[%s]", n);', 'Juan Cruz\r', t)).toBe('Juan [Juan]');
  });

  test('scanf %c and getchar/putchar', () => {
    expect(run('char c; scanf("%c", &c); putchar(c);', 'z', t)).toBe('zz');
    expect(run('char c; c = getchar(); putchar(c); putchar(c + 1);', 'a', t)).toBe('aab');
  });

  test("getchar returns '\\n' for Enter, like C", () => {
    const c = "char c; int n = 0; while ((c = getchar()) != '\\n') n++; printf(\"%d\", n);";
    expect(run(c, 'abc\r', t)).toBe('abc\r\n3');
  });

  test('gets reads a full line with spaces', () => {
    const c = 'char n[30]; gets(n); printf("Hi %s", n);';
    expect(run(c, 'Juan Dela Cruz\r', t)).toBe('Juan Dela Cruz\r\nHi Juan Dela Cruz');
  });

  test('fgets reads a full line with spaces', () => {
    const c = 'char n[30]; fgets(n, 30, stdin); printf("Hi %s", n);';
    expect(run(c, 'Juan Dela Cruz\r', t)).toBe('Juan Dela Cruz\r\nHi Juan Dela Cruz');
  });

  test('scanf %[^\\n] reads a full line with spaces', () => {
    const c = 'char n[30]; scanf("%[^\\n]", n); printf("Hi %s", n);';
    expect(run(c, 'Juan Dela Cruz\r', t)).toBe('Juan Dela Cruz\r\nHi Juan Dela Cruz');
  });

  test('input never overflows the array', () => {
    const c = 'char n[4]; int after = 7; gets(n); puts(n); printf("%d", after);';
    expect(runOne(c, 'abcdef\r', t, false)).toBe('abcdef\r\nabc\r\n7');
    // emu8086.inc GET_STRING stops echoing once the buffer is full
    expect(runOne(c, 'abcdef\r', t, true)).toBe('abc\r\nabc\r\n7');
  });

  test('fgets uses the smaller of n and the array size', () => {
    const c = 'char n[10]; fgets(n, 3, stdin); puts(n);';
    expect(runOne(c, 'abcdef\r', t, false)).toBe('abcdef\r\nab\r\n');
    expect(runOne(c, 'abcdef\r', t, true)).toBe('ab\r\nab\r\n');
  });
});

describe('array output shape and errors', () => {
  test('data declarations', () => {
    const asm = asmOf('int a[3] = {1,2}; int b[4]; char s[6] = "hi"; char t[3];');
    expect(asm).toMatch(/a dw 1, 2, 0/);
    expect(asm).toMatch(/b dw 4 dup\(0\)/);
    expect(asm).toMatch(/s db 'hi', 0, 3 dup\(0\)/);
    expect(asm).toMatch(/t db 3 dup\(0\)/);
  });

  test('indexing a non-array', () => {
    expect(errorOf('int x; x[0] = 1;')).toBe("Line 1: 'x' is not an array");
  });

  test('%s needs a char array', () => {
    expect(errorOf('int x; printf("%s", x);')).toBe("Line 1: %s needs a char array, e.g. char name[20]");
  });

  test('scanf %d needs &', () => {
    expect(errorOf('int x; scanf("%d", x);')).toBe("Line 1: scanf needs '&' before x, e.g. &x");
  });
});
