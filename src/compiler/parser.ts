import type { AssignOp, BinOp, CType, Expr, FuncDecl, Program, Stmt } from './ast';
import { CompileError } from './errors';
import type { Token } from './tokens';

const UNSUPPORTED_KW: Record<string, string> = {
  float: 'float', double: 'double', long: 'long', short: 'short', unsigned: 'unsigned',
  signed: 'signed', struct: 'struct', union: 'union', enum: 'enum', typedef: 'typedef',
  switch: 'switch', case: 'switch', default: 'switch', goto: 'goto', sizeof: 'sizeof',
  static: 'static', const: 'const', extern: 'extern', bool: 'bool', string: 'string',
};

const ASSIGN_OPS = new Set(['=', '+=', '-=', '*=', '/=', '%=']);

export function parse(tokens: Token[]): Program {
  let pos = 0;
  const functions: FuncDecl[] = [];
  const body: Stmt[] = [];
  let mainBody: Stmt[] | null = null;

  const peek = (o = 0) => tokens[Math.min(pos + o, tokens.length - 1)];
  const next = () => tokens[pos++];
  const is = (v: string, o = 0) => {
    const t = peek(o);
    return (t.kind === 'punct' || t.kind === 'keyword') && t.value === v;
  };
  const err = (t: Token, msg: string): never => {
    throw new CompileError(t.line, t.col, msg);
  };
  const describe = (t: Token) => (t.kind === 'eof' ? 'end of code' : `'${t.value}'`);

  const expect = (v: string): Token => {
    if (is(v)) return next();
    // a missing ';' belongs to the line before the next token
    if (v === ';' && pos > 0) {
      const prev = tokens[pos - 1];
      throw new CompileError(prev.line, prev.col, "expected ';'");
    }
    return err(peek(), `expected '${v}' but found ${describe(peek())}`);
  };
  const expectIdent = (): Token => {
    const t = peek();
    if (t.kind !== 'ident') {
      if (t.kind === 'keyword' && UNSUPPORTED_KW[t.value]) err(t, `${UNSUPPORTED_KW[t.value]} is not supported`);
      err(t, `expected a name but found ${describe(t)}`);
    }
    return next();
  };

  const checkUnsupported = () => {
    const t = peek();
    if (t.kind === 'keyword' && UNSUPPORTED_KW[t.value]) err(t, `${UNSUPPORTED_KW[t.value]} is not supported`);
    if (t.kind === 'punct' && (t.value === '?' || t.value === '->' || t.value === '.'))
      err(t, `'${t.value}' is not supported`);
    if (t.kind === 'punct' && ['<<', '>>', '<<=', '>>=', '&=', '|=', '^=', '~', '^', '|'].includes(t.value))
      err(t, `the '${t.value}' operator is not supported`);
  };

  const isType = () => is('int') || is('char') || is('void');

  // ---------- expressions ----------
  function parseExpr(): Expr {
    return parseAssign();
  }

  function parseAssign(): Expr {
    const left = parseOr();
    const t = peek();
    if (t.kind === 'punct' && ASSIGN_OPS.has(t.value)) {
      next();
      if (left.kind !== 'var' && left.kind !== 'index') err(t, 'left side of assignment must be a variable');
      const value = parseAssign();
      return { kind: 'assign', op: t.value as AssignOp, target: left, value, line: t.line };
    }
    return left;
  }

  function parseOr(): Expr {
    let left = parseAnd();
    while (is('||')) {
      const t = next();
      left = { kind: 'logical', op: '||', left, right: parseAnd(), line: t.line };
    }
    return left;
  }

  function parseAnd(): Expr {
    let left = parseEquality();
    while (is('&&')) {
      const t = next();
      left = { kind: 'logical', op: '&&', left, right: parseEquality(), line: t.line };
    }
    return left;
  }

  function binLevel(ops: string[], sub: () => Expr): () => Expr {
    return () => {
      let left = sub();
      for (;;) {
        checkUnsupported();
        const t = peek();
        if (t.kind === 'punct' && ops.includes(t.value)) {
          next();
          left = { kind: 'binary', op: t.value as BinOp, left, right: sub(), line: t.line };
        } else return left;
      }
    };
  }

  const parseMul = binLevel(['*', '/', '%'], () => parseUnary());
  const parseAdd = binLevel(['+', '-'], parseMul);
  const parseRel = binLevel(['<', '<=', '>', '>='], parseAdd);
  const parseEquality = binLevel(['==', '!='], parseRel);

  function parseUnary(): Expr {
    checkUnsupported();
    const t = peek();
    if (t.kind === 'punct') {
      if (t.value === '-' || t.value === '!' || t.value === '+' || t.value === '&') {
        next();
        const arg = parseUnary();
        if (t.value === '-' && arg.kind === 'num') return { ...arg, value: -arg.value };
        if (t.value === '+') return arg;
        if (t.value === '&' && arg.kind !== 'var' && arg.kind !== 'index')
          err(t, "'&' can only be used on a variable");
        return { kind: 'unary', op: t.value, arg, line: t.line };
      }
      if (t.value === '++' || t.value === '--') {
        next();
        const target = parseUnary();
        if (target.kind !== 'var' && target.kind !== 'index') err(t, `'${t.value}' needs a variable`);
        return { kind: 'incdec', op: t.value, prefix: true, target, line: t.line };
      }
      if (t.value === '*') err(t, 'pointers are not supported');
      if (t.value === '(' && (is('int', 1) || is('char', 1))) err(t, 'type casts are not supported');
    }
    return parsePostfix();
  }

  function parsePostfix(): Expr {
    let e = parsePrimary();
    for (;;) {
      const t = peek();
      if (t.kind === 'punct' && (t.value === '++' || t.value === '--')) {
        next();
        if (e.kind !== 'var' && e.kind !== 'index') err(t, `'${t.value}' needs a variable`);
        e = { kind: 'incdec', op: t.value, prefix: false, target: e, line: t.line };
      } else if (t.kind === 'punct' && t.value === '[') {
        if (e.kind !== 'var') err(t, 'only named arrays can be indexed');
        next();
        const index = parseExpr();
        expect(']');
        e = { kind: 'index', name: (e as { name: string }).name, index, line: t.line };
      } else return e;
    }
  }

  function parsePrimary(): Expr {
    checkUnsupported();
    const t = next();
    switch (t.kind) {
      case 'number':
        return { kind: 'num', value: Number(t.value), line: t.line };
      case 'char':
        return { kind: 'char', value: t.value.charCodeAt(0), line: t.line };
      case 'string':
        return { kind: 'str', value: t.value, line: t.line };
      case 'ident': {
        if (is('(')) {
          next();
          const args: Expr[] = [];
          if (!is(')')) {
            do args.push(parseAssign());
            while (is(',') && next());
          }
          expect(')');
          return { kind: 'call', name: t.value, args, line: t.line };
        }
        return { kind: 'var', name: t.value, line: t.line };
      }
      case 'punct':
        if (t.value === '(') {
          const e = parseExpr();
          expect(')');
          return e;
        }
        break;
    }
    return err(t, `unexpected ${describe(t)}`);
  }

  // ---------- statements ----------
  function parseDecl(type: CType): Stmt[] {
    const out: Stmt[] = [];
    do {
      if (is('*')) err(peek(), 'pointers are not supported');
      const nameTok = expectIdent();
      const st: Extract<Stmt, { kind: 'decl' }> = { kind: 'decl', type, name: nameTok.value, line: nameTok.line };
      if (is('[')) {
        const b = next();
        if (peek().kind !== 'number') err(b, `array '${nameTok.value}' needs a size, e.g. ${nameTok.value}[10]`);
        st.size = Number(next().value);
        if (st.size <= 0) err(b, 'array size must be at least 1');
        expect(']');
        if (is('[')) err(peek(), '2D arrays are not supported');
      }
      if (is('=')) {
        const eq = next();
        if (st.size !== undefined) {
          if (peek().kind === 'string') {
            if (type !== 'char') err(eq, 'only char arrays can hold a string');
            st.initStr = next().value;
            if (st.initStr.length + 1 > st.size)
              err(eq, `"${st.initStr}" needs ${st.initStr.length + 1} chars but ${nameTok.value} has ${st.size}`);
          } else {
            expect('{');
            st.initList = [];
            if (!is('}')) {
              do st.initList.push(parseAssign());
              while (is(',') && next() && !is('}'));
            }
            expect('}');
            if (st.initList.length > st.size) err(eq, `too many values for ${nameTok.value}[${st.size}]`);
          }
        } else {
          if (peek().kind === 'string') err(eq, `use an array for text: char ${nameTok.value}[50] = "...";`);
          st.init = parseAssign();
        }
      }
      out.push(st);
    } while (is(',') && next());
    expect(';');
    return out;
  }

  function parseStmt(): Stmt[] {
    checkUnsupported();
    const t = peek();
    if (is('int') || is('char')) {
      next();
      return parseDecl(t.value as CType);
    }
    if (is('void')) err(t, 'void variables are not allowed');
    if (is('{')) {
      next();
      const inner: Stmt[] = [];
      while (!is('}')) {
        if (peek().kind === 'eof') err(t, "this '{' is never closed");
        inner.push(...parseStmt());
      }
      next();
      return [{ kind: 'block', body: inner, line: t.line }];
    }
    if (is(';')) {
      next();
      return [{ kind: 'empty', line: t.line }];
    }
    if (is('if')) {
      next();
      expect('(');
      const cond = parseExpr();
      expect(')');
      const then = one(parseStmt());
      let els: Stmt | undefined;
      if (is('else')) {
        next();
        els = one(parseStmt());
      }
      return [{ kind: 'if', cond, then, else: els, line: t.line }];
    }
    if (is('while')) {
      next();
      expect('(');
      const cond = parseExpr();
      expect(')');
      return [{ kind: 'while', cond, body: one(parseStmt()), line: t.line }];
    }
    if (is('do')) {
      next();
      const b = one(parseStmt());
      expect('while');
      expect('(');
      const cond = parseExpr();
      expect(')');
      expect(';');
      return [{ kind: 'doWhile', cond, body: b, line: t.line }];
    }
    if (is('for')) {
      next();
      expect('(');
      let init: Stmt | undefined;
      if (is('int') || is('char')) {
        const ty = next().value as CType;
        const decls = parseDecl(ty);
        init = decls.length === 1 ? decls[0] : { kind: 'block', body: decls, line: t.line };
      } else if (is(';')) next();
      else {
        const e = parseExpr();
        init = { kind: 'expr', expr: e, line: t.line };
        expect(';');
      }
      const cond = is(';') ? undefined : parseExpr();
      expect(';');
      const step = is(')') ? undefined : parseExpr();
      expect(')');
      return [{ kind: 'for', init, cond, step, body: one(parseStmt()), line: t.line }];
    }
    if (is('break') || is('continue')) {
      next();
      expect(';');
      return [{ kind: t.value as 'break' | 'continue', line: t.line }];
    }
    if (is('return')) {
      next();
      const value = is(';') ? undefined : parseExpr();
      expect(';');
      return [{ kind: 'return', value, line: t.line }];
    }
    if (is('else')) err(t, "'else' without a matching 'if'");
    const expr = parseExpr();
    expect(';');
    return [{ kind: 'expr', expr, line: t.line }];
  }

  const one = (s: Stmt[]): Stmt => (s.length === 1 ? s[0] : { kind: 'block', body: s, line: s[0].line });

  function parseFunction(retType: CType | 'void', nameTok: Token) {
    expect('(');
    const params: FuncDecl['params'] = [];
    if (is('void') && is(')', 1)) next();
    if (!is(')')) {
      do {
        const pt = peek();
        if (!(is('int') || is('char'))) {
          checkUnsupported();
          err(pt, `expected a parameter type (int or char) but found ${describe(pt)}`);
        }
        const type = next().value as CType;
        if (is('*')) err(peek(), 'pointers are not supported');
        const pn = expectIdent();
        if (is('[')) err(peek(), 'array parameters are not supported (use a global array)');
        params.push({ name: pn.value, type });
      } while (is(',') && next());
    }
    expect(')');
    if (is(';')) {
      // prototype: ignore
      next();
      return;
    }
    if (!is('{')) err(peek(), `expected '{' to start the body of ${nameTok.value}`);
    const block = one(parseStmt());
    const fbody = block.kind === 'block' ? block.body : [block];
    if (nameTok.value === 'main') {
      if (mainBody) err(nameTok, 'main is defined twice');
      mainBody = fbody;
      return;
    }
    if (functions.some((f) => f.name === nameTok.value)) err(nameTok, `function '${nameTok.value}' is defined twice`);
    functions.push({ name: nameTok.value, returnType: retType, params, body: fbody, line: nameTok.line });
  }

  while (peek().kind !== 'eof') {
    if (isType() && peek(1).kind === 'ident' && is('(', 2)) {
      const ty = next().value as CType | 'void';
      parseFunction(ty, next());
      continue;
    }
    // "main()" without a type
    if (peek().kind === 'ident' && peek().value === 'main' && is('(', 1) && is(')', 2) && is('{', 3)) {
      parseFunction('int', next());
      continue;
    }
    body.push(...parseStmt());
  }

  if (mainBody) {
    // top-level declarations stay as globals, main's body is the program
    const globals = body.filter((s) => s.kind === 'decl');
    const stray = body.find((s) => s.kind !== 'decl' && s.kind !== 'empty');
    if (stray) err({ ...tokens[0], line: stray.line, col: 1 }, 'statements outside main are not allowed when main exists');
    return { functions, body: [...globals, ...(mainBody as Stmt[])] };
  }
  return { functions, body };
}
