import { CompileError } from './errors';

export type TokenKind = 'ident' | 'number' | 'char' | 'string' | 'keyword' | 'punct' | 'eof';

export interface Token {
  kind: TokenKind;
  value: string;
  line: number;
  col: number;
}

export const KEYWORDS = new Set([
  'int', 'char', 'void', 'if', 'else', 'while', 'do', 'for', 'break', 'continue', 'return',
  // recognised only so they can be rejected with a clear message
  'float', 'double', 'long', 'short', 'unsigned', 'signed', 'struct', 'union', 'enum',
  'typedef', 'switch', 'case', 'default', 'goto', 'sizeof', 'static', 'const', 'extern',
  'bool', 'string',
]);

const PUNCT = [
  '<<=', '>>=',
  '==', '!=', '<=', '>=', '&&', '||', '++', '--', '+=', '-=', '*=', '/=', '%=', '->', '<<', '>>',
  '&=', '|=', '^=',
  '+', '-', '*', '/', '%', '=', '<', '>', '!', '&', '|', '^', '~', '(', ')', '{', '}', '[', ']',
  ';', ',', '?', ':', '.',
];

const ESCAPES: Record<string, string> = {
  n: '\n', t: '\t', r: '\r', '0': '\0', '\\': '\\', "'": "'", '"': '"', a: '\x07', b: '\b',
};

export function tokenize(src: string): Token[] {
  const toks: Token[] = [];
  let i = 0;
  let line = 1;
  let lineStart = 0;
  const col = () => i - lineStart + 1;

  const readEscape = (): string => {
    // at a backslash
    const c = src[i + 1];
    if (c === undefined) throw new CompileError(line, col(), 'unfinished escape sequence');
    if (c in ESCAPES) {
      i += 2;
      return ESCAPES[c];
    }
    throw new CompileError(line, col(), `unknown escape '\\${c}'`);
  };

  while (i < src.length) {
    const c = src[i];
    if (c === '\n') {
      i++;
      line++;
      lineStart = i;
      continue;
    }
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    // preprocessor line: skip to end of line
    if (c === '#') {
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      const startLine = line;
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') {
          line++;
          lineStart = i + 1;
        }
        i++;
      }
      if (i >= src.length) throw new CompileError(startLine, 1, 'comment is never closed (missing */)');
      i += 2;
      continue;
    }
    const startCol = col();
    if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < src.length && /\w/.test(src[j])) j++;
      const word = src.slice(i, j);
      toks.push({ kind: KEYWORDS.has(word) ? 'keyword' : 'ident', value: word, line, col: startCol });
      i = j;
      continue;
    }
    if (/[0-9]/.test(c)) {
      let j = i;
      let value: number;
      if (c === '0' && /[xX]/.test(src[i + 1] ?? '')) {
        j = i + 2;
        while (j < src.length && /[0-9a-fA-F]/.test(src[j])) j++;
        value = parseInt(src.slice(i + 2, j), 16);
      } else {
        while (j < src.length && /[0-9]/.test(src[j])) j++;
        value = parseInt(src.slice(i, j), 10);
      }
      if (j < src.length && /[.eE]/.test(src[j]) && /[0-9]/.test(src[j + 1] ?? '')) {
        throw new CompileError(line, startCol, 'decimal numbers (float) are not supported');
      }
      if (j < src.length && /[A-Za-z_]/.test(src[j])) {
        throw new CompileError(line, startCol, `bad number '${src.slice(i, j + 1)}'`);
      }
      if (value > 65535) throw new CompileError(line, startCol, `${value} is too big for 16 bits (the limit is 65535)`);
      toks.push({ kind: 'number', value: String(value), line, col: startCol });
      i = j;
      continue;
    }
    if (c === "'") {
      i++;
      let ch: string;
      if (src[i] === '\\') ch = readEscape();
      else if (src[i] === undefined || src[i] === '\n' || src[i] === "'")
        throw new CompileError(line, startCol, 'empty or unfinished character literal');
      else ch = src[i++];
      if (src[i] !== "'") throw new CompileError(line, startCol, "character literal needs a closing '");
      i++;
      toks.push({ kind: 'char', value: ch, line, col: startCol });
      continue;
    }
    if (c === '"') {
      i++;
      let s = '';
      while (src[i] !== '"') {
        if (i >= src.length || src[i] === '\n')
          throw new CompileError(line, startCol, 'string is missing its closing "');
        if (src[i] === '\\') s += readEscape();
        else s += src[i++];
      }
      i++;
      // adjacent string literals concatenate, as in C
      const prev = toks[toks.length - 1];
      if (prev && prev.kind === 'string') prev.value += s;
      else toks.push({ kind: 'string', value: s, line, col: startCol });
      continue;
    }
    const p = PUNCT.find((x) => src.startsWith(x, i));
    if (!p) throw new CompileError(line, startCol, `unexpected character '${c}'`);
    toks.push({ kind: 'punct', value: p, line, col: startCol });
    i += p.length;
  }
  toks.push({ kind: 'eof', value: '', line, col: col() });
  return toks;
}
