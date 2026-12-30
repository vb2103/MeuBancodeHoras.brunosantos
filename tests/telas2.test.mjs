// Mensagem para o RH, Relatório e cópia, ajustes, conta, Ajuda e primeira abertura.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { listChanges } from '../js/lixeira.js';

const read = (name) => fs.readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const app = read('app.html');
const part = (name) => app.split(`TELA ${name}: começo`)[1].split(`TELA ${name}: fim`)[0];

test('a frase sobre quem consegue ver os dados é a mesma na Ajuda e na página inicial', () => {
  const sentence = 'As horas e as observações não aparecem para ela no dia a dia, mas ela consegue abrir, porque também cuida do servidor onde tudo fica guardado.';
  assert.ok(part('ajuda').includes(sentence));
  assert.ok(read('index.html').includes(sentence));
});

test('toda parte que abre aponta para um corpo que existe e começa fechado', () => {
  for (const name of ['rh', 'relatorio', 'regra', 'perfil', 'ajuda']) {
    const html = part(name);
    const folds = [...html.matchAll(/<button[^>]*aria-expanded="(\w+)"[^>]*aria-controls="([\w-]+)"/g)];
    assert.ok(folds.length, name);
    for (const [, expanded, id] of folds) {
      assert.equal(expanded, 'false', id);
      assert.match(html, new RegExp(`id="${id}"[^>]*class="hidden`), id);
    }
  }
});

test('relatório: restaurar cópia recebe o teclado e as opções do PDF começam ligadas, com o papel em pé', () => {
  const html = part('relatorio');
  const input = html.match(/<input type="file"[^>]*>/)[0];
  assert.doesNotMatch(input, /hidden|tabindex/);
  assert.match(html, /id="exportOptIncludeFifo" checked/);
  assert.match(html, /id="exportOptIncludeSignatures" checked/);
  assert.ok(html.indexOf('value="portrait"') < html.indexOf('value="landscape"'));
  // Estes nomes entram no código que confere o PDF e a cópia
  const source = read('js/export-modal.js');
  assert.match(source, /scopeLabel/);
});

test('primeira abertura: experimentar vem primeiro, e nada do formulário some', () => {
  const html = app.split('id="authScreen"')[1].split('SKELETON')[0];
  const order = ['startGuestModeBtn', 'tabAuthSignup', 'tabAuthLogin', 'authForm'].map((id) => html.indexOf(`id="${id}"`));
  assert.ok(order.every((at, i) => at > 0 && (i === 0 || at > order[i - 1])));
  const auth = read('js/auth.js');
  // Link vencido, mudanças por enviar ou conta guardada no aparelho caem em Entrar, onde o aviso aparece
  assert.match(auth, /!requestedInitialMode && !hasLinkError && !pendingCount && !readStoredSession\(\)/);
});

test('lixeira: diz em horas quanto vale cada hora', () => {
  const entry = { type: 'credit', status: 'realized', category: 'overtime', title: 'x', date: '2026-01-05', minutes: 60, worked_minutes: 60, multiplier: 1 };
  const worth = (multiplier) => listChanges(entry, { ...entry, multiplier }, String).find((c) => c.label === 'Quanto vale cada hora')?.back;
  assert.deepEqual([1.4, 1.5, 2, 2.5].map(worth), ['1h24', '1h30', '2 horas', '2h30']);
});

test('janelas restantes no desenho novo e regra própria só na tela', async () => {
  for (const id of ['deleteAccountModal', 'shortcutsModal', 'cyclesModal', 'cycleDetailModal', 'guestMigrationModal', 'reminderModal', 'ruleLinkModal', 'iosInstallModal', 'twoStepModal']) {
    assert.match(app, new RegExp(`<div id="${id}" role="dialog" aria-modal="true" aria-labelledby="\\w+"[^>]* class="t-modal s-janela hidden">`), id);
  }
  const { getActiveRuleSummary, getRuleNameForScreen, formatHourWorth } = await import('../js/rules-catalog.js');
  assert.equal(getActiveRuleSummary({ unionMode: 'custom' }), 'Regra Personalizada', 'arquivos e ciclos salvos não mudam');
  assert.equal(getRuleNameForScreen({ unionMode: 'custom' }), 'Regra própria');
  assert.deepEqual([1, 1.4, 1.5, 2].map(formatHourWorth), ['1 hora', '1h24', '1h30', '2 horas']);
});
