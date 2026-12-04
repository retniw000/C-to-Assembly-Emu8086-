import { addPrints } from './autoprint';
import { fixError, fixSource, fixTokens, type Fix } from './autofix';
import { Generator } from './codegen';
import { CompileError } from './errors';
import { foldProgram } from './fold';
import { fixLongJumps } from './jumps';
import { parse } from './parser';
import { wrap, type Template } from './templates';
import { tokenize, type Token } from './tokens';

export type { Template, Fix };

export type CompileResult =
  | {
      ok: true;
      asm: string;
      /** Mistakes corrected by auto-correct. */
      fixes: Fix[];
      /** Variables printed at the end because the C code prints nothing. */
      printed: string[];
    }
  | { ok: false; error: { line: number; col: number; message: string }; fixes: Fix[] };

export interface CompileOptions {
  template: Template;
  /** Use emu8086.inc for input/output (much shorter output). Default false. */
  lib?: boolean;
  /** Keep variables in registers (CX, DX, SI, DI) instead of memory. Default false. */
  regs?: boolean;
  /** Correct common C mistakes (missing ; ) }, prinft, missing &, ...) instead of stopping. Default false. */
  autofix?: boolean;
  /** When the C code prints nothing, print its variables at the end. Default false. */
  autoPrint?: boolean;
  /** Work out constant parts ahead of time (8 / 4 -> 2). Default false. */
  fold?: boolean;
}

const MAX_FIXES = 40;

export function compile(source: string, opts: CompileOptions): CompileResult {
  const fixes: Fix[] = [];
  const failed = (e: unknown): CompileResult => {
    if (e instanceof CompileError) return { ok: false, error: { line: e.line, col: e.col, message: e.message }, fixes };
    return { ok: false, error: { line: 0, col: 0, message: `Internal error: ${(e as Error).message}` }, fixes };
  };

  // split into tokens, repairing the text if that fails (missing closing ")
  let src = source;
  let tokens: Token[] | null = null;
  for (let n = 0; !tokens; n++) {
    try {
      tokens = tokenize(src);
    } catch (e) {
      const fixed = opts.autofix && n < MAX_FIXES && e instanceof CompileError ? fixSource(src, e, fixes) : null;
      if (fixed === null) return failed(e);
      src = fixed;
    }
  }
  let toks: Token[] = tokens;
  if (opts.autofix) toks = fixTokens(toks, fixes);

  // parse and generate, repairing what each error points at
  let lastError = '';
  for (let n = 0; ; n++) {
    try {
      let program = parse(toks);
      if (opts.fold) program = foldProgram(program);
      let printed: string[] = [];
      if (opts.autoPrint) ({ program, printed } = addPrints(program));
      const gen = new Generator(program, opts.lib ?? false, opts.regs ?? false, opts.autofix ?? false);
      const parts = gen.generate();
      const asm = fixLongJumps(wrap(parts, opts.template).split('\n')).join('\n');
      const all = [...fixes, ...gen.fixes].sort((a, b) => a.line - b.line);
      return { ok: true, asm, fixes: all, printed };
    } catch (e) {
      // the same error again means the last repair did not help: stop
      const key = e instanceof CompileError ? `${e.line}:${e.col}:${e.message}` : '';
      const repeated = key === lastError;
      lastError = key;
      const fixed: Token[] | null =
        opts.autofix && !repeated && n < MAX_FIXES && e instanceof CompileError ? fixError(e, toks, fixes) : null;
      if (fixed === null) return failed(e);
      toks = fixed;
    }
  }
}
