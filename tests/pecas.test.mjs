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

test('na tela, na mensagem e nos arquivos é "1 dia", não "1,0 dias"', async () => {
  const { formatDaysForScreen, formatDaysFromMinutes } = await import('../js/time.js');
  assert.deepEqual([480, -480, 960, 840, 0, 4800].map((m) => formatDaysForScreen(m, 480)), ['1 dia', '-1 dia', '2 dias', '1,8 dias', '0 dias', '10 dias']);
  assert.equal(formatDaysFromMinutes(480, 480), '1,0 dias');
  assert.match(readFileSync(new URL('../js/export.js', import.meta.url), 'utf8'), /formatDaysForScreen as formatDaysFromMinutes/);
});

test('Instalar no celular mostra os passos do aparelho certo', () => {
  const html = readFileSync(new URL('../app.html', import.meta.url), 'utf8');
  assert.match(html, /<ol id="installStepsIphone" class="s-cartao[\s\S]*?Safari[\s\S]*?<\/ol>/);
  assert.match(html, /<ol id="installStepsAndroid" class="hidden [\s\S]*?três pontinhos[\s\S]*?<\/ol>/);
});

test('PDF e Excel do ciclo encerrado mostram o que cada linha somou ou descontou', async () => {
  const { withDeltaMinutes } = await import('../js/time.js');
  const rows = withDeltaMinutes([{ type: 'credit', minutes: 180, runningMinutes: 180 }, { type: 'debit', minutes: 60, runningMinutes: 120 }]);
  assert.deepEqual(rows.map((row) => [row.deltaMinutes, row.runningMinutes]), [[180, 180], [-60, 120]]);
  assert.match(readFileSync(new URL('../js/main.js', import.meta.url), 'utf8'), /const rows = withDeltaMinutes\(/);
});
