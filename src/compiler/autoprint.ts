// When the C code prints nothing, add printf lines for its variables at the end,
// so the program shows its results on emu8086's screen.

import type { Expr, Program, Stmt } from './ast';

const OUTPUT = new Set(['printf', 'puts', 'putchar']);

function exprPrints(e: Expr): boolean {
  switch (e.kind) {
    case 'call':
      return OUTPUT.has(e.name) || e.args.some(exprPrints);
    case 'unary':
      return exprPrints(e.arg);
    case 'binary':
    case 'logical':
      return exprPrints(e.left) || exprPrints(e.right);
    case 'assign':
      return exprPrints(e.value);
    default:
      return false;
  }
}

function stmtPrints(s: Stmt | undefined): boolean {
  if (!s) return false;
  switch (s.kind) {
    case 'expr':
      return exprPrints(s.expr);
    case 'decl':
      return !!s.init && exprPrints(s.init);
    case 'if':
      return stmtPrints(s.then) || stmtPrints(s.else);
    case 'while':
    case 'doWhile':
    case 'for':
      return stmtPrints(s.body);
    case 'block':
      return s.body.some(stmtPrints);
    default:
      return false;
  }
}

/** Plain variables of the main program in the order they are declared. */
function variables(body: Stmt[]): Extract<Stmt, { kind: 'decl' }>[] {
  const out: Extract<Stmt, { kind: 'decl' }>[] = [];
  const seen = new Set<string>();
  const walk = (s: Stmt | undefined) => {
    if (!s) return;
    if (s.kind === 'decl') {
      if (!seen.has(s.name)) {
        seen.add(s.name);
        if (s.size === undefined) out.push(s);
      }
    } else if (s.kind === 'block') s.body.forEach(walk);
    else if (s.kind === 'if') {
      walk(s.then);
      walk(s.else);
    } else if (s.kind === 'while' || s.kind === 'doWhile') walk(s.body);
    else if (s.kind === 'for') {
      walk(s.init);
      walk(s.body);
    }
  };
  body.forEach(walk);
  return out;
}

/** Returns the program with print lines added (and their names), or unchanged if it already prints. */
export function addPrints(p: Program): { program: Program; printed: string[] } {
  if (p.body.some(stmtPrints) || p.functions.some((f) => f.body.some(stmtPrints))) return { program: p, printed: [] };
  const vars = variables(p.body);
  if (!vars.length) return { program: p, printed: [] };
  const line = Math.max(...p.body.map((s) => s.line), 1);
  const prints: Stmt[] = vars.map((v) => ({
    kind: 'expr',
    line,
    expr: {
      kind: 'call',
      name: 'printf',
      line,
      args: [
        { kind: 'str', value: `${v.name} = ${v.type === 'char' ? '%c' : '%d'}\n`, line },
        { kind: 'var', name: v.name, line },
      ],
    },
  }));
  // before a final return so the prints still run
  const body = [...p.body];
  let at = body.length;
  while (at > 0 && body[at - 1].kind === 'return') at--;
  body.splice(at, 0, ...prints);
  return { program: { ...p, body }, printed: vars.map((v) => v.name) };
}
