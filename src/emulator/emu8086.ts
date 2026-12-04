// A small 8086 simulator that executes MASM/emu8086-style assembly *text*.
// The app uses it to run the generated program (self-check and Run panel); the tests use it
// to check behaviour. It does not encode machine code, so it cannot check jump ranges or
// emu8086's own parser.

export interface RunResult {
  output: string;
  steps: number;
  word(name: string): number;
  byte(name: string): number;
  /** Final AX, BX, CX, DX, SI, DI. */
  regs: Record<'ax' | 'bx' | 'cx' | 'dx' | 'si' | 'di', number>;
  /** Set when the run stopped early (only with noThrow). */
  error?: Error;
}

/** The program is waiting for a key and the input has run out. */
export class NeedInput extends Error {
  constructor() {
    super('input exhausted');
  }
}

/** The step limit was reached: probably an endless loop. */
export class StepLimit extends Error {
  constructor() {
    super('step limit exceeded (infinite loop?)');
  }
}

type Size = 1 | 2;

interface Instr {
  op: string;
  args: string[];
  line: number;
  text: string;
}

interface VarInfo {
  addr: number;
  size: Size;
}

const REG16 = ['ax', 'cx', 'dx', 'bx', 'sp', 'bp', 'si', 'di'];
const REG8: Record<string, [number, number]> = {
  al: [0, 0], cl: [1, 0], dl: [2, 0], bl: [3, 0],
  ah: [0, 8], ch: [1, 8], dh: [2, 8], bh: [3, 8],
};
const SEGREGS = ['cs', 'ds', 'es', 'ss'];

function stripComment(line: string): string {
  let quote = '';
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === quote) quote = '';
    } else if (c === "'" || c === '"') quote = c;
    else if (c === ';') return line.slice(0, i);
  }
  return line;
}

function splitArgs(s: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quote = '';
  let depth = 0;
  for (const c of s) {
    if (quote) {
      if (c === quote) quote = '';
    } else if (c === "'" || c === '"') quote = c;
    const inQ = quote !== '' || c === "'" || c === '"';
    if (!inQ && (c === '[' || c === '(')) depth++;
    if (!inQ && (c === ']' || c === ')')) depth--;
    if (c === ',' && !inQ && depth === 0) {
      out.push(cur.trim());
      cur = '';
    } else cur += c;
  }
  if (cur.trim() !== '') out.push(cur.trim());
  return out;
}

function parseNumber(tok: string): number | null {
  const t = tok.trim().toLowerCase();
  if (/^-?[0-9][0-9a-f]*h$/.test(t)) return parseInt(t.slice(0, -1), 16);
  if (/^-?[01]+b$/.test(t)) return parseInt(t.slice(0, -1), 2);
  if (/^-?[0-9]+d?$/.test(t)) return parseInt(t, 10);
  if (/^'.'$/.test(tok.trim())) return tok.trim().charCodeAt(1);
  return null;
}

