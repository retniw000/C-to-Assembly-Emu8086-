// Auto-correct for common C mistakes, so the code converts instead of stopping at an error.
// Two stages: fixTokens() cleans the token list before parsing; fixError() repairs the spot an
// error points to (missing ; ) ] }, misspelled names) and the caller parses again.

import { CompileError } from './errors';
import { KEYWORDS, type Token } from './tokens';

export interface Fix {
  line: number;
  message: string;
}

const BUILTIN_NAMES = ['printf', 'scanf', 'puts', 'gets', 'fgets', 'getchar', 'putchar', 'getch', 'getche'];
// calls that mean nothing in emu8086: removed
const DROP_CALLS = new Set(['clrscr', 'system', 'fflush', 'setbuf']);
const TYPES = new Set(['int', 'char', 'void']);

/** Edit distance with swaps of two neighbouring letters counted as one edit. */
export function editDistance(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  return d[a.length][b.length];
}

/** The one candidate close enough to `name` (case ignored), or null if none or a tie. */
export function closest(name: string, candidates: Iterable<string>): string | null {
  const low = name.toLowerCase();
  const limit = low.length <= 4 ? 1 : 2;
  let best: string | null = null;
  let bestD = Infinity;
  let tie = false;
  for (const c of candidates) {
    if (c === name) return null;
    const dist = c.toLowerCase() === low ? 0 : editDistance(low, c.toLowerCase());
    if (dist < bestD) {
      best = c;
      bestD = dist;
      tie = false;
    } else if (dist === bestD) tie = true;
  }
  return best !== null && bestD <= limit && !tie ? best : null;
}

const isP = (t: Token | undefined, v: string) => !!t && (t.kind === 'punct' || t.kind === 'keyword') && t.value === v;

/** Names declared in the code: functions (type name '(') and variables (type name, more names after ','). */
export function declaredNames(toks: Token[]) {
  const funcs = new Set<string>();
  const vars = new Set<string>();
  for (let i = 0; i < toks.length - 1; i++) {
    if (!(toks[i].kind === 'keyword' && TYPES.has(toks[i].value))) continue;
    let j = i + 1;
    while (toks[j]?.kind === 'ident') {
      if (isP(toks[j + 1], '(')) {
        funcs.add(toks[j].value);
        break;
      }
      vars.add(toks[j].value);
      // skip to the next ',' at this level (past [size] or = value), or stop at ; ) {
      let k = j + 1;
      let depth = 0;
      while (k < toks.length && toks[k].kind !== 'eof') {
        const t = toks[k];
        if (isP(t, '(') || isP(t, '[') || isP(t, '{')) depth++;
        else if (isP(t, ')') || isP(t, ']') || isP(t, '}')) {
          if (depth === 0) break;
          depth--;
        } else if (depth === 0 && (isP(t, ',') || isP(t, ';'))) break;
        k++;
      }
      if (!isP(toks[k], ',')) break;
      j = k + 1;
    }
  }
  return { funcs, vars };
}

/** Fixes that need no error to find them: keyword case, misspelled library calls, useless calls. */
export function fixTokens(input: Token[], fixes: Fix[]): Token[] {
  let toks = input.map((t) => ({ ...t }));
  // Int -> int, Printf -> printf (only names that are not declared as something else)
  for (const t of toks) {
    if (t.kind === 'ident' && t.value !== t.value.toLowerCase() && KEYWORDS.has(t.value.toLowerCase())) {
      fixes.push({ line: t.line, message: `${t.value} → ${t.value.toLowerCase()}` });
      t.value = t.value.toLowerCase();
      t.kind = 'keyword';
    }
  }
  const { funcs, vars } = declaredNames(toks);
  const out: Token[] = [];
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    const call = t.kind === 'ident' && isP(toks[i + 1], '(') && !(i > 0 && toks[i - 1].kind === 'keyword' && TYPES.has(toks[i - 1].value));
    if (call && DROP_CALLS.has(t.value.toLowerCase()) && !funcs.has(t.value)) {
      // remove name ( ... ) and its ;
      let k = i + 1;
      let depth = 0;
      for (; k < toks.length && toks[k].kind !== 'eof'; k++) {
        if (isP(toks[k], '(')) depth++;
        else if (isP(toks[k], ')') && --depth === 0) break;
      }
      if (isP(toks[k + 1], ';')) k++;
      fixes.push({ line: t.line, message: `removed ${t.value}() (not needed in emu8086)` });
      i = k;
      continue;
    }
    if (call && t.value !== 'main' && !funcs.has(t.value) && !BUILTIN_NAMES.includes(t.value) && !vars.has(t.value)) {
      const fix = closest(t.value, [...BUILTIN_NAMES, ...funcs]);
      if (fix) {
        fixes.push({ line: t.line, message: `${t.value} → ${fix}` });
        t.value = fix;
      }
    }
    out.push(t);
  }
  toks = out;

  // putchar c   ->  putchar(c)   (a call written without brackets, up to ; or the end of the line)
  const known = new Set([...BUILTIN_NAMES, ...funcs]);
  const withParens: Token[] = [];
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    withParens.push(t);
    const nx = toks[i + 1];
    const startsValue = nx && nx.line === t.line && ['ident', 'number', 'char', 'string'].includes(nx.kind);
    const prev = toks[i - 1];
    if (t.kind !== 'ident' || !known.has(t.value) || !startsValue || (prev && prev.kind === 'keyword' && TYPES.has(prev.value)))
      continue;
    let k = i + 1;
    while (k < toks.length && toks[k].kind !== 'eof' && toks[k].line === t.line && !isP(toks[k], ';')) k++;
    withParens.push(tok('(', t), ...toks.slice(i + 1, k), tok(')', toks[k - 1]));
    fixes.push({ line: t.line, message: `added brackets: ${t.value}(...)` });
    i = k - 1;
  }
  return withParens;
}

