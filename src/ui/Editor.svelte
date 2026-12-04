<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import { EditorState, StateEffect, StateField, type Extension } from '@codemirror/state';
  import { Decoration, EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter } from '@codemirror/view';
  import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
  import { cpp } from '@codemirror/lang-cpp';
  import { bracketMatching, indentOnInput } from '@codemirror/language';
  import { ceramicTheme, codeHighlight, masm } from './asmLang';

  interface Props {
    value: string;
    language: 'c' | 'asm';
    readonly?: boolean;
    errorLine?: number | null;
    label: string;
    onchange?: (v: string) => void;
    onsubmit?: () => void;
  }

  let { value, language, readonly = false, errorLine = null, label, onchange, onsubmit }: Props = $props();

  let host: HTMLDivElement;
  let view: EditorView | undefined;

  const setError = StateEffect.define<number | null>();
  const errorField = StateField.define({
    create: () => Decoration.none,
    update(deco, tr) {
      deco = deco.map(tr.changes);
      for (const e of tr.effects) {
        if (!e.is(setError)) continue;
        const n = e.value;
        if (n === null || n < 1 || n > tr.state.doc.lines) return Decoration.none;
        const line = tr.state.doc.line(n);
        return Decoration.set([Decoration.line({ class: 'cm-error-line' }).range(line.from)]);
      }
      return deco;
    },
    provide: (f) => EditorView.decorations.from(f),
  });

  export function goToLine(n: number) {
    if (!view || n < 1 || n > view.state.doc.lines) return;
    const line = view.state.doc.line(n);
    view.dispatch({ selection: { anchor: line.from }, scrollIntoView: true });
    view.focus();
  }

  onMount(() => {
    const ext: Extension[] = [
      lineNumbers(),
      highlightActiveLineGutter(),
      ceramicTheme,
      codeHighlight,
      errorField,
      EditorView.contentAttributes.of({ 'aria-label': label }),
      language === 'c' ? cpp() : masm,
    ];
    if (readonly) {
      ext.push(EditorState.readOnly.of(true), EditorView.editable.of(false));
    } else {
      ext.push(
        history(),
        highlightActiveLine(),
        bracketMatching(),
        indentOnInput(),
        keymap.of([
          { key: 'Mod-Enter', run: () => (onsubmit?.(), true) },
          indentWithTab,
          ...defaultKeymap,
          ...historyKeymap,
        ]),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) onchange?.(u.state.doc.toString());
        }),
      );
    }
    view = new EditorView({ parent: host, state: EditorState.create({ doc: value, extensions: ext }) });
  });

  onDestroy(() => view?.destroy());

  // outside changes (open file, new output) replace the document
  $effect(() => {
    const v = value;
    if (view && v !== view.state.doc.toString()) {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: v } });
    }
  });

  $effect(() => {
    const n = errorLine;
    view?.dispatch({ effects: setError.of(n) });
  });
</script>

<div class="editor" bind:this={host}></div>

<style>
  .editor {
    height: 100%;
    min-height: 0;
    overflow: hidden;
  }
  .editor :global(.cm-editor) {
    height: 100%;
  }
</style>
