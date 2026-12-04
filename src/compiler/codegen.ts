import type { CType, Expr, FuncDecl, Program, Stmt } from './ast';
import { CompileError } from './errors';
import { NameTable } from './names';
import { HELPER_ORDER, helperText, type Helper } from './runtime';
import type { Parts } from './templates';

interface GlobalVar {
  asm: string;
  type: CType;
  size?: number; // set for arrays
}

const BUILTINS = new Set(['printf', 'scanf', 'putchar', 'getchar', 'puts', 'gets', 'fgets']);

function fail(line: number, msg: string): never {
  throw new CompileError(line, 1, msg);
}

/** Text for a db list: printable runs in quotes, everything else as hex bytes. */
export function dbItems(text: string): string[] {
  const items: string[] = [];
  let run = '';
  const flush = () => {
    if (run) items.push(`'${run}'`);
    run = '';
  };
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    if (ch === '\n') {
      flush();
      items.push('0Dh', '0Ah');
    } else if (code >= 32 && code < 127 && ch !== "'") run += ch;
    else {
      flush();
      items.push(hex(code));
    }
  }
  flush();
  return items;
}

export function hex(n: number): string {
  const h = (n & 0xff).toString(16).toUpperCase().padStart(2, '0');
  return (/^[A-F]/.test(h) ? '0' : '') + h + 'h';
}

export class Generator {
  private names = new NameTable();
  private globals = new Map<string, GlobalVar>();
  private dataLines: { name: string; kind: 'db' | 'dw'; items: string }[] = [];
  private msgPool = new Map<string, string>();
  private helpers = new Set<Helper>();
  private code: string[] = [];
  private labelCount = 0;
  private usesProgEnd = false;
  private loops: { brk: string; cont: string; usedBrk: boolean; usedCont: boolean }[] = [];

  constructor(private program: Program) {}

  generate(): Parts {
    for (const st of this.program.body) this.genStmt(st, true);
    return {
      data: this.formatData(),
      code: this.code,
      procs: HELPER_ORDER.filter((h) => this.helpers.has(h)).map(helperText),
      usesProgEnd: this.usesProgEnd,
    };
  }

  // ---------- emit helpers ----------
  private emit(line: string) {
    this.code.push('    ' + line);
  }

  private label(name: string) {
    this.code.push(name + ':');
  }

  private newLabels(...prefixes: string[]): string[] {
    const n = ++this.labelCount;
    return prefixes.map((p) => p + n);
  }

  private formatData(): string[] {
    const w = Math.max(0, ...this.dataLines.map((d) => d.name.length));
    return this.dataLines.map((d) => `${d.name.padEnd(w)} ${d.kind} ${d.items}`);
  }

  private message(text: string): string {
    const known = this.msgPool.get(text);
    if (known) return known;
    const name = `msg${this.msgPool.size + 1}`;
    this.msgPool.set(text, name);
    const items = dbItems(text);
    const last = items[items.length - 1];
    if (last && last.startsWith("'")) items[items.length - 1] = last.slice(0, -1) + "$'";
    else items.push("'$'");
    this.dataLines.push({ name, kind: 'db', items: items.join(', ') });
    return name;
  }

  // ---------- variables ----------
  private declareGlobal(st: Extract<Stmt, { kind: 'decl' }>, topLevel: boolean) {
    const existing = this.globals.get(st.name);
    if (existing) {
      if (existing.type !== st.type || existing.size !== undefined || st.size !== undefined)
        fail(st.line, `'${st.name}' is already declared as ${existing.type}${existing.size ? ` array` : ''}`);
    } else {
      const asm = this.names.resolve(st.name);
      this.globals.set(st.name, { asm, type: st.type, size: st.size });
      const kind = st.type === 'int' ? 'dw' : 'db';
      let items = '?';
      if (topLevel && st.init) {
        const k = constValue(st.init);
        if (k !== null) items = st.type === 'char' && st.init.kind === 'char' ? charLit(k) : String(k);
      }
      this.dataLines.push({ name: asm, kind, items });
      if (items !== '?') return;
    }
    if (st.init) this.genAssignTo({ kind: 'var', name: st.name, line: st.line }, st.init);
  }

  private lookup(name: string, line: number): GlobalVar {
    const g = this.globals.get(name);
    if (!g) fail(line, `variable '${name}' is not declared`);
    return g;
  }

  /** An operand usable directly as a 16-bit source, or null. */
  private simple(e: Expr): string | null {
    if (e.kind === 'num') return String(e.value);
    if (e.kind === 'char') return charLit(e.value);
    if (e.kind === 'var') {
      const g = this.globals.get(e.name);
      if (g && g.type === 'int' && g.size === undefined) return g.asm;
    }
    return null;
  }

