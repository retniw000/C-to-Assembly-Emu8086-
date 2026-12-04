import { expect } from 'vitest';
import { compile, type Template } from '../src/compiler';
import { runAsm } from './sim/sim';

export const TEMPLATES: Template[] = ['com', 'exe'];

export function asmOf(c: string, template: Template = 'com', lib = false): string {
  const res = compile(c, { template, lib });
  if (!res.ok) throw new Error(`compile failed: ${res.error.message}`);
  return res.asm;
}

export function runOne(c: string, input: string, template: Template, lib: boolean): string {
  const asm = asmOf(c, template, lib);
  try {
    return runAsm(asm, input).output;
  } catch (e) {
    throw new Error(`${(e as Error).message}\n--- asm (${lib ? 'emu8086.inc' : 'own helpers'}) ---\n${asm}`);
  }
}

/** Runs the program with its own helpers and with emu8086.inc; both must print the same. */
export function run(c: string, input = '', template: Template = 'com'): string {
  const own = runOne(c, input, template, false);
  const lib = runOne(c, input, template, true);
  expect(lib, 'emu8086.inc output differs from own-helper output').toBe(own);
  return own;
}

export function errorOf(c: string): string {
  const res = compile(c, { template: 'com' });
  expect(res.ok).toBe(false);
  if (res.ok) return '';
  return res.error.message;
}
