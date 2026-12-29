// Duas abas abertas: uma atualiza, e a outra precisa oferecer a recarga e obedecer ao toque.
import test from 'node:test';
import assert from 'node:assert/strict';
import { initServiceWorkerUpdates } from '../js/pwa.js';

function aba({ controlada = true } = {}) {
  const ouvintes = {};
  const estado = { recargas: 0, avisos: [], mensagens: [] };
  const esperando = { state: 'installed', postMessage: (m) => estado.mensagens.push(m.type) };
  const reg = { waiting: null, installing: null, addEventListener() {}, update: async () => {} };
  const trocar = {
    window: { addEventListener() {}, location: { reload: () => { estado.recargas += 1; } } },
    document: { readyState: 'complete', visibilityState: 'visible', addEventListener() {} },
    location: { protocol: 'https:' },
    navigator: {
      onLine: true,
      serviceWorker: {
        controller: controlada ? {} : null,
        register: async () => reg,
        getRegistration: async () => reg,
        addEventListener: (nome, f) => { ouvintes[nome] = f; }
      }
    }
  };
  const antes = Object.fromEntries(Object.keys(trocar).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  for (const [k, value] of Object.entries(trocar)) Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  const app = initServiceWorkerUpdates({ version: '9.9.9', onToast: (texto, opcoes) => estado.avisos.push({ texto, ...opcoes }) });
  return {
    estado, app, reg, esperando,
    versaoTrocou: () => ouvintes.controllerchange(),
    fechar: () => { for (const [k, d] of Object.entries(antes)) { if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; } }
  };
}

test('outra aba trocou a versão: avisa, e o toque recarrega uma vez só', async () => {
  const a = aba();
  try {
    a.versaoTrocou();
    assert.equal(a.estado.recargas, 0, 'não recarrega sozinho no meio do uso');
    assert.equal(a.estado.avisos.at(-1).actionLabel, 'Atualizar');
    a.estado.avisos.at(-1).onAction();
    a.estado.avisos.at(-1).onAction();
    assert.equal(a.estado.recargas, 1);
  } finally { a.fechar(); }
});

test('aviso fechado sem tocar: Verificar atualizações oferece de novo, em vez de dizer que está em dia', async () => {
  const a = aba();
  try {
    a.versaoTrocou();
    assert.deepEqual(await a.app.checkForUpdatesManual(), { status: 'update_available' });
    a.estado.avisos.at(-1).onAction();
    assert.equal(a.estado.recargas, 1);
  } finally { a.fechar(); }
});

test('esta aba pediu a troca: recarrega assim que a versão nova assume', async () => {
  const a = aba();
  try {
    assert.equal(a.app.applyWaitingUpdate(a.esperando), true);
    assert.deepEqual(a.estado.mensagens, ['SKIP_WAITING']);
    assert.equal(a.estado.recargas, 0);
    a.versaoTrocou();
    assert.equal(a.estado.recargas, 1);
  } finally { a.fechar(); }
});

test('primeira visita: a instalação não mostra aviso nem recarrega', async () => {
  const a = aba({ controlada: false });
  try {
    a.versaoTrocou();
    assert.equal(a.estado.recargas, 0);
    assert.equal(a.estado.avisos.length, 0);
  } finally { a.fechar(); }
});
