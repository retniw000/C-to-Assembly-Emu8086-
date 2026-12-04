import { StreamLanguage, HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { tags as t } from '@lezer/highlight';
import { EditorView } from '@codemirror/view';

const REGISTERS = /^(ax|bx|cx|dx|al|ah|bl|bh|cl|ch|dl|dh|si|di|bp|sp|cs|ds|es|ss)\b/i;
const DIRECTIVES = /^(org|proc|endp|end|db|dw|dup|offset|ptr|byte|word|\.model|\.stack|\.data|\.code|small)\b/i;

/** A small MASM / emu8086 highlighter. */
export const masm = StreamLanguage.define({
  name: 'masm',
  token(stream) {
    if (stream.eatSpace()) return null;
    if (stream.match(/^;.*/)) return 'comment';
    if (stream.match(/^'[^']*'/)) return 'string';
    if (stream.match(/^[A-Za-z_][\w]*:/)) return 'labelName';
    if (stream.match(/^-?[0-9][0-9a-f]*h\b/i) || stream.match(/^-?[0-9]+\b/)) return 'number';
    if (stream.match(/^@data\b/i)) return 'keyword';
    if (stream.match(DIRECTIVES)) return 'keyword';
    if (stream.match(REGISTERS)) return 'variableName.special';
    const lineStart = stream.string.slice(0, stream.pos);
    if (lineStart === '') {
      // a name in column 0 is a variable or proc being defined
      if (stream.match(/^[A-Za-z_]\w*/)) return 'variableName.definition';
    } else if (/^\s*$/.test(lineStart)) {
      if (stream.match(/^[a-z]+\b/i)) return 'operator';
    }
    if (stream.match(/^[A-Za-z_]\w*/)) return 'variableName';
    stream.next();
    return null;
  },
});

const highlight = HighlightStyle.define([
  { tag: t.comment, color: '#7d7590', fontStyle: 'italic' },
  { tag: t.string, color: '#c6d68f' },
  { tag: t.number, color: '#e7b77a' },
  { tag: t.keyword, color: '#b79ddc' },
  { tag: t.operator, color: '#d4a94a' },
  { tag: t.labelName, color: '#8fc3d6' },
  { tag: t.special(t.variableName), color: '#e9a0b8' },
  { tag: t.variableName, color: '#ebe6f1' },
  { tag: t.definition(t.variableName), color: '#ebe6f1', fontWeight: '500' },
  // C
  { tag: [t.controlKeyword, t.definitionKeyword, t.modifier], color: '#d4a94a' },
  { tag: t.typeName, color: '#b79ddc' },
  { tag: t.function(t.variableName), color: '#8fc3d6' },
  { tag: t.processingInstruction, color: '#7d7590' },
  { tag: t.escape, color: '#e7b77a' },
]);

export const codeHighlight = syntaxHighlighting(highlight);

export const ceramicTheme = EditorView.theme(
  {
    '&': {
      height: '100%',
      backgroundColor: 'transparent',
      color: '#ebe6f1',
      fontSize: '14.5px',
    },
    '.cm-scroller': { fontFamily: 'var(--font-code)', lineHeight: '1.6' },
    '.cm-content': { padding: '14px 0', caretColor: '#d4a94a' },
    '.cm-cursor': { borderLeftColor: '#d4a94a', borderLeftWidth: '2px' },
    '.cm-gutters': {
      backgroundColor: 'transparent',
      color: '#5f586e',
      border: 'none',
      paddingLeft: '10px',
    },
    '.cm-activeLine': { backgroundColor: 'rgba(212, 169, 74, 0.06)' },
    '.cm-activeLineGutter': { backgroundColor: 'transparent', color: '#9c94ab' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
      backgroundColor: 'rgba(212, 169, 74, 0.25) !important',
    },
    '&.cm-focused': { outline: 'none' },
    '.cm-line.cm-error-line': { backgroundColor: 'rgba(239, 122, 111, 0.14)' },
  },
  { dark: true },
);
