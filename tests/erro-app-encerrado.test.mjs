// O aparelho encerra o app durante o "Salvando...": o que a pessoa fez não pode sumir.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as queue from '../js/sync-queue.js';
import { MemoryStorage, functions, later, method } from './tela.mjs';

const UID = '11111111-1111-4111-8111-111111111111';
const entry = (n) => ({ id: `22222222-1111-4111-8111-00000000000${n}`, type: 'credit', date: '2026-12-10', title: `Lanc ${n}`, minutes: 60, updatedAt: 'v1' });

function app(entries, cloud) {
  globalThis.localStorage = new MemoryStorage();
  const scope = {
    ...queue, entries, cloud, currentUser: { id: UID }, isGuestMode: false, activeFlushRun: null, archivedCycles: [], localRevision: 0, settings: {},
    hasActiveWorkspace: () => true, shouldQueueChange: () => false, detectOutdatedEntry: async () => '',
    upsertEntriesBatchToCloud: cloud.upsertEntriesBatchToCloud,
    inFlightKey: (id) => `${id}:no-ar`, isBrowserOffline: () => false
  };
  functions('main.js', ['persistCurrentUserSnapshot', 'enqueueLocalSync', 'clearSyncedQueueOps', 'upsertOp', 'adoptVersions', 'isArchivedEntryId'], scope);
  // As duas funções do conserto (na versão antiga não existem)
  try { functions('main.js', ['keepWhileSending', 'recoverInFlight'], scope); } catch { scope.recoverInFlight = () => {}; }
  scope.getLocalDateISO = () => '2026-12-29';
  return scope;
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
/** O que o app mostra ao reabrir, com a nuvem ainda como estava. */
const reopen = (scope, cloudEntries) => {
  scope.recoverInFlight(UID);
  return queue.applyQueueToState({ settings: {}, entries: cloudEntries }, queue.loadSyncQueue(UID)).entries.map((e) => e.title);
};

test('app encerrado enquanto salvava: lançamento novo continua', async () => {
  const scope = app([entry(1)], { saveEntryChecked: () => new Promise(() => {}) });
  void method('saveEntry', scope).call(scope, { ...entry(2), updatedAt: undefined });
  await tick();
  assert.deepEqual(reopen(scope, [entry(1)]), ['Lanc 1', 'Lanc 2']);
  assert.equal(queue.loadSyncQueue(UID)[0].tried.length, 1, 'sabe que o envio pode ter chegado, para não duplicar');
});

test('app encerrado enquanto salvava: edição continua', async () => {
  const scope = app([entry(1)], { saveEntryChecked: () => new Promise(() => {}) });
  void method('saveEntry', scope).call(scope, { ...entry(1), title: 'Editado' });
  await tick();
  assert.deepEqual(reopen(scope, [entry(1)]), ['Editado']);
});

test('app encerrado enquanto conferia a nuvem antes de salvar: edição e confirmação continuam', async () => {
  const scope = app([entry(1)], {});
  scope.detectOutdatedEntry = () => new Promise(() => {});
  void method('saveEntry', scope).call(scope, { ...entry(1), title: 'Editado' });
  await tick();
  assert.deepEqual(reopen(scope, [entry(1)]), ['Editado']);

  const other = app([{ ...entry(1), status: 'planned' }], {});
  other.detectOutdatedEntry = () => new Promise(() => {});
  functions('main.js', ['handleConfirmRealized'], other);
  void other.handleConfirmRealized(entry(1).id, { dataset: {} });
  await tick();
  other.recoverInFlight(UID);
  assert.equal(queue.loadSyncQueue(UID)[0].entry.status, 'realized');
});

test('app encerrado enquanto excluía: continua excluído', async () => {
  const scope = app([entry(1), entry(2)], { deleteEntryChecked: () => new Promise(() => {}) });
  functions('main.js', ['handleDeleteEntry'], scope);
  void scope.handleDeleteEntry(entry(2).id, { ask: false });
  await tick();
  assert.deepEqual(reopen(scope, [entry(1), entry(2)]), ['Lanc 1']);
});

test('app encerrado enquanto lançava vários dias: todos continuam', async () => {
  const scope = app([], { upsertEntriesBatchToCloud: () => new Promise(() => {}) });
  void method('addEntriesBatch', scope).call(scope, [entry(1), entry(2)]);
  await tick();
  assert.deepEqual(reopen(scope, []), ['Lanc 1', 'Lanc 2']);
});

test('gravação respondida não deixa nada para reenviar', async () => {
  const answer = later();
  const scope = app([], { saveEntryChecked: () => answer.promise });
  const saving = method('saveEntry', scope).call(scope, entry(1));
  await tick();
  assert.equal(queue.countStoredPendingOps(), 1, 'sair da conta agora avisa que há algo sem enviar');
  answer.resolve({ status: 'ok', version: 'v2' });
  assert.equal(await saving, true);
  scope.recoverInFlight(UID);
  assert.equal(queue.countStoredPendingOps(), 0);
});

test('o que já estava na fila é mais novo do que o envio interrompido', () => {
  const scope = app([], {});
  queue.saveSyncQueue(UID, [{ kind: 'delete', id: entry(1).id, ts: 2, base: 'v1' }]);
  queue.saveSyncQueue(`${UID}:no-ar`, [{ kind: 'upsert', entry: entry(1), mode: 'edit', base: 'v1', tried: [entry(1)], ts: 1 }]);
  scope.recoverInFlight(UID);
  const [op, ...rest] = queue.loadSyncQueue(UID);
  assert.deepEqual([op.kind, op.tried.length, rest.length], ['delete', 1, 0]);
});
