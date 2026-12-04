import { describe, expect, test } from 'vitest';
import { fixLongJumps } from '../src/compiler/jumps';
import { asmOf, run, TEMPLATES } from './helpers';

describe.each(TEMPLATES)('control flow (%s)', (t) => {
  test('if / else if / else picks the middle branch', () => {
    const c = `int x = 5;
if (x < 3) printf("small");
else if (x < 10) printf("medium");
else printf("big");`;
    expect(run(c, '', t)).toBe('medium');
  });

  test('if without else, true and false', () => {
    expect(run('int x = 1; if (x == 1) printf("a"); if (x != 1) printf("b");', '', t)).toBe('a');
  });

  test('for loop', () => {
    expect(run('int i; for (i = 1; i <= 5; i++) printf("%d", i);', '', t)).toBe('12345');
  });

  test('for loop declaring its counter', () => {
    expect(run('for (int i = 3; i > 0; i--) printf("%d", i);', '', t)).toBe('321');
  });

  test('while with break and continue', () => {
    const c = `int i = 0;
while (i < 6) {
  i++;
  if (i == 2) continue;
  if (i == 5) break;
  printf("%d", i);
}`;
    expect(run(c, '', t)).toBe('134');
  });

  test('continue in a for loop still runs the step', () => {
    expect(run('int i; for (i = 0; i < 5; i++) { if (i % 2 == 0) continue; printf("%d", i); }', '', t)).toBe('13');
  });

  test('do-while runs at least once', () => {
    expect(run('do { printf("x"); } while (0);', '', t)).toBe('x');
  });

  test('do-while with continue', () => {
    expect(run('int i = 0; do { i++; if (i == 2) continue; printf("%d", i); } while (i < 4);', '', t)).toBe('134');
  });

  test('nested loops', () => {
    const c = 'int i, j; for (i = 1; i <= 3; i++) { for (j = 1; j <= i; j++) printf("*"); printf("\\n"); }';
    expect(run(c, '', t)).toBe('*\r\n**\r\n***\r\n');
  });

  test('&& and || with short-circuit', () => {
    const c = `int a = 3, b = 0;
if (a > 1 && b == 0) printf("y");
if (b != 0 || a < 1) printf("n");
if (b != 0 && 10 / b > 1) printf("z");
if (a == 3 || 10 / b > 1) printf("w");`;
    expect(run(c, '', t)).toBe('yw');
  });

  test('! and plain values as conditions', () => {
    expect(run('int z = 0, k = 7; if (!z) printf("a"); if (k) printf("b"); if (!(k > 5)) printf("c");', '', t)).toBe('ab');
  });

  test('comparisons and logic as values', () => {
    expect(run('int t = (3 < 5) + (5 < 3) + !0; printf("%d", t);', '', t)).toBe('2');
    expect(run('int a = 2; int v = (a > 1 && a < 3) * 10 + (a == 5 || a == 2); printf("%d", v);', '', t)).toBe('11');
  });

  test('negative comparisons are signed', () => {
    expect(run('int a = -5; if (a < 2) printf("ok");', '', t)).toBe('ok');
  });

  test('top-level return ends the program', () => {
    expect(run('printf("a"); return 0; printf("b");', '', t)).toBe('a');
  });

  test('long if body still works and uses a skip label', () => {
    const body = Array.from({ length: 40 }, (_, i) => `y = y + ${i};`).join('\n');
    const c = `int x = 1, y = 0;\nif (x == 1) {\n${body}\n}\nprintf("%d", y);`;
    expect(run(c, '', t)).toBe('780');
    expect(asmOf(c, t)).toMatch(/skip\d+:/);
  });

  test('long while body still works', () => {
    const body = Array.from({ length: 40 }, () => 's = s + 1;').join('\n');
    const c = `int i = 0, s = 0;\nwhile (i < 3) {\n${body}\ni++;\n}\nprintf("%d", s);`;
    expect(run(c, '', t)).toBe('120');
  });

  test('short if has no skip label', () => {
    expect(asmOf('int x = 1; if (x == 1) x = 2;', t)).not.toMatch(/skip\d+/);
  });
});

describe('fixLongJumps', () => {
  test('leaves a near jump alone', () => {
    const lines = ['    jne L1', '    inc ax', '    inc ax', '    inc ax', 'L1:'];
    expect(fixLongJumps(lines)).toEqual(lines);
  });

  test('rewrites a far forward jump', () => {
    const lines = ['    jne L1', ...Array(30).fill('    inc ax'), 'L1:'];
    const out = fixLongJumps(lines);
    expect(out.slice(0, 3)).toEqual(['    je skip1', '    jmp L1', 'skip1:']);
    expect(out).toHaveLength(lines.length + 2);
  });

  test('rewrites a far backward jump', () => {
    const lines = ['L1:', ...Array(30).fill('    inc ax'), '    jl L1'];
    const out = fixLongJumps(lines);
    expect(out.slice(-3)).toEqual(['    jge skip1', '    jmp L1', 'skip1:']);
  });
});
