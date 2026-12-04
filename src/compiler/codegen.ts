import type { CType, Expr, FuncDecl, Program, Stmt } from './ast';
import { CompileError } from './errors';
import { NameTable } from './names';
import { HELPER_ORDER, helperText, type Helper } from './runtime';
import type { Parts } from './templates';

interface GlobalVar {
  asm: string; // symbol, or [bp+n]/[bp-n] for locals
  type: CType;
  size?: number; // set for arrays
  local?: boolean; // params and locals live in the stack frame as words
  reg?: boolean; // register mode: lives in a register (asm = cx/dx/si/di)
}

/** Registers that can hold C variables in register mode, in the order they are handed out. */
const POOL = ['cx', 'dx', 'si', 'di'];

interface FuncInfo {
  decl: FuncDecl;
  asm: string;
}

interface FuncCtx {
  info: FuncInfo;
  vars: Map<string, GlobalVar>;
  retLabel: string;
  usesRet: boolean;
}

const BUILTINS = new Set(['printf', 'scanf', 'putchar', 'getchar', 'getch', 'getche', 'puts', 'gets', 'fgets']);

function fail(line: number, msg: string): never {
  throw new CompileError(line, 1, msg);
}

/** Text for a db list: printable runs in quotes, everything else as hex bytes. */
export function dbItems(text: string, crlf = true): string[] {
  const items: string[] = [];
  let run = '';
  const flush = () => {
    if (run) items.push(`'${run}'`);
    run = '';
  };
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    if (ch === '\n' && crlf) {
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
  private funcs = new Map<string, FuncInfo>();
  private fn: FuncCtx | null = null;
  private libProcs = new Set<LibProc>();
  /** Mistakes that were corrected while generating (auto-correct). */
  fixes: { line: number; message: string }[] = [];
  // register mode
  private regOf = new Map<string, string>(); // C name -> register
  private needsZero: string[] = []; // registers read before they are first written
  private live = new Set<string>(); // registers already holding a variable's value
  private destReg: string | null = null; // register about to be overwritten anyway

  /**
   * lib: use emu8086.inc (PRINT/PRINTN/PUTC macros, SCAN_NUM, PRINT_NUM, ...) instead of own helpers.
   * regs: keep variables in CX, DX, SI, DI instead of memory, numbers written as 0008H.
   */
  constructor(
    private program: Program,
    private lib = false,
    private regs = false,
    private autofix = false,
  ) {}

  generate(): Parts {
    for (const f of this.program.functions) {
      if (BUILTINS.has(f.name)) fail(f.line, `'${f.name}' is a built-in function and cannot be redefined`);
      this.funcs.set(f.name, { decl: f, asm: this.names.resolve(f.name) });
    }
    if (this.regs) this.planRegisters();
    for (const r of this.needsZero) {
      this.emit(`mov ${r}, ${hexWord(0)}`);
      this.live.add(r);
    }
    for (const st of this.program.body) this.genStmt(st, true);
    // return 0; at the very end of main: the program ends there anyway
    while (this.code.length && this.code[this.code.length - 1].trim() === 'jmp prog_end') this.code.pop();
    this.usesProgEnd = this.code.some((l) => /\bprog_end\b/.test(l));
    const mainCode = peephole(this.code);
    const userProcs = [...this.funcs.values()].map((f) => this.genFunction(f));
    const procs = [...userProcs, ...HELPER_ORDER.filter((h) => this.helpers.has(h)).map(helperText)];
    const defines = LIB_ORDER.filter((p) => this.libProcs.has(p)).flatMap((p) => LIB_DEFINES[p]);
    // only include emu8086.inc when something from it is actually used
    const macro = /^\s+(print|printn|putc)\s/;
    const usesLib = defines.length > 0 || [...mainCode, ...procs.join('\n').split('\n')].some((l) => macro.test(l));
    return {
      data: this.formatData(),
      code: mainCode,
      procs,
      usesProgEnd: this.usesProgEnd,
      lib: this.lib && usesLib,
      defines,
    };
  }

  // ---------- register mode ----------
  /** Picks a register for each plain variable of the main program, in the order they are declared. */
  private planRegisters() {
    const inFuncs = new Set<string>();
    for (const f of this.program.functions) f.body.forEach((st) => stmtNames(st, inFuncs));
    const decls: Extract<Stmt, { kind: 'decl' }>[] = [];
    const collect = (st: Stmt | undefined) => {
      if (!st) return;
      if (st.kind === 'decl') decls.push(st);
      else if (st.kind === 'block') st.body.forEach(collect);
      else if (st.kind === 'if') {
        collect(st.then);
        collect(st.else);
      } else if (st.kind === 'while' || st.kind === 'doWhile') collect(st.body);
      else if (st.kind === 'for') {
        collect(st.init);
        collect(st.body);
      }
    };
    this.program.body.forEach(collect);
    const arrays = new Set(decls.filter((d) => d.size !== undefined).map((d) => d.name));
    let next = 0;
    for (const d of decls) {
      if (d.size !== undefined || arrays.has(d.name) || inFuncs.has(d.name) || this.regOf.has(d.name)) continue;
      if (next >= POOL.length) break;
      this.regOf.set(d.name, POOL[next++]);
    }
    // A memory variable starts at 0 (dw ?); a register does not. Zero it only if it may be read first.
    for (const [name, reg] of this.regOf) {
      const body = this.program.body;
      const k = body.findIndex((st) => st.kind === 'decl' && st.name === name);
      const decl = body[k] as Extract<Stmt, { kind: 'decl' }> | undefined;
      if (decl?.init) continue;
      let zero = k < 0; // declared inside a block or loop: be safe
      if (!zero) {
        for (const st of body.slice(k + 1)) {
          if (writesFirst(st, name)) break;
          const used = new Set<string>();
          stmtNames(st, used);
          if (used.has(name)) {
            zero = true;
            break;
          }
        }
      }
      if (zero) this.needsZero.push(reg);
    }
  }

  /** Runs body with the live variable registers in `clobbers` saved on the stack around it. */
  private saving(clobbers: string[], body: () => void) {
    if (!this.regs || this.fn) return body();
    const regs = POOL.filter((r) => clobbers.includes(r) && this.live.has(r) && r !== this.destReg);
    for (const r of regs) this.emit(`push ${r}`);
    body();
    for (const r of [...regs].reverse()) this.emit(`pop ${r}`);
  }

  /** The register a variable target lives in, or null. */
  private regTarget(target: Expr): string | null {
    if (target.kind !== 'var') return null;
    const g = this.findVar(target.name);
    return g?.reg ? g.asm : null;
  }

  // ---------- user functions ----------
  private genFunction(info: FuncInfo): string {
    const f = info.decl;
    const vars = new Map<string, GlobalVar>();
    f.params.forEach((p, i) => {
      if (vars.has(p.name)) fail(f.line, `parameter '${p.name}' appears twice`);
      vars.set(p.name, { asm: `[bp+${4 + 2 * i}]`, type: p.type, local: true });
    });
    // every local gets its own word in the frame
    let slots = 0;
    const walk = (st: Stmt | undefined) => {
      if (!st) return;
      switch (st.kind) {
        case 'decl': {
          if (st.size !== undefined)
            fail(st.line, 'arrays inside functions are not supported (declare them at the top)');
          const known = vars.get(st.name);
          if (known && !known.asm.startsWith('[bp-'))
            fail(st.line, `'${st.name}' is already a parameter of ${f.name}`);
          if (known && known.type !== st.type) fail(st.line, `'${st.name}' is already declared as ${known.type}`);
          if (!known) vars.set(st.name, { asm: `[bp-${2 * ++slots}]`, type: st.type, local: true });
          return;
        }
        case 'block':
          return st.body.forEach(walk);
        case 'if':
          walk(st.then);
          return walk(st.else);
        case 'while':
        case 'doWhile':
          return walk(st.body);
        case 'for':
          walk(st.init);
          return walk(st.body);
      }
    };
    f.body.forEach(walk);

    this.code = [];
    this.fn = { info, vars, retLabel: `${info.asm}_ret`, usesRet: false };
    f.body.forEach((st, i) => {
      const lastReturn = i === f.body.length - 1 && st.kind === 'return';
      if (lastReturn) this.genFuncReturn(st, false);
      else this.genStmt(st);
    });
    const ctx = this.fn;
    this.fn = null;

    const out = [`${info.asm} proc`, '    push bp', '    mov bp, sp'];
    if (slots) out.push(`    sub sp, ${2 * slots}`);
    out.push(...this.code);
    if (ctx.usesRet) out.push(`${ctx.retLabel}:`);
    if (slots) out.push('    mov sp, bp');
    out.push('    pop bp', '    ret', `${info.asm} endp`);
    return out.join('\n');
  }

  private genFuncReturn(st: Extract<Stmt, { kind: 'return' }>, jump: boolean) {
    const ctx = this.fn!;
    const f = ctx.info.decl;
    if (st.value) {
      if (f.returnType === 'void') fail(st.line, `${f.name} is void, so it cannot return a value`);
      this.genExpr(st.value);
    }
    if (jump) {
      ctx.usesRet = true;
      this.emit(`jmp ${ctx.retLabel}`);
    }
  }

  private genUserCall(e: Extract<Expr, { kind: 'call' }>, wantValue: boolean) {
    const info = this.funcs.get(e.name);
    if (!info) fail(e.line, `function '${e.name}' is not defined`);
    const f = info.decl;
    if (wantValue && f.returnType === 'void') fail(e.line, `${e.name} does not return a value`);
    this.argCount(e, f.params.length);
    this.saving(POOL, () => {
      for (let i = e.args.length - 1; i >= 0; i--) {
        this.genExpr(e.args[i]);
        this.emit('push ax');
      }
      this.emit(`call ${info.asm}`);
      if (e.args.length) this.emit(`add sp, ${2 * e.args.length}`);
    });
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
    if (this.fn) {
      // the slot was assigned in genFunction
      if (st.init) this.genAssignTo({ kind: 'var', name: st.name, line: st.line }, st.init);
      return;
    }
    const reg = this.regOf.get(st.name);
    if (reg) {
      const known = this.globals.get(st.name);
      if (known && known.type !== st.type) fail(st.line, `'${st.name}' is already declared as ${known.type}`);
      if (!known) this.globals.set(st.name, { asm: reg, type: st.type, local: true, reg: true });
      if (st.init) {
        const target: Expr = { kind: 'var', name: st.name, line: st.line };
        this.genExprStmt({ kind: 'assign', op: '=', target, value: st.init, line: st.line });
      }
      this.live.add(reg);
      return;
    }
    const existing = this.globals.get(st.name);
    if (existing) {
      if (existing.type !== st.type || existing.size !== undefined || st.size !== undefined)
        fail(st.line, `'${st.name}' is already declared as ${existing.type}${existing.size ? ` array` : ''}`);
    } else {
      const asm = this.names.resolve(st.name);
      this.globals.set(st.name, { asm, type: st.type, size: st.size });
      const kind = st.type === 'int' ? 'dw' : 'db';
      if (st.size !== undefined) {
        this.dataLines.push({ name: asm, kind, items: this.arrayItems(st) });
        return;
      }
      let items = '?';
      if (topLevel && st.init) {
        const k = constValue(st.init);
        if (k !== null) {
          if (st.type === 'char') checkChar(k, st.line);
          items = st.type === 'char' && st.init.kind === 'char' ? charLit(k) : String(k);
        }
      }
      this.dataLines.push({ name: asm, kind, items });
      if (items !== '?') return;
    }
    if (st.init) this.genAssignTo({ kind: 'var', name: st.name, line: st.line }, st.init);
  }

  private arrayItems(st: Extract<Stmt, { kind: 'decl' }>): string {
    const size = st.size!;
    const items: string[] = [];
    let used = 0;
    if (st.initStr !== undefined) {
      items.push(...dbItems(st.initStr, false), '0');
      used = st.initStr.length + 1;
    } else if (st.initList) {
      for (const v of st.initList) {
        const k = constValue(v);
        if (k === null) fail(v.line, 'array starting values must be plain numbers or characters');
        if (st.type === 'char') checkChar(k, v.line);
        items.push(st.type === 'char' && v.kind === 'char' ? charLit(k) : String(k));
      }
      used = st.initList.length;
    }
    const rest = size - used;
    if (rest === 1) items.push('0');
    else if (rest > 1) items.push(`${rest} dup(0)`);
    return items.join(', ');
  }

  private findVar(name: string): GlobalVar | undefined {
    return this.fn?.vars.get(name) ?? this.globals.get(name);
  }

  private lookup(name: string, line: number): GlobalVar {
    const g = this.findVar(name);
    if (!g) fail(line, `variable '${name}' is not declared`);
    return g;
  }

  private lookupArray(name: string, line: number): GlobalVar {
    const g = this.lookup(name, line);
    if (g.size === undefined) fail(line, `'${name}' is not an array`);
    return g;
  }

  /** BX = byte offset of element `index` (does not touch AX when the index is simple). */
  private genIndexToBx(g: GlobalVar, index: Expr) {
    if (index.kind === 'num' && (index.value < 0 || index.value >= g.size!)) {
      const name = [...this.globals.entries()].find(([, v]) => v === g)?.[0] ?? g.asm;
      fail(index.line, `index ${index.value} is outside ${name}[${g.size}] (use 0 to ${g.size! - 1})`);
    }
    const s = this.simple(index);
    if (s !== null) this.emit(`mov bx, ${s}`);
    else {
      this.genExpr(index);
      this.emit('mov bx, ax');
    }
    if (g.type === 'int') this.emit('shl bx, 1');
  }

  /** Loads a variable or array element into AX. */
  private genLoad(target: Expr) {
    if (target.kind === 'index') {
      const g = this.lookupArray(target.name, target.line);
      this.genIndexToBx(g, target.index);
      if (g.type === 'int') this.emit(`mov ax, ${g.asm}[bx]`);
      else {
        this.emit(`mov al, ${g.asm}[bx]`);
        this.emit('cbw');
      }
      return;
    }
    this.genExpr(target);
  }

  /** Stores AX (or AL for chars) into a variable or array element. */
  private storeAx(target: Expr) {
    if (target.kind === 'var') {
      const g = this.lookup(target.name, target.line);
      if (g.size !== undefined) fail(target.line, `'${target.name}' is an array; use ${target.name}[i]`);
      if (g.local) {
        if (g.type === 'char') this.emit('cbw');
        this.emit(`mov ${g.asm}, ax`);
      } else this.emit(g.type === 'int' ? `mov ${g.asm}, ax` : `mov ${g.asm}, al`);
      return;
    }
    if (target.kind === 'index') {
      const g = this.lookupArray(target.name, target.line);
      const simpleIndex = this.simple(target.index) !== null;
      if (!simpleIndex) this.emit('push ax');
      this.genIndexToBx(g, target.index);
      if (!simpleIndex) this.emit('pop ax');
      this.emit(g.type === 'int' ? `mov ${g.asm}[bx], ax` : `mov ${g.asm}[bx], al`);
      return;
    }
    fail(target.line, 'only variables and array elements can be assigned');
  }

  /** An operand usable directly as a 16-bit source, or null. */
  private simple(e: Expr): string | null {
    if (e.kind === 'num') return this.regs ? hexWord(e.value) : String(e.value);
    if (e.kind === 'char') return charLit(e.value);
    if (e.kind === 'var') {
      const g = this.findVar(e.name);
      if (g && (g.type === 'int' || g.local) && g.size === undefined) return g.asm;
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
    if (this.fn) return this.genFuncReturn(st, true);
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

  /** Sets the flags for a comparison: cmp reg, x straight on a register variable. */
  private genCompare(e: Extract<Expr, { kind: 'binary' }>) {
    const l = this.regs ? this.simple(e.left) : null;
    if (l !== null && POOL.includes(l)) {
      const r = this.simple(e.right);
      if (r !== null) this.emit(`cmp ${l}, ${r}`);
      else {
        this.genExpr(e.right);
        this.emit(`cmp ${l}, ax`);
      }
      return;
    }
    this.emit(`cmp ax, ${this.genOperands(e.left, e.right)}`);
  }

  /** Falls through when e is true, jumps to falseL when false. */
  private genCond(e: Expr, falseL: string): void {
    if (e.kind === 'num' || e.kind === 'char') {
      if (e.value === 0) this.emit(`jmp ${falseL}`);
      return;
    }
    if (this.isCompare(e)) {
      this.genCompare(e);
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
      this.genCompare(e);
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
    if (e.kind === 'assign') {
      // register targets: mov cx, 0008H / add cx, si instead of going through AX
      const reg = this.regTarget(e.target);
      const s = reg ? this.simple(e.value) : null;
      // x = x + y / x = x - y on a register: add cx, y
      const v = e.value;
      if (
        reg && e.op === '=' && v.kind === 'binary' && (v.op === '+' || v.op === '-') &&
        v.left.kind === 'var' && e.target.kind === 'var' && v.left.name === e.target.name
      ) {
        const y = this.simple(v.right);
        if (y !== null) {
          this.emit(`${v.op === '+' ? 'add' : 'sub'} ${reg}, ${y}`);
          return;
        }
      }
      if (reg && s !== null && (e.op === '=' || e.op === '+=' || e.op === '-=')) {
        if (e.op === '=' && s !== reg) this.emit(`mov ${reg}, ${s}`);
        if (e.op === '+=') this.emit(`add ${reg}, ${s}`);
        if (e.op === '-=') this.emit(`sub ${reg}, ${s}`);
        return;
      }
    }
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
        if (g.type === 'int' || g.local) this.emit(`mov ax, ${g.asm}`);
        else {
          this.emit(`mov al, ${g.asm}`);
          this.emit('cbw');
        }
        return;
      }
      case 'index':
        return this.genLoad(e);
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
        fail((e as Expr).line, `${(e as Expr).kind} is not supported`);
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
      case '%': {
        // a register other than DX can be used directly; DX is overwritten by cwd
        const src = r === 'bx' || (this.regs && ['cx', 'si', 'di'].includes(r)) ? r : 'bx';
        if (src === 'bx' && r !== 'bx') this.emit(`mov bx, ${r}`);
        this.saving(['dx'], () => {
          if (e.op === '*') this.emit(this.regs ? `mul ${src}` : `imul ${src}`); // same low word
          else {
            this.emit('cwd');
            this.emit(`idiv ${src}`);
            if (e.op === '%') this.emit('mov ax, dx');
          }
        });
        return;
      }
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
    if (target.kind === 'var') {
      const g = this.lookup(target.name, target.line);
      if (g.size !== undefined) fail(target.line, `'${target.name}' is an array; assign to ${target.name}[i]`);
    }
    const outer = this.destReg;
    const reg = this.regTarget(target);
    if (reg && target.kind === 'var' && !exprNames(value).has(target.name)) this.destReg = reg;
    this.genExpr(value);
    this.destReg = outer;
    this.storeAx(target);
  }

  private genIncDec(e: Extract<Expr, { kind: 'incdec' }>, wantValue: boolean) {
    const ins = e.op === '++' ? 'inc' : 'dec';
    const t = e.target;
    let mem: string;
    let type: CType;
    if (t.kind === 'index') {
      const g = this.lookupArray(t.name, t.line);
      this.genIndexToBx(g, t.index);
      mem = `${g.asm}[bx]`;
      type = g.type;
    } else if (t.kind === 'var') {
      const g = this.lookup(t.name, e.line);
      if (g.size !== undefined) fail(e.line, `'${t.name}' is an array; use ${t.name}[i]${e.op}`);
      mem = g.reg ? g.asm : g.local ? `word ptr ${g.asm}` : g.asm;
      type = g.local ? 'int' : g.type;
    } else fail(e.line, `'${e.op}' needs a variable`);
    const load = () => {
      if (type === 'int') this.emit(`mov ax, ${mem}`);
      else {
        this.emit(`mov al, ${mem}`);
        this.emit('cbw');
      }
    };
    if (wantValue && !e.prefix) load();
    this.emit(`${ins} ${mem}`);
    if (wantValue && e.prefix) load();
  }

  // ---------- calls ----------
  private genCall(e: Extract<Expr, { kind: 'call' }>, wantValue: boolean) {
    if (BUILTINS.has(e.name)) {
      if (wantValue && !e.name.startsWith('getc')) fail(e.line, `${e.name} cannot be used as a value`);
      switch (e.name) {
        case 'printf':
          return this.genPrintf(e);
        case 'scanf':
          return this.genScanf(e);
        case 'putchar':
          return this.genPutchar(e);
        case 'getchar':
          this.argCount(e, 0);
          this.helpers.add('read_char');
          this.saving(['dx'], () => this.emit('call read_char'));
          return;
        case 'getch': // conio.h: wait for a key, not shown
        case 'getche': // conio.h: read a key and show it
          this.argCount(e, 0);
          this.emit(`mov ah, ${e.name === 'getch' ? 7 : 1}`);
          this.emit('int 21h');
          if (wantValue) this.emit('mov ah, 0');
          return;
        case 'puts':
          return this.genPuts(e);
        case 'gets':
          this.argCount(e, 1);
          return this.genReadStr(e.args[0], false, e.line);
        case 'fgets': {
          this.argCount(e, 3);
          const [buf, n, stream] = e.args;
          if (stream.kind !== 'var' || stream.name !== 'stdin') fail(e.line, 'fgets reads from stdin: fgets(name, 50, stdin)');
          const limit = n.kind === 'num' ? n.value : undefined;
          if (limit !== undefined && limit < 1) fail(e.line, 'fgets size must be at least 1');
          return this.genReadStr(buf, false, e.line, limit);
        }
      }
    }
    this.genUserCall(e, wantValue);
  }

  private argCount(e: Extract<Expr, { kind: 'call' }>, n: number) {
    if (e.args.length !== n) fail(e.line, `${e.name} takes ${n} value${n === 1 ? '' : 's'} but got ${e.args.length}`);
  }

  private charArray(arg: Expr, line: number): GlobalVar {
    const name = arg.kind === 'var' ? arg.name : arg.kind === 'unary' && arg.op === '&' && arg.arg.kind === 'var' ? arg.arg.name : null;
    const g = name ? this.findVar(name) : undefined;
    if (!g || g.size === undefined || g.type !== 'char') fail(line, '%s needs a char array, e.g. char name[20]');
    return g;
  }

  private printDl(dl: string) {
    if (this.lib) {
      this.emit(`putc ${dl}`);
      return;
    }
    this.saving(['dx'], () => {
      this.emit(`mov dl, ${dl}`);
      this.emit('mov ah, 2');
      this.emit('int 21h');
    });
  }

  private usePrintNum() {
    if (this.lib) this.libProcs.add('print_num');
    else this.helpers.add('print_num');
  }

  /** Moves to a new line after Enter: emu8086.inc input procs do not echo it. */
  private libNewline() {
    this.emit('putc 0Dh');
    this.emit('putc 0Ah');
  }

  private genPutchar(e: Extract<Expr, { kind: 'call' }>) {
    this.argCount(e, 1);
    const v = e.args[0];
    if (v.kind === 'char' || v.kind === 'num') {
      if (v.value === 10) {
        this.printDl('0Dh');
        this.printDl('0Ah');
      } else this.printDl(charLit(v.value));
      return;
    }
    this.genExpr(v);
    this.printDl('al');
  }

  private genPuts(e: Extract<Expr, { kind: 'call' }>) {
    this.argCount(e, 1);
    const v = e.args[0];
    if (v.kind === 'str') return this.printText(v.value + '\n');
    this.genPrintStr(this.charArray(v, e.line));
    this.printText('\n');
  }

  private genPrintStr(g: GlobalVar) {
    this.saving(this.lib ? ['si'] : ['si', 'dx'], () => {
      this.emit(`lea si, ${g.asm}`);
      if (this.lib) {
        this.libProcs.add('print_string');
        this.emit('call print_string');
        return;
      }
      this.helpers.add('print_str');
      this.emit('call print_str');
    });
  }

  /** Reads text into a char array. stopAtSpace: scanf %s; otherwise the whole line. */
  private genReadStr(arg: Expr, stopAtSpace: boolean, line: number, limit?: number) {
    const g = this.charArray(arg, line);
    const max = Math.min(limit ?? g.size!, g.size!) - 1;
    if (this.lib && !stopAtSpace) {
      // GET_STRING: DX = buffer size including the closing 0
      this.libProcs.add('get_string');
      this.saving(['di', 'dx'], () => {
        this.emit(`lea di, ${g.asm}`);
        this.emit(`mov dx, ${max + 1}`);
        this.emit('call get_string');
      });
      this.libNewline();
      return;
    }
    this.helpers.add('read_str');
    this.saving(['si', 'di', 'cx', 'dx'], () => {
      this.emit(`lea di, ${g.asm}`);
      this.emit(`mov cx, ${max}`);
      this.emit(`mov bl, ${stopAtSpace ? 1 : 0}`);
      this.emit('call read_str');
    });
  }

  private genScanf(e: Extract<Expr, { kind: 'call' }>) {
    const fmt = e.args[0];
    if (!fmt || fmt.kind !== 'str') fail(e.line, 'scanf needs a text format first, e.g. scanf("%d", &x)');
    const specs = parseFormat(fmt.value, e.line, 'scanf').filter((p) => p.kind === 'spec');
    const args = e.args.slice(1);
    if (args.length !== specs.length)
      fail(e.line, `scanf needs ${specs.length} variable${specs.length === 1 ? '' : 's'} for its format but got ${args.length}`);
    specs.forEach((sp, i) => {
      const a = args[i];
      if (sp.kind !== 'spec') return;
      if (sp.spec === 's' || sp.spec === 'line') return this.genReadStr(a, sp.spec === 's', e.line);
      let target: Expr;
      if (a.kind === 'unary' && a.op === '&') target = a.arg;
      else if (this.autofix && (a.kind === 'var' || a.kind === 'index')) {
        // forgot the &: read into the variable anyway
        target = a;
        this.fixes.push({ line: e.line, message: `added missing & before ${a.name}` });
      } else {
        const shown = a.kind === 'var' || a.kind === 'index' ? (a.kind === 'var' ? a.name : `${a.name}[...]`) : 'the variable';
        fail(e.line, `scanf needs '&' before ${shown}, e.g. &${a.kind === 'var' ? a.name : 'x'}`);
      }
      const reg = this.regTarget(target);
      const outer = this.destReg;
      this.destReg = reg;
      if (sp.spec === 'd' && this.lib) {
        // SCAN_NUM leaves the number in CX
        this.libProcs.add('scan_num');
        let stored = false;
        this.saving(['cx'], () => {
          this.emit('call scan_num');
          if (reg) {
            if (reg !== 'cx') this.emit(`mov ${reg}, cx`);
            stored = true;
          } else this.emit('mov ax, cx');
        });
        this.libNewline();
        this.destReg = outer;
        if (!stored) this.storeAx(target);
        return;
      }
      this.saving(sp.spec === 'd' ? ['cx', 'dx'] : ['dx'], () => {
        if (sp.spec === 'd') {
          this.helpers.add('read_num');
          this.emit('call read_num');
        } else {
          this.helpers.add('read_char');
          this.emit('call read_char');
        }
      });
      this.destReg = outer;
      this.storeAx(target);
    });
  }

  private printText(text: string) {
    if (text === '') return;
    if (this.lib) return this.printTextLib(text);
    this.printTextDos(text);
  }

  /** int 21h / 09h strings from the data section. */
  private printTextDos(text: string) {
    this.saving(['dx'], () => this.printTextDosRaw(text));
  }

  private printTextDosRaw(text: string) {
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

  /** emu8086.inc: PRINT 'text' / PRINTN 'text' (adds a new line) / PUTC for a lone new line. */
  private printTextLib(text: string) {
    const lines = text.split('\n');
    lines.forEach((part, i) => {
      const newline = i < lines.length - 1;
      if (part === '') {
        if (newline) this.libNewline();
        return;
      }
      const q = libQuote(part);
      if (q === null) {
        // characters a macro argument cannot carry: fall back to a db string
        this.printTextDos(newline ? part + '\n' : part);
        return;
      }
      this.emit(`${newline ? 'printn' : 'print'} ${q}`);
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
          this.usePrintNum();
          this.saving(this.lib ? [] : ['cx', 'dx'], () => this.emit('call print_num'));
          break;
        case 'c':
          if (v.kind === 'char') this.printDl(charLit(v.value));
          else {
            this.genExpr(v);
            this.printDl('al');
          }
          break;
        case 's':
          if (v.kind === 'str') this.printText(v.value);
          else this.genPrintStr(this.charArray(v, e.line));
          break;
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
    const m = rest.match(/^%(d|i|c|s)/) ?? (fn === 'scanf' ? rest.match(/^%(\[\^\n\])/) : null);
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

/** Drops mov ax, X right after mov X, ax: AX already holds it. */
function peephole(lines: string[]): string[] {
  const out: string[] = [];
  for (const l of lines) {
    const m = l.trim().match(/^mov ax, (.+)$/);
    const prev = out.length ? out[out.length - 1].trim() : '';
    if (m && prev === `mov ${m[1]}, ax`) continue;
    out.push(l);
  }
  return out;
}

/** 16-bit number in the 0008H style. */
export function hexWord(n: number): string {
  const h = (n & 0xffff).toString(16).toUpperCase().padStart(4, '0');
  return (/^[A-F]/.test(h) ? '0' : '') + h + 'H';
}

/** Variable and array names an expression mentions. */
function exprNames(e: Expr, out = new Set<string>()): Set<string> {
  switch (e.kind) {
    case 'var':
      out.add(e.name);
      break;
    case 'index':
      out.add(e.name);
      exprNames(e.index, out);
      break;
    case 'unary':
      exprNames(e.arg, out);
      break;
    case 'binary':
    case 'logical':
      exprNames(e.left, out);
      exprNames(e.right, out);
      break;
    case 'assign':
      exprNames(e.target, out);
      exprNames(e.value, out);
      break;
    case 'incdec':
      exprNames(e.target, out);
      break;
    case 'call':
      e.args.forEach((a) => exprNames(a, out));
      break;
  }
  return out;
}

function stmtNames(st: Stmt | undefined, out: Set<string>): void {
  if (!st) return;
  switch (st.kind) {
    case 'decl':
      out.add(st.name);
      if (st.init) exprNames(st.init, out);
      st.initList?.forEach((v) => exprNames(v, out));
      return;
    case 'expr':
      exprNames(st.expr, out);
      return;
    case 'if':
      exprNames(st.cond, out);
      stmtNames(st.then, out);
      stmtNames(st.else, out);
      return;
    case 'while':
    case 'doWhile':
      exprNames(st.cond, out);
      stmtNames(st.body, out);
      return;
    case 'for':
      stmtNames(st.init, out);
      if (st.cond) exprNames(st.cond, out);
      if (st.step) exprNames(st.step, out);
      stmtNames(st.body, out);
      return;
    case 'return':
      if (st.value) exprNames(st.value, out);
      return;
    case 'block':
      st.body.forEach((s) => stmtNames(s, out));
      return;
  }
}

/** True when the statement gives `name` a value before anything reads it (x = ..., scanf("%d", &x)). */
function writesFirst(st: Stmt, name: string): boolean {
  if (st.kind === 'for') return st.init !== undefined && writesFirst(st.init, name);
  if (st.kind !== 'expr') return false;
  const e = st.expr;
  if (e.kind === 'assign' && e.op === '=' && e.target.kind === 'var' && e.target.name === name)
    return !exprNames(e.value).has(name);
  if (e.kind === 'call' && e.name === 'scanf') {
    const others = new Set<string>();
    let found = false;
    for (const a of e.args.slice(1)) {
      const v = a.kind === 'unary' && a.op === '&' ? a.arg : a; // also scanf("%d", x) (auto-correct adds &)
      if (v.kind === 'var' && v.name === name) found = true;
      else exprNames(a, others);
    }
    return found && !others.has(name);
  }
  return false;
}

/** Quotes text for a PRINT/PRINTN argument, or null if it cannot be one. */
function libQuote(text: string): string | null {
  if (![...text].every((c) => c.charCodeAt(0) >= 32 && c.charCodeAt(0) < 127)) return null;
  if (!text.includes("'")) return `'${text}'`;
  if (!text.includes('"')) return `"${text}"`;
  return null;
}

type LibProc = 'scan_num' | 'print_num' | 'print_string' | 'get_string';
const LIB_ORDER: LibProc[] = ['scan_num', 'print_num', 'print_string', 'get_string'];
const LIB_DEFINES: Record<LibProc, string[]> = {
  scan_num: ['define_scan_num'],
  print_num: ['define_print_num', 'define_print_num_uns'], // PRINT_NUM calls PRINT_NUM_UNS
  print_string: ['define_print_string'],
  get_string: ['define_get_string'],
};

function checkChar(v: number, line: number) {
  if (v < -128 || v > 255) fail(line, `${v} does not fit in a char (use -128 to 255)`);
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
