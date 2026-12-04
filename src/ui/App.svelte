<script lang="ts">
  import { compile, type Template } from '../compiler';
  import Editor from './Editor.svelte';
  import { openC, saveAsm } from './files';
  import { convert as convertAndCheck, type RunInfo } from '../check';
  import type { Fix } from '../compiler';

  const STARTER = `// Write C here. No main() needed.
int a = 5;
int b = 7;
int sum = a + b;
printf("Sum: %d\\n", sum);
`;

  const load = (key: string, fallback: string) => {
    try {
      return localStorage.getItem(key) ?? fallback;
    } catch {
      return fallback;
    }
  };
  const store = (key: string, value: string) => {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* storage unavailable: nothing to remember */
    }
  };

  let source = $state(load('c2emu.source', STARTER));
  let template = $state<Template>(load('c2emu.template', 'com') === 'exe' ? 'exe' : 'com');
  // emu8086.inc for input/output: much shorter output (on unless turned off)
  let lib = $state(load('c2emu.lib', '1') === '1');
  // variables in CX, DX, SI, DI instead of memory (on unless turned off)
  let regs = $state(load('c2emu.regs', '1') === '1');
  let asm = $state('');
  let error = $state<{ line: number; message: string } | null>(null);
  // auto-correct, self-check and Run panel
  let fixes = $state<Fix[]>([]);
  let printed = $state<string[]>([]);
  let fallback = $state('');
  let run = $state<RunInfo | null>(null);
  let input = $state(load('c2emu.input', ''));
  let notice = $state('');
  let fileName = $state('program');
  let cEditor: Editor;

  let timer: ReturnType<typeof setTimeout> | undefined;
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;

  function convert() {
    clearTimeout(timer);
    // the typed input uses a new line for Enter
    const keys = input.replace(/\r?\n/g, '\r');
    const out = convertAndCheck(source, { template, lib, regs, autofix: true, autoPrint: true, fold: true }, keys);
    const res = out.result;
    fixes = res.fixes;
    if (res.ok) {
      asm = res.asm;
      error = null;
      printed = res.printed;
      fallback = out.fallback ?? '';
      run = out.run ?? null;
    } else {
      error = { line: res.error.line, message: res.error.message };
    }
  }

  function onInput(e: Event) {
    input = (e.target as HTMLTextAreaElement).value;
    store('c2emu.input', input);
    scheduleConvert();
  }

  const hex4 = (n: number) => n.toString(16).toUpperCase().padStart(4, '0') + 'H';

  function scheduleConvert() {
    clearTimeout(timer);
    timer = setTimeout(convert, 300);
  }

  function flash(text: string) {
    notice = text;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => (notice = ''), 1800);
  }

  function onSourceChange(v: string) {
    source = v;
    store('c2emu.source', v);
    scheduleConvert();
  }

  function setTemplate(t: Template) {
    template = t;
    store('c2emu.template', t);
    convert();
  }

  function toggleLib() {
    lib = !lib;
    store('c2emu.lib', lib ? '1' : '0');
    convert();
  }

  function toggleRegs() {
    regs = !regs;
    store('c2emu.regs', regs ? '1' : '0');
    convert();
  }

  async function copy() {
    if (!asm) return;
    try {
      await navigator.clipboard.writeText(asm);
      flash('Copied');
    } catch {
      flash('Copy failed: select the assembly and press Ctrl+C');
    }
  }

  async function save() {
    if (!asm) return;
    try {
      const name = await saveAsm(asm, `${fileName}.asm`);
      if (name) flash(`Saved ${name}`);
    } catch (e) {
      flash(`Could not save: ${(e as Error).message}`);
    }
  }

  async function open() {
    try {
      const f = await openC();
      if (!f) return;
      fileName = f.name.replace(/\.[^.]+$/, '') || 'program';
      onSourceChange(f.text);
      convert();
      flash(`Opened ${f.name}`);
    } catch (e) {
      flash(`Could not open: ${(e as Error).message}`);
    }
  }

  function onKey(e: KeyboardEvent) {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault();
      save();
    } else if (mod && e.key.toLowerCase() === 'o') {
      e.preventDefault();
      open();
    } else if (mod && e.shiftKey && e.key.toLowerCase() === 'c') {
      e.preventDefault();
      copy();
    }
  }

  convert();

  const asmLines = $derived(asm ? asm.trimEnd().split('\n').length : 0);
