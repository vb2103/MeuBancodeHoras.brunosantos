// Ao dividir as telas em arquivos, uma chamada pode ficar apontando para uma peça que mudou de lugar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

test('toda peça das janelas chamada pelo app existe', () => {
  const folder = new URL('../js/', import.meta.url);
  const read = (file) => readFileSync(new URL(file, folder), 'utf8');
  const windows = read('modals.js');
  const missing = [];
  for (const file of readdirSync(folder).filter((name) => name.endsWith('.js'))) {
    for (const [, name] of read(file).matchAll(/\bmodals\??\.([A-Za-z]\w*)\??\.?\(/g)) {
      const offered = windows.slice(windows.lastIndexOf('\n  return {'));
      if (!new RegExp(`\\b${name}\\b`).test(offered) && !new RegExp(`modals\\.${name} =`).test(read('main.js'))) missing.push(`${file}: ${name}`);
    }
  }
  assert.deepEqual([...new Set(missing)], []);
});
