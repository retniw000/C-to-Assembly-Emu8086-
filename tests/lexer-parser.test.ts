import { describe, expect, test } from 'vitest';
import { tokenize } from '../src/compiler/tokens';
import { parse } from '../src/compiler/parser';
import { CompileError } from '../src/compiler/errors';

const P = (src: string) => parse(tokenize(src));

function errorOf(src: string): string {
  try {
    P(src);
  } catch (e) {
    if (e instanceof CompileError) return e.message;
    throw e;
  }
  throw new Error('expected a CompileError');
}

describe('tokenize', () => {
  test('drops comments and decodes char literals', () => {
    const toks = tokenize("int x = 'A'; // c");
    expect(toks.map((t) => t.value)).toEqual(['int', 'x', '=', 'A', ';', '']);
    expect(toks[3].kind).toBe('char');
    expect(toks.at(-1)!.kind).toBe('eof');
  });

  test('#include lines produce no tokens', () => {
    expect(tokenize('#include <stdio.h>\n').map((t) => t.kind)).toEqual(['eof']);
  });

  test('decodes string escapes and tracks lines', () => {
    const toks = tokenize('\n printf("a\\n\\t\\"b");');
    const s = toks.find((t) => t.kind === 'string')!;
    expect(s.value).toBe('a\n\t"b');
    expect(s.line).toBe(2);
  });

  test('block comments are skipped', () => {
    expect(tokenize('/* x\n y */ int').map((t) => t.value)).toEqual(['int', '']);
  });
});

describe('parse', () => {
  test('respects * over + precedence', () => {
    const prog = P('a = b + c * 2;');
    const st = prog.body[0];
    expect(st.kind).toBe('expr');
    if (st.kind !== 'expr' || st.expr.kind !== 'assign') throw new Error('shape');
    const v = st.expr.value;
    expect(v.kind).toBe('binary');
    if (v.kind !== 'binary') throw new Error('shape');
    expect(v.op).toBe('+');
    expect(v.right.kind === 'binary' && v.right.op).toBe('*');
  });

  test('main body becomes the program body', () => {
    const prog = P('int main() { int x; }');
    expect(prog.functions).toHaveLength(0);
    expect(prog.body).toHaveLength(1);
    expect(prog.body[0].kind).toBe('decl');
  });

  test('function definitions and top-level statements', () => {
    const prog = P('int sq(int n) { return n*n; } x = sq(3);');
    expect(prog.functions.map((f) => f.name)).toEqual(['sq']);
    expect(prog.functions[0].params).toEqual([{ name: 'n', type: 'int' }]);
    expect(prog.body).toHaveLength(1);
  });

  test('declaration lists, arrays and initialisers', () => {
    const prog = P('int a = 1, b; int arr[3] = {1,2,3}; char s[10] = "hi";');
    expect(prog.body.map((s) => s.kind === 'decl' && s.name)).toEqual(['a', 'b', 'arr', 's']);
    const arr = prog.body[2];
    expect(arr.kind === 'decl' && arr.size).toBe(3);
  });

  test('control flow statements parse', () => {
    const prog = P(
      'for (i = 0; i < 3; i++) { if (i == 1) continue; else break; } while (x) x--; do { x++; } while (x < 5);',
    );
    expect(prog.body.map((s) => s.kind)).toEqual(['for', 'while', 'doWhile']);
  });

  test('else-if chains nest', () => {
    const prog = P('if (a) x = 1; else if (b) x = 2; else x = 3;');
    const s = prog.body[0];
    expect(s.kind === 'if' && s.else?.kind).toBe('if');
  });

  test('unsupported types report the line', () => {
    expect(errorOf('float f;')).toBe('Line 1: float is not supported');
    expect(errorOf('\nstruct s;')).toBe('Line 2: struct is not supported');
  });

  test('pointers are rejected', () => {
    expect(errorOf('int *p;')).toBe('Line 1: pointers are not supported');
  });

  test('missing semicolon names the line', () => {
    expect(errorOf('x = 1\ny = 2;')).toBe("Line 1: expected ';'");
  });

  test('array without a size is rejected', () => {
    expect(errorOf('int a[];')).toMatch(/^Line 1: /);
  });
});
