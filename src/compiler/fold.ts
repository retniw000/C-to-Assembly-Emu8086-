// Fewer instructions: work out constant parts of expressions ahead of time
// (8 / 4 -> 2, x * 1 -> x, -(5) -> -5), with the same 16-bit signed results the 8086 gives.

import type { Expr, FuncDecl, Program, Stmt } from './ast';

const wrap16 = (n: number) => ((((n & 0xffff) ^ 0x8000) - 0x8000) | 0);
const isConst = (e: Expr): e is Extract<Expr, { kind: 'num' | 'char' }> => e.kind === 'num' || e.kind === 'char';
/** Has no effect when evaluated, so it may be dropped (x * 0). */
const pure = (e: Expr): boolean =>
  e.kind === 'num' || e.kind === 'char' || e.kind === 'var' || (e.kind === 'index' && pure(e.index));

export function foldExpr(e: Expr): Expr {
  switch (e.kind) {
    case 'unary': {
      const arg = foldExpr(e.arg);
      if (e.op === '-' && isConst(arg)) return { kind: 'num', value: wrap16(-arg.value), line: e.line };
      if (e.op === '+' && arg.kind !== 'str') return arg;
      return { ...e, arg };
    }
    case 'binary': {
      const left = foldExpr(e.left);
      const right = foldExpr(e.right);
      const num = (value: number): Expr => ({ kind: 'num', value: wrap16(value), line: e.line });
      if (isConst(left) && isConst(right)) {
        const a = left.value;
        const b = right.value;
        switch (e.op) {
          case '+': return num(a + b);
          case '-': return num(a - b);
          case '*': return num(Math.imul(a, b));
          case '/': if (b !== 0) return num(Math.trunc(a / b)); break;
          case '%': if (b !== 0) return num(a % b); break;
        }
      }
      const is = (x: Expr, v: number) => x.kind === 'num' && x.value === v;
      if ((e.op === '+' || e.op === '-') && is(right, 0)) return left;
      if (e.op === '+' && is(left, 0)) return right;
      if ((e.op === '*' || e.op === '/') && is(right, 1)) return left;
      if (e.op === '*' && is(left, 1)) return right;
      if (e.op === '*' && ((is(right, 0) && pure(left)) || (is(left, 0) && pure(right)))) return num(0);
      return { ...e, left, right };
    }
    case 'logical':
      return { ...e, left: foldExpr(e.left), right: foldExpr(e.right) };
    case 'index':
      return { ...e, index: foldExpr(e.index) };
    case 'assign':
      return { ...e, target: foldExpr(e.target), value: foldExpr(e.value) };
    case 'incdec':
      return { ...e, target: foldExpr(e.target) };
    case 'call':
      return { ...e, args: e.args.map(foldExpr) };
    default:
      return e;
  }
}

export function foldStmt(s: Stmt): Stmt {
  switch (s.kind) {
    case 'decl':
      return { ...s, init: s.init && foldExpr(s.init), initList: s.initList?.map(foldExpr) };
    case 'expr':
      return { ...s, expr: foldExpr(s.expr) };
    case 'if':
      return { ...s, cond: foldExpr(s.cond), then: foldStmt(s.then), else: s.else && foldStmt(s.else) };
    case 'while':
    case 'doWhile':
      return { ...s, cond: foldExpr(s.cond), body: foldStmt(s.body) };
    case 'for':
      return {
        ...s,
        init: s.init && foldStmt(s.init),
        cond: s.cond && foldExpr(s.cond),
        step: s.step && foldExpr(s.step),
        body: foldStmt(s.body),
      };
    case 'return':
      return { ...s, value: s.value && foldExpr(s.value) };
    case 'block':
      return { ...s, body: s.body.map(foldStmt) };
    default:
      return s;
  }
}

export function foldProgram(p: Program): Program {
  return {
    functions: p.functions.map((f: FuncDecl) => ({ ...f, body: f.body.map(foldStmt) })),
    body: p.body.map(foldStmt),
  };
}