  // ---------- statements ----------
  private genStmt(st: Stmt, topLevel = false): void {
    switch (st.kind) {
      case 'decl':
        return this.declareGlobal(st, topLevel);
      case 'expr':
        return this.genExprStmt(st.expr);
      case 'block':
        for (const s of st.body) this.genStmt(s);
        return;
      case 'empty':
        return;
      case 'if': {
        const [elseL, endL] = this.newLabels('if_else', 'if_end');
        this.genCond(st.cond, st.else ? elseL : endL);
        this.genStmt(st.then);
        if (st.else) {
          this.emit(`jmp ${endL}`);
          this.label(elseL);
          this.genStmt(st.else);
        }
        this.label(endL);
        return;
      }
      case 'while': {
        const [top, end] = this.newLabels('while_top', 'while_end');
        this.label(top);
        this.genCond(st.cond, end);
        this.inLoop(end, top, () => this.genStmt(st.body));
        this.emit(`jmp ${top}`);
        this.label(end);
        return;
      }
      case 'for': {
        if (st.init) this.genStmt(st.init);
        const [top, next, end] = this.newLabels('for_top', 'for_next', 'for_end');
        this.label(top);
        if (st.cond) this.genCond(st.cond, end);
        const loop = this.inLoop(end, next, () => this.genStmt(st.body));
        if (loop.usedCont) this.label(next);
        if (st.step) this.genExprStmt(st.step);
        this.emit(`jmp ${top}`);
        this.label(end);
        return;
      }
      case 'doWhile': {
        const [top, next, end] = this.newLabels('do_top', 'do_next', 'do_end');
        this.label(top);
        const loop = this.inLoop(end, next, () => this.genStmt(st.body));
        if (loop.usedCont) this.label(next);
        this.genJumpIfTrue(st.cond, top);
        if (loop.usedBrk) this.label(end);
        return;
      }
      case 'break':
      case 'continue': {
        const loop = this.loops[this.loops.length - 1];
        if (!loop) fail(st.line, `'${st.kind}' can only be used inside a loop`);
        if (st.kind === 'break') {
          loop.usedBrk = true;
          this.emit(`jmp ${loop.brk}`);
        } else {
          loop.usedCont = true;
          this.emit(`jmp ${loop.cont}`);
        }
        return;
      }
      case 'return':
        return this.genReturn(st);
    }
  }

  private inLoop(brk: string, cont: string, body: () => void) {
    const loop = { brk, cont, usedBrk: false, usedCont: false };
    this.loops.push(loop);
    body();
    this.loops.pop();
    return loop;
  }

  private genReturn(st: Extract<Stmt, { kind: 'return' }>) {
    if (st.value && st.value.kind !== 'num' && st.value.kind !== 'char') this.genExprStmt(st.value);
    this.usesProgEnd = true;
    this.emit('jmp prog_end');
  }

  // ---------- conditions ----------
  private static JUMP_TRUE: Record<string, string> = { '==': 'je', '!=': 'jne', '<': 'jl', '<=': 'jle', '>': 'jg', '>=': 'jge' };
  private static JUMP_FALSE: Record<string, string> = { '==': 'jne', '!=': 'je', '<': 'jge', '<=': 'jg', '>': 'jle', '>=': 'jl' };

  private isCompare(e: Expr): e is Extract<Expr, { kind: 'binary' }> {
    return e.kind === 'binary' && e.op in Generator.JUMP_TRUE;
  }

  /** Falls through when e is true, jumps to falseL when false. */
  private genCond(e: Expr, falseL: string): void {
    if (e.kind === 'num' || e.kind === 'char') {
      if (e.value === 0) this.emit(`jmp ${falseL}`);
      return;
    }
    if (this.isCompare(e)) {
      this.emit(`cmp ax, ${this.genOperands(e.left, e.right)}`);
      this.emit(`${Generator.JUMP_FALSE[e.op]} ${falseL}`);
      return;
    }
    if (e.kind === 'logical' && e.op === '&&') {
      this.genCond(e.left, falseL);
      this.genCond(e.right, falseL);
      return;
    }
    if (e.kind === 'logical' && e.op === '||') {
      const [t] = this.newLabels('or_true');
      this.genJumpIfTrue(e.left, t);
      this.genCond(e.right, falseL);
      this.label(t);
      return;
    }
    if (e.kind === 'unary' && e.op === '!') {
      this.genJumpIfTrue(e.arg, falseL);
      return;
    }
    this.genExpr(e);
    this.emit('cmp ax, 0');
    this.emit(`je ${falseL}`);
  }

