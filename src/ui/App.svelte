<script lang="ts">
  import { compile, type Template } from '../compiler';
  import Editor from './Editor.svelte';
  import { openC, saveAsm } from './files';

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
  let notice = $state('');
  let fileName = $state('program');
  let cEditor: Editor;

  let timer: ReturnType<typeof setTimeout> | undefined;
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;

  function convert() {
    clearTimeout(timer);
    const res = compile(source, { template, lib, regs });
    if (res.ok) {
      asm = res.asm;
      error = null;
    } else {
      error = { line: res.error.line, message: res.error.message };
    }
  }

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