</script>

<svelte:window onkeydown={onKey} />

<div class="shell">
  <header class="bar">
    <h1 class="mark">C2Emu</h1>

    <div class="template" role="radiogroup" aria-label="Program template">
      <button
        role="radio"
        aria-checked={template === 'com'}
        class:on={template === 'com'}
        onclick={() => setTemplate('com')}
        title="org 100h ... ret"
      >
        COM <span>org 100h</span>
      </button>
      <button
        role="radio"
        aria-checked={template === 'exe'}
        class:on={template === 'exe'}
        onclick={() => setTemplate('exe')}
        title=".model small ... end main"
      >
        EXE <span>.model small</span>
      </button>
    </div>

    <button
      class="lib"
      class:on={lib}
      role="switch"
      aria-checked={lib}
      onclick={toggleLib}
      title={lib
        ? "Short: input/output uses emu8086's built-in library (print, scan_num, print_num). Click for self-contained code."
        : 'Self-contained: input/output written out with int 21h. Click for the short emu8086.inc version.'}
    >
      <span class="box" aria-hidden="true">{lib ? '✓' : ''}</span> emu8086.inc
    </button>

    <button
      class="lib"
      class:on={regs}
      role="switch"
      aria-checked={regs}
      onclick={toggleRegs}
      title={regs
        ? 'Variables are kept in CX, DX, SI, DI (more than 4, arrays, and ones used inside functions stay in memory). Click to keep all variables in memory.'
        : 'Variables are kept in memory (dw/db). Click to keep them in registers for shorter code.'}
    >
      <span class="box" aria-hidden="true">{regs ? '✓' : ''}</span> registers
    </button>

    <div class="actions">
      <button class="quiet" onclick={open} title="Ctrl+O">Open .c</button>
      <button class="quiet" onclick={save} disabled={!asm} title="Ctrl+S">Save .asm</button>
      <button class="quiet" onclick={copy} disabled={!asm} title="Ctrl+Shift+C">Copy</button>
      <button class="primary" onclick={convert} title="Ctrl+Enter">Convert</button>
    </div>
  </header>

  <main class="panes">
    <section class="pane">
      <h2 class="pane-title">C</h2>
      <div class="pane-body">
        <Editor
          bind:this={cEditor}
          value={source}
          language="c"
          label="C source"
          errorLine={error?.line ?? null}
          onchange={onSourceChange}
          onsubmit={convert}
        />
      </div>
    </section>

    <div class="pins" aria-hidden="true"></div>

    <section class="pane" class:stale={!!error}>
      <h2 class="pane-title">emu8086 assembly</h2>
      <div class="pane-body">
        <Editor value={asm} language="asm" label="Generated assembly" readonly />
      </div>

      {#if fixes.length}
        <div class="fixes" aria-label="Auto-corrected">
          <span class="fixes-title">Auto-corrected</span>
          {#each fixes as f, i (i)}
            <button class="fix" onclick={() => cEditor.goToLine(f.line)} title="Go to line {f.line}">
              <b>L{f.line}</b>
              {f.message}
            </button>
          {/each}
        </div>
      {/if}

      <div class="run" aria-label="Run">
        <div class="run-head">
          <span class="run-title">Run</span>
          {#if run}
            <span class="run-status {run.status}">{run.message}</span>
          {/if}
        </div>
        <div class="run-body">
          <pre class="screen" aria-label="Program output">{run?.screen ?? ''}</pre>
          <div class="side">
            <label class="input">
              <span>Input</span>
              <textarea
                rows="2"
                spellcheck="false"
                placeholder="keys to type, e.g. 5 then a new line for Enter"
                value={input}
                oninput={onInput}
              ></textarea>
            </label>
            {#if run}
              <dl class="regs">
                {#each ['ax', 'bx', 'cx', 'dx', 'si', 'di'] as const as r (r)}
                  <div><dt>{r.toUpperCase()}</dt><dd>{hex4(run.regs[r])}</dd></div>
                {/each}
              </dl>
            {/if}
          </div>
        </div>
      </div>
    </section>
  </main>

  <footer class="status" aria-live="polite">
    {#if error}
      <button class="fault" onclick={() => error && cEditor.goToLine(error.line)}>
        {error.message}
      </button>
      <span class="hint">The assembly on the right is from your last working code.</span>
    {:else}
      <span class="ok">{asmLines} lines of assembly</span>
      {#if fallback}
        <span class="warn">Showing the plain version: {fallback}.</span>
      {:else if printed.length}
        <span class="hint-inline">Your code prints nothing, so {printed.join(', ')} {printed.length === 1 ? 'is' : 'are'} printed at the end.</span>
      {/if}
      <span class="hint">{notice || 'Converts as you type. Ctrl+Enter converts now.'}</span>
    {/if}
  </footer>
</div>

<style>
  .shell {
    display: grid;
    grid-template-rows: auto 1fr auto;
    height: 100%;
  }

  .bar {
    display: flex;
    align-items: center;
    gap: 20px;
    padding: 10px 16px;
    border-bottom: 1px solid var(--ceramic-edge);
    background: var(--ceramic-raised);
  }

  .mark {
    margin: 0;
    font: 600 20px/1 var(--font-ui);
    letter-spacing: 0.01em;
    color: var(--gold);
  }

  .template {
    display: flex;
    border: 1px solid var(--ceramic-edge);
    border-radius: 6px;
    overflow: hidden;
  }
  .template button {
    background: transparent;
    border: 0;
    padding: 6px 12px;
    cursor: pointer;
    color: var(--silk-dim);
    font-weight: 500;
  }
  .template button span {
    font: 400 12.5px var(--font-code);
    margin-left: 6px;
    opacity: 0.8;
  }
  .template button + button {
    border-left: 1px solid var(--ceramic-edge);
  }
  .template button.on {
    background: var(--gold);
    color: var(--ceramic);
  }

  .lib {
    display: flex;
    align-items: center;
    gap: 7px;
    background: transparent;
    border: 1px solid var(--ceramic-edge);
    border-radius: 6px;
    padding: 6px 12px;
    cursor: pointer;
    color: var(--silk-dim);
    font: 400 12.5px var(--font-code);
  }
  .lib .box {
    width: 14px;
    height: 14px;
    border: 1px solid var(--ceramic-edge);
    border-radius: 3px;
    display: grid;
    place-items: center;
    font: 700 11px/1 var(--font-ui);
  }
  .lib.on {
    color: var(--gold);
    border-color: var(--gold);
  }
  .lib.on .box {
    background: var(--gold);
    border-color: var(--gold);
    color: var(--ceramic);
  }

  .actions {
    margin-left: auto;
    display: flex;
    gap: 8px;
  }
  .actions button {
    border-radius: 6px;
    padding: 6px 14px;
    cursor: pointer;
    font-weight: 500;
  }
  .quiet {
    background: transparent;
    border: 1px solid var(--ceramic-edge);
  }
  .quiet:hover:not(:disabled) {
    border-color: var(--silk-dim);
  }
  .quiet:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .primary {
    background: var(--gold);
    border: 1px solid var(--gold);
    color: var(--ceramic);
  }
  .primary:hover {
    background: #e2b95a;
  }

  .panes {
    display: grid;
    grid-template-columns: 1fr 18px 1fr;
    min-height: 0;
  }

  .pane {
    display: grid;
    grid-template-rows: auto 1fr;
    min-height: 0;
    min-width: 0;
    transition: opacity 0.2s;
  }
  .pane.stale {
    opacity: 0.45;
  }
  .pane:has(.run) {
    grid-template-rows: auto 1fr auto auto;
  }

  .fixes {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 16px;
    overflow-x: auto;
    white-space: nowrap;
    scrollbar-width: thin;
    border-top: 1px solid var(--ceramic-edge);
  }
  .fixes-title {
    flex: none;
    font: 500 12.5px var(--font-ui);
    color: var(--gold);
  }
  .fix {
    flex: none;
    background: var(--ceramic-raised);
    border: 1px solid var(--ceramic-edge);
    border-radius: 4px;
    padding: 2px 7px;
    color: var(--silk);
    font: 400 12px var(--font-code);
    cursor: pointer;
  }
  .fix b {
    color: var(--silk-dim);
    font-weight: 400;
    margin-right: 4px;
  }
  .fix:hover {
    border-color: var(--gold);
  }

  .run {
    border-top: 1px solid var(--ceramic-edge);
    padding: 6px 16px 10px;
  }
  .run-head {
    display: flex;
    align-items: baseline;
    gap: 12px;
    margin-bottom: 6px;
  }
  .run-title {
    font: 500 13px var(--font-ui);
    color: var(--silk-dim);
  }
  .run-status {
    font: 400 12.5px var(--font-ui);
    color: var(--silk-dim);
  }
  .run-status.done {
    color: #8fcf8a;
  }
  .run-status.input {
    color: var(--gold);
  }
  .run-status.loop,
  .run-status.error {
    color: var(--fault);
  }
  .run-body {
    display: grid;
    grid-template-columns: 1fr 210px;
    gap: 12px;
  }
  .screen {
    margin: 0;
    height: 132px;
    overflow: auto;
    padding: 8px 10px;
    background: #000;
    color: #c8c8c8;
    border-radius: 4px;
    font: 400 13px/1.35 var(--font-code);
    white-space: pre-wrap;
  }
  .side {
    display: grid;
    gap: 8px;
    align-content: start;
  }
  .input {
    display: grid;
    gap: 3px;
    font: 500 12px var(--font-ui);
    color: var(--silk-dim);
  }
  .input textarea {
    resize: none;
    background: var(--ceramic-raised);
    color: var(--silk);
    border: 1px solid var(--ceramic-edge);
    border-radius: 4px;
    padding: 4px 6px;
    font: 400 12.5px var(--font-code);
  }
  .input textarea:focus {
    outline: 1px solid var(--gold);
  }
  .regs {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 4px 8px;
    margin: 0;
    font: 400 12px var(--font-code);
  }
  .regs div {
    display: flex;
    gap: 5px;
  }
  .regs dt {
    color: var(--silk-dim);
  }
  .regs dd {
    margin: 0;
    color: var(--silk);
  }

  .pane-title {
    margin: 0;
    padding: 8px 16px 0;
    font: 500 13px var(--font-ui);
    color: var(--silk-dim);
  }

  .pane-body {
    min-height: 0;
  }

  /* the 8086's gold pins, between the C going in and the assembly coming out */
  .pins {
    background:
      repeating-linear-gradient(
        to bottom,
        transparent 0 10px,
        var(--gold-deep) 10px 12px,
        var(--gold) 12px 16px,
        var(--gold-deep) 16px 18px,
        transparent 18px 28px
      )
      center / 8px 100% no-repeat,
      linear-gradient(var(--ceramic-edge), var(--ceramic-edge)) center / 1px 100% no-repeat;
  }

  .status {
    display: flex;
    align-items: center;
    gap: 16px;
    padding: 7px 16px;
    border-top: 1px solid var(--ceramic-edge);
    background: var(--ceramic-raised);
    font-size: 13.5px;
    min-height: 34px;
  }
  .fault {
    background: none;
    border: 0;
    padding: 0;
    color: var(--fault);
    font: 500 13.5px var(--font-code);
    cursor: pointer;
    text-align: left;
  }
  .fault:hover {
    text-decoration: underline;
  }
  .ok {
    color: var(--silk);
  }
  .warn {
    color: var(--gold);
  }
  .hint-inline {
    color: var(--silk-dim);
  }
  .hint {
    margin-left: auto;
    color: var(--silk-dim);
  }

  @media (max-width: 760px) {
    .bar {
      flex-wrap: wrap;
    }
    .panes {
      grid-template-columns: 1fr;
      grid-template-rows: 1fr 18px 1fr;
    }
    .pins {
      background:
        repeating-linear-gradient(
          to right,
          transparent 0 10px,
          var(--gold-deep) 10px 12px,
          var(--gold) 12px 16px,
          var(--gold-deep) 16px 18px,
          transparent 18px 28px
        )
        center / 100% 8px no-repeat;
    }
  }
</style>