export function runAsm(
  asm: string,
  input = '',
  opts: { maxSteps?: number; noThrow?: boolean; zeroRegs?: boolean } = {},
): RunResult {
  const maxSteps = opts.maxSteps ?? 2_000_000;
  const mem = new Uint8Array(0x10000);
  const vars = new Map<string, VarInfo>();
  const labels = new Map<string, number>();
  const code: Instr[] = [];
  let dataPtr = 0x100;
  let entryName: string | null = null;

  // ---------- pass 1: layout ----------
  const lines = asm.split(/\r?\n/);
  lines.forEach((raw, idx) => {
    let line = stripComment(raw).trim();
    if (!line) return;
    const lineNo = idx + 1;

    // label(s)
    let m: RegExpMatchArray | null;
    while ((m = line.match(/^([A-Za-z_@$?][\w@$?]*)\s*:(?!\S*\])\s*(.*)$/))) {
      labels.set(m[1].toLowerCase(), code.length);
      line = m[2].trim();
      if (!line) return;
    }

    const lower = line.toLowerCase();
    const first = lower.split(/\s+/)[0];
    if (first === 'org') {
      dataPtr = parseNumber(line.split(/\s+/)[1]) ?? 0x100;
      return;
    }
    if (first.startsWith('.') || first === 'assume' || first === 'name') return;
    // emu8086.inc: the include and its DEFINE_ lines are modelled by libCall / macros below
    if (first === 'include' || first.startsWith('define_')) return;
    if (first === 'end') {
      const parts = line.split(/\s+/);
      if (parts[1]) entryName = parts[1].toLowerCase();
      return;
    }

    const words = line.split(/\s+/);
    if (words.length >= 2) {
      const kw = words[1].toLowerCase();
      if (kw === 'proc') {
        labels.set(words[0].toLowerCase(), code.length);
        return;
      }
      if (kw === 'endp') return;
      if (kw === 'db' || kw === 'dw') {
        const size: Size = kw === 'db' ? 1 : 2;
        const name = words[0].toLowerCase();
        if (vars.has(name)) throw new Error(`line ${lineNo}: duplicate symbol ${name}`);
        vars.set(name, { addr: dataPtr, size });
        const rest = line.slice(line.toLowerCase().indexOf(kw) + 2).trim();
        for (const item of splitArgs(rest)) {
          dataPtr = emitData(item, size, dataPtr, lineNo);
        }
        return;
      }
    }
    // instruction
    const sp = line.search(/\s/);
    const op = (sp < 0 ? line : line.slice(0, sp)).toLowerCase();
    const args = sp < 0 ? [] : splitArgs(line.slice(sp + 1));
    code.push({ op, args, line: lineNo, text: line });
  });

  function emitData(item: string, size: Size, ptr: number, lineNo: number): number {
    const dup = item.match(/^(\d+)\s+dup\s*\((.*)\)$/i);
    if (dup) {
      const n = parseInt(dup[1], 10);
      for (let i = 0; i < n; i++) ptr = emitData(dup[2].trim(), size, ptr, lineNo);
      return ptr;
    }
    if (item === '?') return ptr + size;
    const q = item.match(/^'(.*)'$/s) ?? item.match(/^"(.*)"$/s);
    if (q && q[1].length !== 1) {
      for (const ch of q[1]) mem[ptr++] = ch.charCodeAt(0);
      return ptr;
    }
    const v = parseNumber(item);
    if (v === null) throw new Error(`line ${lineNo}: bad data item '${item}'`);
    mem[ptr] = v & 0xff;
    if (size === 2) mem[ptr + 1] = (v >> 8) & 0xff;
    return ptr + size;
  }

  // ---------- machine state ----------
  const regs = new Uint16Array(8);
  // registers start with leftovers, so code that reads a register before setting it is caught
  if (!opts.zeroRegs) {
    regs[0] = 0x5a5a; regs[1] = 0x1234; regs[2] = 0x4321; regs[3] = 0x7777; regs[6] = 0x0bad; regs[7] = 0x0bee;
  }
  regs[4] = 0xfffe; // sp
  const initialSp = regs[4];
  let ZF = false, SF = false, CF = false, OF = false;
  let output = '';
  let inPos = 0;
  let ip = 0;
  if (entryName) {
    const e = labels.get(entryName);
    if (e === undefined) throw new Error(`entry ${entryName} not found`);
    ip = e;
  }

  const getReg8 = (n: string) => (regs[REG8[n][0]] >> REG8[n][1]) & 0xff;
  const setReg8 = (n: string, v: number) => {
    const [i, sh] = REG8[n];
    regs[i] = (regs[i] & ~(0xff << sh)) | ((v & 0xff) << sh);
  };
  const rd = (a: number, s: Size) =>
    s === 1 ? mem[a & 0xffff] : mem[a & 0xffff] | (mem[(a + 1) & 0xffff] << 8);
  const wr = (a: number, v: number, s: Size) => {
    mem[a & 0xffff] = v & 0xff;
    if (s === 2) mem[(a + 1) & 0xffff] = (v >> 8) & 0xff;
  };
  const push = (v: number) => {
    regs[4] -= 2;
    wr(regs[4], v, 2);
  };
  const pop = () => {
    if (regs[4] >= initialSp) throw new Error('stack underflow');
    const v = rd(regs[4], 2);
    regs[4] += 2;
    return v;
  };
  const signed = (v: number, s: Size) => {
    const bits = s * 8;
    v &= (1 << bits) - 1;
    return v & (1 << (bits - 1)) ? v - (1 << bits) : v;
  };

  type Operand =
    | { kind: 'reg16'; name: string }
    | { kind: 'reg8'; name: string }
    | { kind: 'seg' }
    | { kind: 'mem'; addr: number; size: Size | null }
    | { kind: 'imm'; value: number };

  function evalAddr(expr: string, ins: Instr): number {
    let total = 0;
    const terms = expr.replace(/\s+/g, '').match(/[+-]?[^+-]+/g) ?? [];
    for (const t of terms) {
      const neg = t.startsWith('-');
      const body = t.replace(/^[+-]/, '').toLowerCase();
      let v: number;
      if (REG16.includes(body)) v = regs[REG16.indexOf(body)];
      else if (vars.has(body)) v = vars.get(body)!.addr;
      else {
        const n = parseNumber(body);
        if (n === null) throw new Error(`line ${ins.line}: bad address term '${body}' in "${ins.text}"`);
        v = n;
      }
      total += neg ? -v : v;
    }
    return total & 0xffff;
  }

  function operand(arg: string, ins: Instr): Operand {
    let a = arg.trim();
    let size: Size | null = null;
    const ptr = a.match(/^(byte|word)\s+ptr\s+(.*)$/i);
    if (ptr) {
      size = ptr[1].toLowerCase() === 'byte' ? 1 : 2;
      a = ptr[2].trim();
    }
    const low = a.toLowerCase();
    if (REG16.includes(low)) return { kind: 'reg16', name: low };
    if (low in REG8) return { kind: 'reg8', name: low };
    if (SEGREGS.includes(low)) return { kind: 'seg' };
    if (low === '@data') return { kind: 'imm', value: 0 };
    const off = low.match(/^offset\s+(\w+)$/);
    if (off) {
      const v = vars.get(off[1]);
      if (!v) throw new Error(`line ${ins.line}: unknown symbol ${off[1]}`);
      return { kind: 'imm', value: v.addr };
    }
    const n = parseNumber(a);
    if (n !== null) return { kind: 'imm', value: n };
    // memory forms: [expr], name, name[expr], name+N
    const m = a.match(/^([A-Za-z_]\w*)?\s*(\[(.*)\])?$/);
    if (m && (m[1] || m[2])) {
      let addr = 0;
      if (m[1]) {
        const v = vars.get(m[1].toLowerCase());
        if (!v) throw new Error(`line ${ins.line}: unknown symbol '${m[1]}' in "${ins.text}"`);
        addr = v.addr;
        size = size ?? v.size;
      }
      if (m[3] !== undefined) addr += evalAddr(m[3], ins);
      return { kind: 'mem', addr: addr & 0xffff, size };
    }
    const plus = a.match(/^([A-Za-z_]\w*)\s*([+-].*)$/);
    if (plus) {
      const v = vars.get(plus[1].toLowerCase());
      if (v) return { kind: 'mem', addr: (v.addr + evalAddr(plus[2], ins)) & 0xffff, size: size ?? v.size };
    }
    throw new Error(`line ${ins.line}: bad operand '${arg}' in "${ins.text}"`);
  }

  function sizeOf(o: Operand, other?: Operand): Size {
    if (o.kind === 'reg16' || o.kind === 'seg') return 2;
    if (o.kind === 'reg8') return 1;
    if (o.kind === 'mem' && o.size) return o.size;
    if (other) {
      if (other.kind === 'reg16') return 2;
      if (other.kind === 'reg8') return 1;
      if (other.kind === 'mem' && other.size) return other.size;
    }
    return 2;
  }

  function get(o: Operand, s: Size): number {
    switch (o.kind) {
      case 'reg16': return regs[REG16.indexOf(o.name)];
      case 'reg8': return getReg8(o.name);
      case 'seg': return 0;
      case 'mem': return rd(o.addr, s);
      case 'imm': return o.value & (s === 1 ? 0xff : 0xffff);
    }
  }

  function set(o: Operand, v: number, s: Size, ins: Instr) {
    switch (o.kind) {
      case 'reg16': regs[REG16.indexOf(o.name)] = v & 0xffff; return;
      case 'reg8': setReg8(o.name, v); return;
      case 'seg': return;
      case 'mem': wr(o.addr, v, s); return;
      case 'imm': throw new Error(`line ${ins.line}: cannot write to immediate`);
    }
  }

  function flagsLogic(r: number, s: Size) {
    const mask = s === 1 ? 0xff : 0xffff;
    r &= mask;
    ZF = r === 0;
    SF = (r & (s === 1 ? 0x80 : 0x8000)) !== 0;
    CF = false;
    OF = false;
    return r;
  }

  function addSub(a: number, b: number, s: Size, sub: boolean, keepCF = false) {
    const mask = s === 1 ? 0xff : 0xffff;
    const sign = s === 1 ? 0x80 : 0x8000;
    const raw = sub ? a - b : a + b;
    const r = raw & mask;
    if (!keepCF) CF = sub ? a < b : raw > mask;
    ZF = r === 0;
    SF = (r & sign) !== 0;
    OF = sub
      ? ((a ^ b) & (a ^ r) & sign) !== 0
      : (~(a ^ b) & (a ^ r) & sign) !== 0;
    return r;
  }

  function jump(label: string, ins: Instr) {
    const t = labels.get(label.toLowerCase());
    if (t === undefined) throw new Error(`line ${ins.line}: unknown label '${label}'`);
    ip = t;
  }

  const conds: Record<string, () => boolean> = {
    je: () => ZF, jz: () => ZF, jne: () => !ZF, jnz: () => !ZF,
    jl: () => SF !== OF, jnge: () => SF !== OF, jge: () => SF === OF, jnl: () => SF === OF,
    jle: () => ZF || SF !== OF, jng: () => ZF || SF !== OF,
    jg: () => !ZF && SF === OF, jnle: () => !ZF && SF === OF,
    jb: () => CF, jc: () => CF, jnae: () => CF, jae: () => !CF, jnc: () => !CF, jnb: () => !CF,
    jbe: () => CF || ZF, jna: () => CF || ZF, ja: () => !CF && !ZF, jnbe: () => !CF && !ZF,
    js: () => SF, jns: () => !SF,
  };

  const readKey = () => {
    if (inPos >= input.length) throw new NeedInput();
    return input[inPos++];
  };

  /** emu8086.inc procedures (behaviour as documented: Enter ends input and is not echoed). */
  function libCall(name: string, ins: Instr): boolean {
    switch (name) {
      case 'scan_num': {
        let v = 0;
        let neg = false;
        for (let ch = readKey(); ch !== '\r'; ch = readKey()) {
          if (ch === '-' && v === 0 && !neg) neg = true;
          else if (ch >= '0' && ch <= '9') v = v * 10 + (ch.charCodeAt(0) - 48);
          else continue;
          output += ch;
        }
        regs[1] = (neg ? -v : v) & 0xffff;
        return true;
      }
      case 'print_num':
        output += String(signed(regs[0], 2));
        return true;
      case 'print_num_uns':
        output += String(regs[0]);
        return true;
      case 'print_string': {
        for (let a = regs[6]; mem[a] !== 0; a = (a + 1) & 0xffff) output += String.fromCharCode(mem[a]);
        return true;
      }
      case 'get_string': {
        let di = regs[7];
        const start = di;
        const size = regs[2];
        if (size <= 1) return true;
        for (let ch = readKey(); ch !== '\r'; ch = readKey()) {
          if (di - start >= size - 1) continue;
          mem[di++] = ch.charCodeAt(0);
          output += ch;
        }
        mem[di] = 0;
        return true;
      }
    }
    void ins;
    return false;
  }

  // ---------- pass 2: execute ----------
  let steps = 0;
  let halted = false;
  let failure: Error | undefined;
  try {
    while (!halted) {
      if (ip >= code.length) break;
      if (++steps > maxSteps) throw new StepLimit();
      const ins = code[ip++];
      const { op, args } = ins;
      const A = () => operand(args[0], ins);
      const B = () => operand(args[1], ins);

      if (op in conds) {
        if (conds[op]()) jump(args[0], ins);
        continue;
      }

      switch (op) {
        case 'nop': break;
        case 'mov': {
          const d = A(), s = B(), sz = sizeOf(d, s);
          set(d, get(s, sz), sz, ins);
          break;
        }
        case 'lea': {
          const d = A();
          const src = operand(args[1], ins);
          if (src.kind !== 'mem') throw new Error(`line ${ins.line}: lea needs memory operand`);
          set(d, src.addr, 2, ins);
          break;
        }
        case 'xchg': {
          const d = A(), s = B(), sz = sizeOf(d, s);
          const t = get(d, sz);
          set(d, get(s, sz), sz, ins);
          set(s, t, sz, ins);
          break;
        }
        case 'add': case 'sub': case 'cmp': {
          const d = A(), s = B(), sz = sizeOf(d, s);
          const r = addSub(get(d, sz), get(s, sz), sz, op !== 'add');
          if (op !== 'cmp') set(d, r, sz, ins);
          break;
        }
        case 'and': case 'or': case 'xor': case 'test': {
          const d = A(), s = B(), sz = sizeOf(d, s);
          const a = get(d, sz), b = get(s, sz);
          const r = flagsLogic(op === 'or' ? a | b : op === 'xor' ? a ^ b : a & b, sz);
          if (op !== 'test') set(d, r, sz, ins);
          break;
        }
        case 'inc': case 'dec': {
          const d = A(), sz = sizeOf(d);
          set(d, addSub(get(d, sz), 1, sz, op === 'dec', true), sz, ins);
          break;
        }
        case 'neg': {
          const d = A(), sz = sizeOf(d);
          const v = get(d, sz);
          const r = addSub(0, v, sz, true);
          CF = v !== 0;
          set(d, r, sz, ins);
          break;
        }
        case 'not': {
          const d = A(), sz = sizeOf(d);
          set(d, ~get(d, sz), sz, ins);
          break;
        }
        case 'shl': case 'sal': case 'shr': case 'sar': {
          const d = A(), sz = sizeOf(d);
          const cntOp = args[1] ? B() : { kind: 'imm' as const, value: 1 };
          const cnt = get(cntOp, 1) & 0x1f;
          let v = get(d, sz);
          const bits = sz * 8;
          for (let i = 0; i < cnt; i++) {
            if (op === 'shl' || op === 'sal') {
              CF = (v & (1 << (bits - 1))) !== 0;
              v = (v << 1) & ((1 << bits) - 1);
            } else {
              CF = (v & 1) !== 0;
              const top = op === 'sar' ? v & (1 << (bits - 1)) : 0;
              v = (v >> 1) | top;
            }
          }
          flagsLogic(v, sz);
          set(d, v, sz, ins);
          break;
        }
        case 'cbw': regs[0] = signed(regs[0] & 0xff, 1) & 0xffff; break;
        case 'cwd': regs[2] = regs[0] & 0x8000 ? 0xffff : 0; break;
        case 'imul': case 'mul': {
          const s = A(), sz = sizeOf(s);
          const isSigned = op === 'imul';
          if (sz === 1) {
            const a = isSigned ? signed(regs[0] & 0xff, 1) : regs[0] & 0xff;
            const b = isSigned ? signed(get(s, 1), 1) : get(s, 1);
            regs[0] = (a * b) & 0xffff;
          } else {
            const a = isSigned ? signed(regs[0], 2) : regs[0];
            const b = isSigned ? signed(get(s, 2), 2) : get(s, 2);
            const p = a * b;
            regs[0] = p & 0xffff;
            regs[2] = Math.floor(p / 0x10000) & 0xffff;
          }
          break;
        }
        case 'idiv': case 'div': {
          const s = A(), sz = sizeOf(s);
          const isSigned = op === 'idiv';
          const dv = isSigned ? signed(get(s, sz), sz) : get(s, sz);
          if (dv === 0) throw new Error(`line ${ins.line}: divide by zero`);
          if (sz === 1) {
            const n = isSigned ? signed(regs[0], 2) : regs[0];
            const q = Math.trunc(n / dv), r = n - q * dv;
            regs[0] = ((r & 0xff) << 8) | (q & 0xff);
          } else {
            const hi = regs[2], lo = regs[0];
            let n = hi * 0x10000 + lo;
            if (isSigned && hi & 0x8000) n -= 0x100000000;
            const q = Math.trunc(n / dv), r = n - q * dv;
            regs[0] = q & 0xffff;
            regs[2] = r & 0xffff;
          }
          break;
        }
        case 'push': {
          const s = A();
          push(get(s, 2));
          break;
        }
        case 'pop': {
          const d = A();
          set(d, pop(), 2, ins);
          break;
        }
        case 'jmp': jump(args[0], ins); break;
        case 'loop': {
          regs[1] = (regs[1] - 1) & 0xffff;
          if (regs[1] !== 0) jump(args[0], ins);
          break;
        }
        case 'call':
          if (!labels.has(args[0].toLowerCase()) && libCall(args[0].toLowerCase(), ins)) break;
          push(ip);
          jump(args[0], ins);
          break;
        // emu8086.inc macros
        case 'print': case 'printn': {
          const q = args[0] ?? '';
          if (args.length !== 1 || !/^(['"]).*\1$/.test(q)) throw new Error(`line ${ins.line}: ${op} needs one quoted string`);
          output += q.slice(1, -1) + (op === 'printn' ? '\r\n' : '');
          break;
        }
        case 'putc':
          if (args.length !== 1) throw new Error(`line ${ins.line}: putc needs one value`);
          output += String.fromCharCode(get(A(), 1));
          break;
        case 'ret': {
          if (regs[4] >= initialSp) { halted = true; break; }
          ip = pop();
          if (args[0]) regs[4] += parseNumber(args[0]) ?? 0;
          break;
        }
        case 'int': {
          const n = parseNumber(args[0]);
          if (n === 0x20) { halted = true; break; }
          if (n !== 0x21) throw new Error(`line ${ins.line}: unsupported interrupt ${args[0]}`);
          const ah = getReg8('ah');
          if (ah === 0x01 || ah === 0x07) {
            if (inPos >= input.length) throw new NeedInput();
            const ch = input[inPos++];
            if (ah === 0x01) output += ch; // 07h: no echo
            setReg8('al', ch.charCodeAt(0));
          } else if (ah === 0x02) {
            output += String.fromCharCode(getReg8('dl'));
          } else if (ah === 0x09) {
            let a = regs[2];
            let guard = 0;
            while (mem[a] !== 0x24) {
              output += String.fromCharCode(mem[a]);
              a = (a + 1) & 0xffff;
              if (++guard > 0x10000) throw new Error('unterminated $ string');
            }
          } else if (ah === 0x4c) {
            halted = true;
          } else throw new Error(`line ${ins.line}: unsupported int 21h function ${ah.toString(16)}h`);
          break;
        }
        default:
          throw new Error(`line ${ins.line}: unknown instruction '${op}' in "${ins.text}"`);
      }
    }
  } catch (e) {
    if (!opts.noThrow) throw e;
    failure = e as Error;
  }

  const lookup = (name: string) => {
    const v = vars.get(name.toLowerCase());
    if (!v) throw new Error(`no variable ${name}`);
    return v;
  };
  return {
    output,
    steps,
    regs: { ax: regs[0], bx: regs[3], cx: regs[1], dx: regs[2], si: regs[6], di: regs[7] },
    error: failure,
    word: (name) => signed(rd(lookup(name).addr, 2), 2),
    byte: (name) => rd(lookup(name).addr, 1),
  };
}
