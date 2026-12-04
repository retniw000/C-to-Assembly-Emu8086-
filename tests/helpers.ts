import { expect } from 'vitest';
import { compile, type Template } from '../src/compiler';
import { runAsm } from './sim/sim';

export const TEMPLATES: Template[] = ['com', 'exe'];

export function asmOf(c: string, template: Template = 'com', lib = false, regs = false): string {
  const res = compile(c, { template, lib, regs });
  if (!res.ok) throw new Error(`compile failed: ${res.error.message}`);
  return res.asm;
}

export function runOne(c: string, input: string, template: Template, lib: boolean, regs = false): string {
  const asm = asmOf(c, template, lib, regs);
  try {
    return runAsm(asm, input).output;
  } catch (e) {
    const mode = `${lib ? 'emu8086.inc' : 'own helpers'}, ${regs ? 'registers' : 'memory'}`;
    throw new Error(`${(e as Error).message}\n--- asm (${mode}) ---\n${asm}`);
  }
}

/** Runs the program in every output mode (own helpers / emu8086.inc, memory / registers); all must print the same. */
export function run(c: string, input = '', template: Template = 'com'): string {
  const own = runOne(c, input, template, false);
  for (const [lib, regs] of [[true, false], [false, true], [true, true]]) {
    const out = runOne(c, input, template, lib, regs);
    expect(out, `output differs with ${lib ? 'emu8086.inc' : 'own helpers'}, ${regs ? 'registers' : 'memory'}`).toBe(own);
  }
  return own;
}

export function errorOf(c: string): string {
  const res = compile(c, { template: 'com' });
  expect(res.ok).toBe(false);
  if (res.ok) return '';
  return res.error.message;
}