/** A new punctuation token placed just after `at`, so errors point at it and not at `at`. */
const tok = (value: string, at: Token): Token => ({
  kind: 'punct',
  value,
  line: at.line,
  col: at.col + Math.max(1, at.kind === 'eof' ? 0 : at.value.length) + (at.kind === 'string' ? 2 : 0),
});

/** Repairs what the error points at; returns the new tokens, or null if it cannot. */
export function fixError(e: CompileError, toks: Token[], fixes: Fix[]): Token[] | null {
  const msg = e.message.replace(/^Line \d+: /, '');
  // the last token at that spot (an added token can share it)
  let at = -1;
  toks.forEach((t, i) => {
    if (t.line === e.line && t.col === e.col && t.kind !== 'eof') at = i;
  });
  if (at < 0) at = toks.findIndex((t) => t.line === e.line && t.col === e.col);

  // missing ';' is reported at the token before the gap
  if (msg === "expected ';'" && at >= 0) {
    fixes.push({ line: toks[at].line, message: "added missing ';'" });
    return [...toks.slice(0, at + 1), tok(';', toks[at]), ...toks.slice(at + 1)];
  }

  // expected ')' / ']' / '}' but found X: close it before X
  const close = msg.match(/^expected '([)\]}])' but found/);
  if (close && at >= 0) {
    const where = close[1] === '}' && toks[at].kind === 'eof' ? 'at the end' : '';
    const before = toks[at - 1] ?? toks[at];
    fixes.push({ line: before.line, message: `added missing '${close[1]}'${where ? ' ' + where : ''}` });
    return [...toks.slice(0, at), tok(close[1], before), ...toks.slice(at)];
  }

  // a block left open at the end of the code
  if (/^this '\{' is never closed$/.test(msg)) {
    const eof = toks.length - 1;
    fixes.push({ line: toks[Math.max(eof - 1, 0)].line, message: "added missing '}' at the end" });
    return [...toks.slice(0, eof), tok('}', toks[eof]), toks[eof]];
  }

  const { funcs, vars } = declaredNames(toks);

  // misspelled or missing variable: use the close declared name, else declare it as int
  const undeclared = msg.match(/^variable '(\w+)' is not declared$/);
  if (undeclared) {
    const name = undeclared[1];
    const fix = closest(name, vars);
    if (fix) {
      fixes.push({ line: e.line, message: `${name} → ${fix}` });
      return toks.map((t) => (t.kind === 'ident' && t.value === name ? { ...t, value: fix } : t));
    }
    if (vars.has(name)) return null; // declared somewhere the code cannot see it: leave the error
    if (BUILTIN_NAMES.includes(name) || funcs.has(name)) return null; // a function, not a variable
    fixes.push({ line: e.line, message: `declared missing variable: int ${name};` });
    const first = toks[0];
    const decl: Token[] = [
      { kind: 'keyword', value: 'int', line: first.line, col: first.col },
      { kind: 'ident', value: name, line: first.line, col: first.col },
      tok(';', first),
    ];
    return [...decl, ...toks];
  }

  const unknownFn = msg.match(/^function '(\w+)' is not defined$/);
  if (unknownFn) {
    const fix = closest(unknownFn[1], [...funcs, ...BUILTIN_NAMES]);
    if (!fix) return null;
    fixes.push({ line: e.line, message: `${unknownFn[1]} → ${fix}` });
    return toks.map((t) =>
      t.kind === 'ident' && t.value === unknownFn[1] && t.line === e.line ? { ...t, value: fix } : t,
    );
  }
  return null;
}

/** Repairs the source text for errors found while splitting it into tokens. */
export function fixSource(src: string, e: CompileError, fixes: Fix[]): string | null {
  const msg = e.message.replace(/^Line \d+: /, '');
  const lines = src.split('\n');
  const i = e.line - 1;
  if (msg === 'string is missing its closing "' && lines[i] !== undefined) {
    const line = lines[i];
    const open = line.indexOf('"', e.col - 1);
    if (open < 0) return null;
    const rest = line.slice(open + 1);
    // printf("x = %d\n, x);  ->  close before the variable list after the format
    const name = String.raw`&?\s*[A-Za-z_]\w*(?:\s*\[[^\]]*\])?`;
    const withArgs = rest.match(new RegExp(String.raw`^(.*%.*?)(\s*,\s*${name}(?:\s*,\s*${name})*\s*\)?\s*;?\s*)$`));
    // otherwise close before a trailing ); or ;
    const m = withArgs ?? rest.match(/^(.*?)(\s*\)?\s*;?\s*)$/);
    if (!m) return null;
    lines[i] = line.slice(0, open + 1) + m[1] + '"' + m[2];
    fixes.push({ line: e.line, message: 'added missing closing "' });
    return lines.join('\n');
  }
  return null;
}