  /** Jumps to trueL when e is true, falls through when false. */
  private genJumpIfTrue(e: Expr, trueL: string): void {
    if (e.kind === 'num' || e.kind === 'char') {
      if (e.value !== 0) this.emit(`jmp ${trueL}`);
      return;
    }
    if (this.isCompare(e)) {
      this.emit(`cmp ax, ${this.genOperands(e.left, e.right)}`);
      this.emit(`${Generator.JUMP_TRUE[e.op]} ${trueL}`);
      return;
    }
    if (e.kind === 'logical' && e.op === '||') {
      this.genJumpIfTrue(e.left, trueL);
      this.genJumpIfTrue(e.right, trueL);
      return;
    }
    if (e.kind === 'logical' && e.op === '&&') {
      const [f] = this.newLabels('and_false');
      this.genCond(e.left, f);
      this.genJumpIfTrue(e.right, trueL);
      this.label(f);
      return;
    }
    if (e.kind === 'unary' && e.op === '!') {
      this.genCond(e.arg, trueL);
      return;
    }
    this.genExpr(e);
    this.emit('cmp ax, 0');
    this.emit(`jne ${trueL}`);
  }

  private genExprStmt(e: Expr) {
    if (e.kind === 'incdec') return this.genIncDec(e, false);
    if (e.kind === 'call') return this.genCall(e, false);
    this.genExpr(e);
  }

  // ---------- expressions: result in AX ----------
  private genExpr(e: Expr): void {
    switch (e.kind) {
      case 'num':
      case 'char':
        this.emit(`mov ax, ${this.simple(e)}`);
        return;
      case 'str':
        fail(e.line, 'text in quotes can only be used with printf, puts or a char array');
      case 'var': {
        const g = this.lookup(e.name, e.line);
        if (g.size !== undefined) fail(e.line, `'${e.name}' is an array; use ${e.name}[i]`);
        if (g.type === 'int') this.emit(`mov ax, ${g.asm}`);
        else {
          this.emit(`mov al, ${g.asm}`);
          this.emit('cbw');
        }
        return;
      }
      case 'unary':
        if (e.op === '-') {
          this.genExpr(e.arg);
          this.emit('neg ax');
          return;
        }
        if (e.op === '&') fail(e.line, "'&' is only used with scanf");
        return this.genBoolValue(e);
      case 'binary':
        if (['==', '!=', '<', '<=', '>', '>='].includes(e.op)) return this.genBoolValue(e);
        return this.genArith(e);
      case 'logical':
        return this.genBoolValue(e);
      case 'assign':
        return this.genAssign(e);
      case 'incdec':
        return this.genIncDec(e, true);
      case 'call':
        return this.genCall(e, true);
      default:
        fail((e as Expr).line, `${(e as Expr).kind} is not supported yet`);
    }
  }

  /** Puts the right operand in BX (or returns a direct operand), keeping AX = left. */
  private genOperands(left: Expr, right: Expr): string {
    this.genExpr(left);
    const s = this.simple(right);
    if (s !== null) return s;
    this.emit('push ax');
    this.genExpr(right);
    this.emit('mov bx, ax');
    this.emit('pop ax');
    return 'bx';
  }

  private genArith(e: Extract<Expr, { kind: 'binary' }>) {
    const r = this.genOperands(e.left, e.right);
    switch (e.op) {
      case '+':
        this.emit(`add ax, ${r}`);
        return;
      case '-':
        this.emit(`sub ax, ${r}`);
        return;
      case '*':
      case '/':
      case '%':
        if (r !== 'bx') this.emit(`mov bx, ${r}`);
        if (e.op === '*') this.emit('imul bx');
        else {
          this.emit('cwd');
          this.emit('idiv bx');
          if (e.op === '%') this.emit('mov ax, dx');
        }
        return;
    }
  }

  /** Comparisons and logic used as numbers: 1 for true, 0 for false. */
  private genBoolValue(e: Expr): void {
    const [t, end] = this.newLabels('cmp_true', 'cmp_end');
    this.genJumpIfTrue(e, t);
    this.emit('mov ax, 0');
    this.emit(`jmp ${end}`);
    this.label(t);
    this.emit('mov ax, 1');
    this.label(end);
  }

  private genAssign(e: Extract<Expr, { kind: 'assign' }>) {
    if (e.op === '=') return this.genAssignTo(e.target, e.value);
    const op = e.op[0] as '+' | '-' | '*' | '/' | '%';
    this.genAssignTo(e.target, { kind: 'binary', op, left: e.target, right: e.value, line: e.line });
  }

  /** target = value; leaves the value in AX. */
  private genAssignTo(target: Expr, value: Expr) {
    if (target.kind !== 'var') fail(target.line, 'only plain variables can be assigned');
    const g = this.lookup(target.name, target.line);
    if (g.size !== undefined) fail(target.line, `'${target.name}' is an array; assign to ${target.name}[i]`);
    this.genExpr(value);
    this.emit(g.type === 'int' ? `mov ${g.asm}, ax` : `mov ${g.asm}, al`);
  }

