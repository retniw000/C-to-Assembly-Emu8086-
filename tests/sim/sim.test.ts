import { describe, expect, test } from 'vitest';
import { runAsm } from './sim';

describe('8086 simulator', () => {
  test('COM program prints a $-terminated string with ah=09h', () => {
    const asm = `
org 100h
jmp start
msg db 'Hi$'
start:
    lea dx, msg
    mov ah, 9
    int 21h
    ret
`;
    expect(runAsm(asm).output).toBe('Hi');
  });

  test('EXE program sets DS and prints a char with ah=02h', () => {
    const asm = `
.model small
.stack 100h
.data
x dw 0
.code
main proc
    mov ax, @data
    mov ds, ax
    mov dl, 'A'
    mov ah, 2
    int 21h
    mov ah, 4Ch
    int 21h
main endp
end main
`;
    expect(runAsm(asm).output).toBe('A');
  });

  test('loop sums 1..10 and prints 55 digit by digit', () => {
    const asm = `
org 100h
jmp start
total dw 0
i dw 1
start:
top:
    mov ax, total
    add ax, i
    mov total, ax
    inc i
    mov ax, i
    cmp ax, 10
    jle top
    mov ax, total
    mov bx, 10
    xor dx, dx
    div bx
    push dx
    add al, 30h
    mov dl, al
    mov ah, 2
    int 21h
    pop dx
    add dl, 30h
    mov ah, 2
    int 21h
    ret
`;
    expect(runAsm(asm).output).toBe('55');
  });

  test('call with BP frame reads the argument', () => {
    const asm = `
org 100h
jmp start
r dw ?
start:
    mov ax, 7
    push ax
    call twice
    add sp, 2
    mov r, ax
    mov dl, byte ptr r
    add dl, 30h
    mov ah, 2
    int 21h
    ret
twice proc
    push bp
    mov bp, sp
    mov ax, [bp+4]
    shl ax, 1
    sub ax, 7
    mov sp, bp
    pop bp
    ret
twice endp
`;
    expect(runAsm(asm).output).toBe('7');
  });

  test('ah=01h reads from input and echoes it', () => {
    const asm = `
org 100h
start:
    mov ah, 1
    int 21h
    mov ah, 1
    int 21h
    ret
`;
    expect(runAsm(asm, '7\r').output).toBe('7\r');
  });

  test('imul/idiv/cwd handle negatives with C truncation', () => {
    const asm = `
org 100h
jmp start
q dw ?
r dw ?
start:
    mov ax, -7
    cwd
    mov bx, 2
    idiv bx
    mov q, ax
    mov r, dx
    ret
`;
    const res = runAsm(asm);
    expect(res.word('q')).toBe(-3);
    expect(res.word('r')).toBe(-1);
  });

  test('indexed word array access with bx', () => {
    const asm = `
org 100h
jmp start
arr dw 4, 5, 6
s dw 0
start:
    mov bx, 2
    shl bx, 1
    mov ax, arr[bx]
    mov s, ax
    ret
`;
    expect(runAsm(asm).word('s')).toBe(6);
  });

  test('throws on an unknown instruction', () => {
    expect(() => runAsm('org 100h\n    frob ax\n    ret\n')).toThrow(/frob/);
  });
});
