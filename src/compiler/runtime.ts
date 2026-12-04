// Helper routines added to the output only when the program uses them.

export type Helper = 'print_num' | 'read_num' | 'read_char' | 'print_str' | 'read_str';

const HELPERS: Record<Helper, string> = {
  // prints AX as a signed decimal number
  print_num: `print_num proc
    cmp ax, 0
    jge pn_pos
    push ax
    mov dl, '-'
    mov ah, 2
    int 21h
    pop ax
    neg ax
pn_pos:
    mov bx, 10
    xor cx, cx
pn_div:
    xor dx, dx
    div bx
    push dx
    inc cx
    cmp ax, 0
    jne pn_div
pn_out:
    pop dx
    add dl, '0'
    mov ah, 2
    int 21h
    loop pn_out
    ret
print_num endp`,

  // reads a signed decimal number into AX; ends at Enter, or at a space after digits
  read_num: `read_num proc
    xor bx, bx
    xor cx, cx
rn_next:
    mov ah, 1
    int 21h
    cmp al, 0Dh
    je rn_enter
    cmp al, ' '
    je rn_space
    cmp al, '-'
    jne rn_digit
    mov cl, 1
    jmp rn_next
rn_space:
    cmp ch, 1
    je rn_done
    jmp rn_next
rn_digit:
    cmp al, '0'
    jb rn_next
    cmp al, '9'
    ja rn_next
    mov ch, 1
    sub al, '0'
    mov ah, 0
    push ax
    mov ax, bx
    mov dx, 10
    mul dx
    pop dx
    add ax, dx
    mov bx, ax
    jmp rn_next
rn_enter:
    mov dl, 0Ah
    mov ah, 2
    int 21h
rn_done:
    mov ax, bx
    cmp cl, 1
    jne rn_ret
    neg ax
rn_ret:
    ret
read_num endp`,

  // reads one key into AX; Enter becomes 0Ah ('\n') and moves to a new line
  read_char: `read_char proc
    mov ah, 1
    int 21h
    mov ah, 0
    cmp al, 0Dh
    jne rc_done
    mov dl, 0Ah
    mov ah, 2
    int 21h
    mov ax, 0Ah
rc_done:
    ret
read_char endp`,

  // prints the 0-terminated string at SI
  print_str: `print_str proc
ps_next:
    mov dl, [si]
    cmp dl, 0
    je ps_done
    mov ah, 2
    int 21h
    inc si
    jmp ps_next
ps_done:
    ret
print_str endp`,

  // reads text into DI, at most CX chars, then adds 0.
  // BL = 1: stop at a space (scanf %s); BL = 0: stop only at Enter (whole line)
  read_str: `read_str proc
    mov si, di
rs_next:
    mov ah, 1
    int 21h
    cmp al, 0Dh
    je rs_enter
    cmp bl, 1
    jne rs_store
    cmp al, ' '
    jne rs_store
    cmp di, si
    je rs_next
    jmp rs_done
rs_store:
    cmp cx, 0
    je rs_next
    mov [di], al
    inc di
    dec cx
    jmp rs_next
rs_enter:
    mov dl, 0Ah
    mov ah, 2
    int 21h
rs_done:
    mov byte ptr [di], 0
    ret
read_str endp`,
};

export const HELPER_ORDER: Helper[] = ['print_num', 'read_num', 'read_char', 'print_str', 'read_str'];

export function helperText(h: Helper): string {
  return HELPERS[h];
}
