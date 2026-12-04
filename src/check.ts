// Self-check: run the generated assembly in the built-in 8086 emulator before showing it.
// If the short version (emu8086.inc / registers / folding) crashes or prints something different
// from the plain self-contained version, the plain version is shown instead.

import { compile, type CompileOptions, type CompileResult } from './compiler';
import { NeedInput, runAsm, StepLimit } from './emulator/emu8086';

export type RunStatus = 'done' | 'input' | 'loop' | 'error';

export interface RunInfo {
  status: RunStatus;
  /** What the program printed, with CR LF turned into new lines. */
  screen: string;
  raw: string;
  message: string;
  regs: Record<'ax' | 'bx' | 'cx' | 'dx' | 'si' | 'di', number>;
  steps: number;
}

const NO_REGS = { ax: 0, bx: 0, cx: 0, dx: 0, si: 0, di: 0 };

/** Keys typed for the self-check when the input box is empty. */
export const CHECK_INPUT = '5\r'.repeat(20);

export function toScreen(raw: string): string {
  return raw.replace(/\r\n/g, '\n').replace(/\r/g, '');
}

/** zeroRegs: start with clean registers (Run panel); the self-check starts with junk to catch reads of unset registers. */
export function runProgram(asm: string, input: string, maxSteps = 1_000_000, zeroRegs = false): RunInfo {
  try {
    const r = runAsm(asm, input, { maxSteps, noThrow: true, zeroRegs });
    const e = r.error;
    const status: RunStatus = !e ? 'done' : e instanceof NeedInput ? 'input' : e instanceof StepLimit ? 'loop' : 'error';
    const message =
      status === 'done'
        ? `Finished in ${r.steps.toLocaleString()} steps`
        : status === 'input'
          ? 'Waiting for keyboard input: type it in the Input box (a new line = Enter)'
          : status === 'loop'
            ? `Stopped after ${maxSteps.toLocaleString()} steps: endless loop?`
            : `Stopped: ${e!.message}`;
    return { status, screen: toScreen(r.output), raw: r.output, message, regs: r.regs, steps: r.steps };
  } catch (e) {
    return { status: 'error', screen: '', raw: '', message: `Stopped: ${(e as Error).message}`, regs: NO_REGS, steps: 0 };
  }
}

export interface Converted {
  result: CompileResult;
  /** The run shown in the Run panel (with the user's input). */
  run?: RunInfo;
  /** Why the plain version is shown instead of the short one. */
  fallback?: string;
}

const SAFE = { lib: false, regs: false, fold: false } as const;

export function convert(source: string, opts: CompileOptions, input: string): Converted {
  let result = compile(source, opts);
  if (!result.ok) return { result };

  const checkInput = input || CHECK_INPUT;
  let fallback: string | undefined;
  const short = opts.lib || opts.regs || opts.fold;
  if (short) {
    const safe = compile(source, { ...opts, ...SAFE });
    if (safe.ok) {
      const a = runProgram(result.asm, checkInput, 300_000);
      const b = runProgram(safe.asm, checkInput, 300_000);
      if (b.status !== 'error') {
        if (a.status === 'error') fallback = `the short version stopped (${a.message.replace(/^Stopped: /, '')})`;
        else if (a.raw !== b.raw || a.status !== b.status) fallback = 'the short version printed something different';
      }
      if (fallback) result = { ...safe, fixes: result.fixes, printed: result.printed };
    }
  }
  return { result, run: runProgram(result.asm, input, 1_000_000, true), fallback };
}
