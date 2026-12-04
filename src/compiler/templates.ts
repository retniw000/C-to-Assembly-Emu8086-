export type Template = 'com' | 'exe';

export interface Parts {
  data: string[];
  code: string[];
  procs: string[];
  usesProgEnd: boolean;
  lib: boolean; // include 'emu8086.inc'
  defines: string[]; // DEFINE_... lines for the emu8086.inc procedures used
}

export function wrap(p: Parts, template: Template): string {
  const out: string[] = [];
  const blank = () => out.push('');
  const procs = () => {
    for (const proc of p.procs) {
      blank();
      out.push(proc);
    }
  };

  const defines = () => {
    if (!p.defines.length) return;
    blank();
    out.push(...p.defines);
  };
  if (p.lib) out.push("include 'emu8086.inc'", '');

  if (template === 'com') {
    out.push('org 100h');
    blank();
    if (p.data.length) {
      out.push('    jmp start');
      blank();
      out.push(...p.data);
      blank();
      out.push('start:');
    }
    out.push(...p.code);
    if (p.usesProgEnd) out.push('prog_end:');
    out.push('    ret');
    procs();
    if (p.lib) {
      defines();
      blank();
      out.push('end');
    }
  } else {
    out.push('.model small', '.stack 100h');
    blank();
    out.push('.data');
    out.push(...p.data);
    blank();
    out.push('.code');
    out.push('main proc');
    out.push('    mov ax, @data', '    mov ds, ax');
    if (p.code.length) blank();
    out.push(...p.code);
    if (p.usesProgEnd) out.push('prog_end:');
    if (p.code.length) blank();
    out.push('    mov ah, 4Ch', '    int 21h');
    out.push('main endp');
    procs();
    defines();
    blank();
    out.push('end main');
  }
  return out.join('\n') + '\n';
}
