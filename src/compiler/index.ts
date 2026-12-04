import { Generator } from './codegen';
import { CompileError } from './errors';
import { fixLongJumps } from './jumps';
import { parse } from './parser';
import { wrap, type Template } from './templates';
import { tokenize } from './tokens';

export type { Template };

export type CompileResult =
  | { ok: true; asm: string }
  | { ok: false; error: { line: number; col: number; message: string } };

export interface CompileOptions {
  template: Template;
  /** Use emu8086.inc for input/output (much shorter output). Default false. */
  lib?: boolean;
}

export function compile(source: string, opts: CompileOptions): CompileResult {
  try {
    const program = parse(tokenize(source));
    const parts = new Generator(program, opts.lib ?? false).generate();
    const asm = fixLongJumps(wrap(parts, opts.template).split('\n')).join('\n');
    return { ok: true, asm };
  } catch (e) {
    if (e instanceof CompileError) return { ok: false, error: { line: e.line, col: e.col, message: e.message } };
    return { ok: false, error: { line: 0, col: 0, message: `Internal error: ${(e as Error).message}` } };
  }
}
