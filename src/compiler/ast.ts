export type CType = 'int' | 'char';

export interface Program {
  functions: FuncDecl[];
  body: Stmt[];
}

export interface FuncDecl {
  name: string;
  returnType: CType | 'void';
  params: { name: string; type: CType }[];
  body: Stmt[];
  line: number;
}

interface Node {
  line: number;
}

export type Stmt =
  | (Node & {
      kind: 'decl';
      type: CType;
      name: string;
      size?: number;
      init?: Expr;
      initList?: Expr[];
      initStr?: string;
    })
  | (Node & { kind: 'expr'; expr: Expr })
  | (Node & { kind: 'if'; cond: Expr; then: Stmt; else?: Stmt })
  | (Node & { kind: 'while'; cond: Expr; body: Stmt })
  | (Node & { kind: 'doWhile'; cond: Expr; body: Stmt })
  | (Node & { kind: 'for'; init?: Stmt; cond?: Expr; step?: Expr; body: Stmt })
  | (Node & { kind: 'break' })
  | (Node & { kind: 'continue' })
  | (Node & { kind: 'return'; value?: Expr })
  | (Node & { kind: 'block'; body: Stmt[] })
  | (Node & { kind: 'empty' });

export type AssignOp = '=' | '+=' | '-=' | '*=' | '/=' | '%=';
export type BinOp = '+' | '-' | '*' | '/' | '%' | '==' | '!=' | '<' | '<=' | '>' | '>=';

export type Expr =
  | (Node & { kind: 'num'; value: number })
  | (Node & { kind: 'char'; value: number })
  | (Node & { kind: 'str'; value: string })
  | (Node & { kind: 'var'; name: string })
  | (Node & { kind: 'index'; name: string; index: Expr })
  | (Node & { kind: 'unary'; op: '-' | '!' | '&' | '+'; arg: Expr })
  | (Node & { kind: 'binary'; op: BinOp; left: Expr; right: Expr })
  | (Node & { kind: 'logical'; op: '&&' | '||'; left: Expr; right: Expr })
  | (Node & { kind: 'assign'; op: AssignOp; target: Expr; value: Expr })
  | (Node & { kind: 'incdec'; op: '++' | '--'; prefix: boolean; target: Expr })
  | (Node & { kind: 'call'; name: string; args: Expr[] });