  private genIncDec(e: Extract<Expr, { kind: 'incdec' }>, wantValue: boolean) {
    if (e.target.kind !== 'var') fail(e.line, `'${e.op}' on this is not supported`);
    const g = this.lookup(e.target.name, e.line);
    const ins = e.op === '++' ? 'inc' : 'dec';
    const load = () => {
      if (g.type === 'int') this.emit(`mov ax, ${g.asm}`);
      else {
        this.emit(`mov al, ${g.asm}`);
        this.emit('cbw');
      }
    };
    if (wantValue && !e.prefix) load();
    this.emit(`${ins} ${g.asm}`);
    if (wantValue && e.prefix) load();
  }

  // ---------- calls ----------
  private genCall(e: Extract<Expr, { kind: 'call' }>, wantValue: boolean) {
    if (e.name === 'printf') {
      if (wantValue) fail(e.line, 'printf cannot be used as a value');
      return this.genPrintf(e);
    }
    fail(e.line, `function '${e.name}' is not defined`);
  }

  private printText(text: string) {
    if (text === '') return;
    // '$' ends an int 21h/09h string, so print it on its own
    const parts = text.split('$');
    parts.forEach((part, i) => {
      if (part) {
        this.emit(`lea dx, ${this.message(part)}`);
        this.emit('mov ah, 9');
        this.emit('int 21h');
      }
      if (i < parts.length - 1) {
        this.emit("mov dl, '$'");
        this.emit('mov ah, 2');
        this.emit('int 21h');
      }
    });
  }

  private genPrintf(e: Extract<Expr, { kind: 'call' }>) {
    const fmt = e.args[0];
    if (!fmt || fmt.kind !== 'str') fail(e.line, 'printf needs a text format first, e.g. printf("%d", x)');
    const specs = parseFormat(fmt.value, e.line, 'printf');
    const values = e.args.slice(1);
    const needed = specs.filter((s) => s.kind === 'spec').length;
    if (values.length !== needed)
      fail(e.line, `printf needs ${needed} value${needed === 1 ? '' : 's'} for its format but got ${values.length}`);
    let vi = 0;
    for (const s of specs) {
      if (s.kind === 'text') {
        this.printText(s.text);
        continue;
      }
      const v = values[vi++];
      switch (s.spec) {
        case 'd':
          this.genExpr(v);
          this.helpers.add('print_num');
          this.emit('call print_num');
          break;
        case 'c':
          if (v.kind === 'char') this.emit(`mov dl, ${charLit(v.value)}`);
          else {
            this.genExpr(v);
            this.emit('mov dl, al');
          }
          this.emit('mov ah, 2');
          this.emit('int 21h');
          break;
        default:
          fail(e.line, `printf %${s.spec} is not supported yet`);
      }
    }
  }
}

export type FormatPart = { kind: 'text'; text: string } | { kind: 'spec'; spec: 'd' | 'c' | 's' | 'line' };

export function parseFormat(fmt: string, line: number, fn: 'printf' | 'scanf'): FormatPart[] {
  const parts: FormatPart[] = [];
  let text = '';
  for (let i = 0; i < fmt.length; i++) {
    const ch = fmt[i];
    if (ch !== '%') {
      text += ch;
      continue;
    }
    if (fmt[i + 1] === '%') {
      text += '%';
      i++;
      continue;
    }
    const rest = fmt.slice(i);
    const m = rest.match(/^%(d|i|c|s)/) ?? (fn === 'scanf' ? rest.match(/^%(\[\^\\n\])/) : null);
    if (!m) {
      const bad = rest.match(/^%[-+ #0-9.*]*[a-zA-Z]?/)?.[0] ?? '%';
      fail(line, `${fn} format '${bad}' is not supported (use %d, %c, %s)`);
    }
    if (text) parts.push({ kind: 'text', text });
    text = '';
    const spec = m[1] === 'i' ? 'd' : m[1].startsWith('[') ? 'line' : (m[1] as 'd' | 'c' | 's');
    parts.push({ kind: 'spec', spec });
    i += m[0].length - 1;
  }
  if (text) parts.push({ kind: 'text', text });
  return parts;
}

function constValue(e: Expr): number | null {
  if (e.kind === 'num' || e.kind === 'char') return e.value;
  return null;
}

export function charLit(code: number): string {
  if (code >= 32 && code < 127 && code !== 39) return `'${String.fromCharCode(code)}'`;
  return hex(code);
}

export type { FuncDecl };
export { BUILTINS };
