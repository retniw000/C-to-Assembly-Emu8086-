// Register mode: plain variables live in CX, DX, SI, DI (behaviour in every mode is covered by run()).
import { describe, expect, test } from 'vitest';
import { asmOf, run, runOne } from './helpers';

const code = (asm: string) =>
  asm
    .split('\n')
    .filter((l) => /^\s+\S/.test(l))
    .map((l) => l.trim());

describe('register mode', () => {
  test('8 / 4 and 8 * 4 come out as short as written by hand', () => {
    const asm = asmOf('int c = 8 / 4;\nint d = 8 * 4;', 'com', true, true);
    expect(asm).not.toMatch(/include|dw|db/);
    expect(code(asm)).toEqual([
      'mov ax, 0008H',
      'mov bx, 0004H',
      'cwd',
      'idiv bx',
      'mov cx, ax',
      'mov ax, 0008H',
      'mov bx, 0004H',
      'mul bx',
      'mov dx, ax',
      'ret',
    ]);
  });

  test('constants go straight into the register', () => {
    expect(code(asmOf('int a = 5; int b = a; b += 3; b++;', 'com', true, true))).toEqual([
      'mov cx, 0005H',
      'mov dx, cx',
      'add dx, 0003H',
      'inc dx',
      'ret',
    ]);
  });

  test('a variable in DX survives a division', () => {
    const c = 'int a = 7; int d = 5; int q = a / 2; int r = a % 2; printf("%d %d %d", q, r, d);';
    expect(asmOf(c, 'com', true, true)).toMatch(/push dx\n\s+cwd\n\s+idiv bx\n\s+pop dx/);
    expect(run(c)).toBe('3 1 5');
  });

  test('a variable read before it is set starts at 0', () => {
    const c = 'int s; int i; for (i = 1; i <= 3; i++) s += i; printf("%d", s);';
    expect(code(asmOf(c, 'com', true, true))[0]).toBe('mov cx, 0000H');
    expect(run(c)).toBe('6');
  });

  test('scanf into a register', () => {
    const c = 'int a, b; scanf("%d", &a); scanf("%d", &b); printf("%d", a - b);';
    const asm = asmOf(c, 'com', true, true);
    expect(asm).not.toMatch(/0000H/); // both are read before use
    expect(code(asm).slice(0, 7)).toEqual([
      'call scan_num', // a is CX already
      'putc 0Dh',
      'putc 0Ah',
      'push cx', // keep a while SCAN_NUM uses CX for b
      'call scan_num',
      'mov dx, cx',
      'pop cx',
    ]);
    expect(run(c, '10\r3\r')).toBe('10\r\n3\r\n7');
  });

  test('the fifth variable and arrays stay in memory', () => {
    const asm = asmOf('int a=1,b=2,c=3,d=4,e=5; int arr[3]; printf("%d", a+b+c+d+e);', 'com', true, true);
    expect(asm).toMatch(/^e\s+dw 5$/m);
    expect(asm).toMatch(/^arr dw 3 dup\(0\)$/m);
    expect(asm).not.toMatch(/^[abcd]\s+dw/m);
  });

  test('globals used inside functions stay in memory; registers are saved around calls', () => {
    const c = `int total = 1;
int add(int x) { total = total + x; return total; }
int a = 5, b = 2;
int r = add(a);
printf("%d %d %d %d", total, a, b, r);`;
    const asm = asmOf(c, 'com', true, true);
    expect(asm).toMatch(/^total dw 1$/m);
    expect(asm).toMatch(/push cx\n\s+push dx\n[\s\S]*call add_v\n[\s\S]*pop dx\n\s+pop cx/);
    expect(run(c)).toBe('6 5 2 6');
  });

  test('works without emu8086.inc too', () => {
    const c = 'int a = 12, b = 5; printf("%d / %d = %d r %d\\n", a, b, a / b, a % b);';
    expect(runOne(c, '', 'exe', false, true)).toBe('12 / 5 = 2 r 2\r\n');
  });
});
