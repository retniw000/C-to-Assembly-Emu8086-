// Auto-correct, constant folding, automatic print lines, and the self-check / Run panel logic.
import { describe, expect, test } from 'vitest';
import { CHECK_INPUT, convert, runProgram } from '../src/check';
import { compile } from '../src/compiler';
import { closest } from '../src/compiler/autofix';
import { runAsm } from '../src/emulator/emu8086';
import { APP } from './helpers';

const app = (c: string, extra = {}) => compile(c, { template: 'com', ...APP, autoPrint: true, ...extra });
const ok = (c: string, extra = {}) => {
  const r = app(c, extra);
  if (!r.ok) throw new Error(r.error.message);
  return r;
};
const messages = (c: string) => ok(c).fixes.map((f) => `L${f.line} ${f.message}`);
const output = (c: string, input = '') => runAsm(ok(c).asm, input).output;
const code = (asm: string) =>
  asm
    .split('\n')
    .filter((l) => /^\s+\S/.test(l))
    .map((l) => l.trim());

describe('auto-correct', () => {
  test('a program full of mistakes converts and runs', () => {
    const bad = `#include <stdio.h>
#include <conio.h>
Int main() {
    int num, i
    int total = 0;
    clrscr();
    prinft("Enter a number: ");
    scanf("%d", num);
    for (i = 1; i <= num; i++ {
        totl = total + i;
    }
    printf("Total = %d\\n, total);
    getch();
    return 0;
`;
    expect(messages(bad)).toEqual([
      'L3 Int → int',
      "L4 added missing ';'",
      'L6 removed clrscr() (not needed in emu8086)',
      'L7 prinft → printf',
      'L8 added missing & before num',
      "L9 added missing ')'",
      'L10 totl → total',
      'L12 added missing closing "',
      "L14 added missing '}' at the end",
    ]);
    expect(output(bad, '10\rx')).toBe('Enter a number: 10\r\nTotal = 55\r\n');
  });

  test('missing semicolons on several lines', () => {
    expect(output('int a = 2\nint b = 3\nprintf("%d", a * b)')).toBe('6');
  });

  test('misspelled library calls, any case', () => {
    expect(output('Printf("a"); pritnf("b"); print("c"); putcahr(\'d\');')).toBe('abcd');
  });

  test('calls written without brackets get them', () => {
    const c = 'int a = 4, b = 6, c;\nc = a - b;\nprintf "%d", c\nputs "done"\nputchar 65;';
    expect(messages(c)).toEqual([
      'L3 added brackets: printf(...)',
      "L3 added missing ';'",
      'L4 added brackets: puts(...)',
      "L4 added missing ';'",
      'L5 added brackets: putchar(...)',
    ]);
    expect(output(c)).toBe('-2done\r\nA');
  });

  test('a function name is never declared as a variable', () => {
    const r = ok('int c = 5;\n putchar c');
    expect(r.fixes.map((f) => f.message)).not.toContain('declared missing variable: int putchar;');
    expect(r.printed).toEqual([]);
  });

  test('a variable that was never declared becomes an int', () => {
    const r = ok('x = 4; printf("%d", x * 2);');
    expect(r.fixes.map((f) => f.message)).toEqual(['declared missing variable: int x;']);
    expect(runAsm(r.asm).output).toBe('8');
  });

  test('missing ] and missing closing quote without variables', () => {
    expect(output('int a[3]; a[1] = 5; printf("%d\\n", a[1); printf("done);')).toBe('5\r\ndone');
  });

  test('a mistake it cannot fix is still reported', () => {
    const r = app('int a = 5 +;');
    expect(r.ok).toBe(false);
  });

  test('without auto-correct the error stays', () => {
    const r = compile('int a = 2\nprintf("%d", a);', { template: 'com' });
    expect(r.ok).toBe(false);
  });

  test('closest name: one clear winner only', () => {
    expect(closest('prinft', ['printf', 'scanf'])).toBe('printf');
    expect(closest('xyz', ['printf'])).toBeNull();
    expect(closest('gets', ['gets'])).toBeNull();
  });
});

describe('fewer instructions (folding)', () => {
  test('8 / 4 and 8 * 4 are worked out ahead', () => {
    expect(code(ok('int c = 8 / 4;\nint d = 8 * 4;', { autoPrint: false }).asm)).toEqual([
      'mov cx, 0002H',
      'mov dx, 0020H',
      'ret',
    ]);
  });

  test('same 16-bit signed results as the 8086', () => {
    const c = 'printf("%d %d %d %d %d", -7 / 2, -7 % 2, 300 * 300, 32767 + 1, 10 - 3 * 4);';
    expect(output(c)).toBe('-3 -1 24464 -32768 -2');
  });

  test('x + 0, x * 1 and total = total + i', () => {
    const asm = ok('int x, t = 0; scanf("%d", &x); t = t + x * 1 + 0; printf("%d", t);').asm;
    expect(asm).toMatch(/add dx, cx/);
    expect(asm).not.toMatch(/0001H/);
  });

  test('division by zero is left for the program', () => {
    expect(ok('int a = 5 / 0;', { autoPrint: false }).asm).toMatch(/idiv bx/);
  });
});

describe('automatic output', () => {
  test('prints each variable when the code prints nothing', () => {
    const r = ok('int c = 8 / 4;\nchar k = \'A\';\nint arr[3];');
    expect(r.printed).toEqual(['c', 'k']);
    expect(runAsm(r.asm).output).toBe('c = 2\r\nk = A\r\n');
  });

  test('prints before a final return 0;', () => {
    expect(output('int main() { int a = 3; return 0; }')).toBe('a = 3\r\n');
  });

  test('adds nothing when the code prints', () => {
    const r = ok('int a = 1; printf("%d", a);');
    expect(r.printed).toEqual([]);
  });
});

describe('self-check and Run panel', () => {
  test('run states', () => {
    expect(runProgram(ok('int a = 1;').asm, '').status).toBe('done');
    expect(runProgram(ok('int a; scanf("%d", &a);').asm, '').status).toBe('input');
    expect(runProgram(ok('while (1) { }').asm, '', 10_000).status).toBe('loop');
    expect(runProgram('org 100h\n    frob ax\n', '').status).toBe('error');
  });

  test('convert keeps the short version when it matches the plain one', () => {
    const out = convert('int a, b; scanf("%d", &a); scanf("%d", &b); printf("%d", a + b);', { template: 'com', ...APP }, '2\r3\r');
    expect(out.fallback).toBeUndefined();
    expect(out.result.ok && out.result.asm).toMatch(/scan_num/);
    expect(out.run?.screen).toBe('2\n3\n5');
    expect(out.run?.status).toBe('done');
  });

  test('the self-check types sample keys when the input box is empty', () => {
    const out = convert('int a; scanf("%d", &a); printf("%d", a);', { template: 'com', ...APP }, '');
    expect(out.fallback).toBeUndefined();
    expect(out.run?.status).toBe('input');
    expect(CHECK_INPUT.startsWith('5\r')).toBe(true);
  });
});
