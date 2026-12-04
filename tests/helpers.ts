import { expect } from 'vitest';
import { compile, type Template } from '../src/compiler';
import { runAsm } from './sim/sim';

export const TEMPLATES: Template[] = ['com', 'exe'];

export function asmOf(c: string, template: Template = 'com'): string {
  const res = compile(c, { template });
  if (!res.ok) throw new Error(`compile failed: ${res.error.message}`);
  return res.asm;
}

export function run(c: string, input = '', template: Template = 'com'): string {
  const asm = asmOf(c, template);
  try {
    return runAsm(asm, input).output;
  } catch (e) {
    throw new Error(`${(e as Error).message}\n--- asm ---\n${asm}`);
  }
}

export function errorOf(c: string): string {
  const res = compile(c, { template: 'com' });
  expect(res.ok).toBe(false);
  if (res.ok) return '';
  return res.error.message;
}
