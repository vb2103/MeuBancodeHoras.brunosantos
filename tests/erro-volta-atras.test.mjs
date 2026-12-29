// Uma gravação lenta que falha volta atrás só no que ela mexeu, não no que a pessoa fez enquanto esperava.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as queue from '../js/sync-queue.js';
import { MemoryStorage, functions, later, method } from './tela.mjs';

const entry = (n, extra) => ({ id: `22222222-1111-4111-8111-00000000000${n}`, type: 'credit', date: '2026-12-10', title: `Lanc ${n}`, minutes: 60, status: 'planned', ...extra });
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

function app(answer) {
  globalThis.localStorage = new MemoryStorage();
  const wait = () => answer.promise;
  const scope = {
    ...queue, entries: [entry(1), entry(2)], settings: { dailyMinutes: 480 }, currentUser: { id: 'u1' }, isGuestMode: false, localRevision: 0, archivedCycles: [],
    cloud: { saveEntryChecked: wait, deleteEntryChecked: wait }, upsertEntriesBatchToCloud: wait, saveSettingsToCloud: wait,
    hasActiveWorkspace: () => true, shouldQueueChange: () => false, detectOutdatedEntry: async () => '', getLocalDateISO: () => '2026-12-29',
    keepWhileSending: (_ops, send) => send()
  };
  functions('main.js', ['persistCurrentUserSnapshot', 'handleDeleteEntry', 'handleConfirmRealized', 'persistSettings'], scope);
  try { functions('main.js', ['revertEntries'], scope); } catch { /* versão antiga */ }
  return scope;
}
const titles = (scope) => scope.entries.map((e) => e.title).sort();

const actions = {
  excluir: (s) => s.handleDeleteEntry(entry(1).id, { ask: false }),
  confirmar: (s) => s.handleConfirmRealized(entry(1).id, { dataset: {} }),
  editar: (s) => method('saveEntry', s).call(s, entry(1, { title: 'Editado' })),
  'lançar': (s) => method('saveEntry', s).call(s, entry(4)),
  'lançar vários': (s) => method('addEntriesBatch', s).call(s, [entry(4), entry(5)]),
  'zerar saldo inicial': (s) => method('removeEntryQuiet', s).call(s, entry(1).id)
};
for (const [name, act] of Object.entries(actions)) {
  test(`${name}: erro do servidor não some com o que foi lançado no meio`, async () => {
    const answer = later();
    const scope = app(answer);
    const running = act(scope);
    await tick();
    scope.entries = [...scope.entries, entry(3)];
    answer.reject(new Error('internal error'));
    await running;
    assert.deepEqual(titles(scope), ['Lanc 1', 'Lanc 2', 'Lanc 3']);
    assert.equal(scope.entries.find((e) => e.id === entry(1).id).status, 'planned');
    assert.equal(queue.loadUserCache('u1').entries.length, 3, 'a cópia do aparelho também');
  });
}

test('regra: o erro de uma gravação não desfaz a escolha feita depois', async () => {
  const answer = later();
  const scope = app(answer);
  const running = scope.persistSettings({ dailyMinutes: 360 });
  await tick();
  scope.settings = { dailyMinutes: 440 };
  answer.reject(new Error('internal error'));
  await running;
  assert.equal(scope.settings.dailyMinutes, 440);

  const alone = later();
  const other = app(alone);
  const failing = other.persistSettings({ dailyMinutes: 360 });
  alone.reject(new Error('internal error'));
  assert.equal(await failing, false);
  assert.equal(other.settings.dailyMinutes, 480);
});
