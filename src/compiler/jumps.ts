// 8086 conditional jumps only reach -128..+127 bytes. When a target may be
// further away, rewrite `jXX L` as `jNOT skipN` / `jmp L` / `skipN:`.

const INVERSE: Record<string, string> = {
  je: 'jne', jne: 'je', jz: 'jnz', jnz: 'jz',
  jl: 'jge', jge: 'jl', jg: 'jle', jle: 'jg',
  jb: 'jae', jae: 'jb', ja: 'jbe', jbe: 'ja',
  jc: 'jnc', jnc: 'jc', js: 'jns', jns: 'js',
};

const MAX_INSTR_BYTES = 6; // longest 8086 instruction the generator emits

/** Upper bound on the bytes one line becomes. emu8086.inc macros expand to several instructions. */
function lineBytes(l: string): number {
  const m = l.match(/^\s+(print|printn|putc)\b\s*(.*)$/i);
  if (!m) return MAX_INSTR_BYTES;
  if (m[1].toLowerCase() === 'putc') return 10; // push ax / mov al / mov ah / int 10h / pop ax
  return 30 + m[2].length; // string stored inline plus the print loop
}
const SHORT_RANGE = 120; // stay a little inside 127 to be safe

const isLabel = (l: string) => /^[A-Za-z_][\w]*:\s*$/.test(l);
const isInstr = (l: string) => /^\s+\S/.test(l) && !/^\s+;/.test(l);

export function fixLongJumps(input: string[]): string[] {
  let lines = input.slice();
  let skip = 0;
  for (let changed = true; changed; ) {
    changed = false;
    const labelAt = new Map<string, number>();
    lines.forEach((l, i) => {
      if (isLabel(l)) labelAt.set(l.trim().slice(0, -1).toLowerCase(), i);
    });
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^(\s+)(j[a-z]+)\s+([A-Za-z_]\w*)\s*$/);
      if (!m || !(m[2] in INVERSE)) continue;
      const target = labelAt.get(m[3].toLowerCase());
      if (target === undefined) continue;
      const [from, to] = target > i ? [i + 1, target] : [target + 1, i + 1];
      let count = 0;
      for (let k = from; k < to; k++) if (isInstr(lines[k])) count += lineBytes(lines[k]);
      if (count <= SHORT_RANGE) continue;
      const name = `skip${++skip}`;
      lines = [
        ...lines.slice(0, i),
        `${m[1]}${INVERSE[m[2]]} ${name}`,
        `${m[1]}jmp ${m[3]}`,
        `${name}:`,
        ...lines.slice(i + 1),
      ];
      changed = true;
      break;
    }
  }
  return lines;
}
