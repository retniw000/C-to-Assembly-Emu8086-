// Open and save files. Inside the desktop app this uses Tauri's dialogs;
// in a normal browser (npm run dev) it falls back to the browser's own.

const inTauri = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export async function openC(): Promise<{ name: string; text: string } | null> {
  if (inTauri()) {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const { readTextFile } = await import('@tauri-apps/plugin-fs');
    const path = await open({
      multiple: false,
      filters: [{ name: 'C source', extensions: ['c', 'txt'] }],
    });
    if (typeof path !== 'string') return null;
    return { name: path.split(/[\\/]/).pop() ?? path, text: await readTextFile(path) };
  }
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.c,.txt';
    input.onchange = async () => {
      const f = input.files?.[0];
      resolve(f ? { name: f.name, text: await f.text() } : null);
    };
    input.click();
  });
}

/** Returns the saved file name, or null if cancelled. */
export async function saveAsm(text: string, suggested = 'program.asm'): Promise<string | null> {
  // emu8086 is a Windows program: use CRLF line endings
  const body = text.replace(/\r?\n/g, '\r\n');
  if (inTauri()) {
    const { save } = await import('@tauri-apps/plugin-dialog');
    const { writeTextFile } = await import('@tauri-apps/plugin-fs');
    const path = await save({ defaultPath: suggested, filters: [{ name: 'Assembly', extensions: ['asm'] }] });
    if (!path) return null;
    await writeTextFile(path, body);
    return path.split(/[\\/]/).pop() ?? path;
  }
  const url = URL.createObjectURL(new Blob([body], { type: 'text/plain' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = suggested;
  a.click();
  URL.revokeObjectURL(url);
  return suggested;
}
