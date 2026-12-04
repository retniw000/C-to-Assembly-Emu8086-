import { Generator } from './codegen';
import { CompileError } from './errors';
import { parse } from './parser';
import { wrap, type Template } from './templates';
import { tokenize } from './tokens';

export type { Template };

export type CompileResult =
  | { ok: true; asm: string }
  | { ok: false; error: { line: number; col: number; message: string } };

export function compile(source: string, opts: { template: Template }): CompileResult {
  try {
    const program = parse(tokenize(source));
    const parts = new Generator(program).generate();
    return { ok: true, asm: wrap(parts, opts.template) };
  } catch (e) {
    if (e instanceof CompileError) return { ok: false, error: { line: e.line, col: e.col, message: e.message } };
    return { ok: false, error: { line: 0, col: 0, message: `Internal error: ${(e as Error).message}` } };
  }
}
