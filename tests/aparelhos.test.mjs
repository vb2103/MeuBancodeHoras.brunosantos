import assert from 'node:assert/strict';
import test from 'node:test';
import { deriveUUID } from '../js/config.js';
import { compareClosedCycles } from '../js/db.js';
import { addConflict, applyQueueToState, clearConflicts, enqueueSyncOp, loadConflicts } from '../js/sync-queue.js';

const entry = (minutes, title = 'Extra') => ({ id: 'e1', title, minutes, type: 'credit', status: 'realized', date: '2026-12-01' });
const memory = () => {
  const data = new Map();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: (k) => data.delete(k) };
};

test('duas edições sem internet partem da versão vista na primeira', () => {
  let queue = enqueueSyncOp([], { kind: 'upsert', entry: entry(180), mode: 'edit', base: 'v1' });
  queue = enqueueSyncOp(queue, { kind: 'upsert', entry: entry(240), mode: 'edit', base: 'v2' });
  assert.equal(queue.length, 1);
  assert.equal(queue[0].base, 'v1');
  assert.equal(queue[0].entry.minutes, 240);
});

test('excluir e desfazer sem internet não vira um lançamento novo', () => {
  let queue = enqueueSyncOp([], { kind: 'delete', id: 'e1', base: 'v1', was: entry(120) });
  queue = enqueueSyncOp(queue, { kind: 'upsert', entry: entry(120), mode: 'restore' });
  assert.deepEqual([queue.length, queue[0].mode, queue[0].base], [1, 'edit', 'v1']);
});

test('edição na fila não traz de volta o que foi excluído em outro aparelho', () => {
  const edited = [{ kind: 'upsert', id: 'e1', entry: entry(180), mode: 'edit', base: 'v1' }];
  assert.equal(applyQueueToState({ entries: [] }, edited).entries.length, 0);
  const created = [{ kind: 'upsert', id: 'e1', entry: entry(180), mode: 'create' }];
  assert.equal(applyQueueToState({ entries: [] }, created).entries.length, 1);
});

test('encerramento na fila troca os lançamentos uma vez só', () => {
  const carried = { ...entry(120), id: 'n1' };
  const op = { kind: 'rollover', cycleId: 'c1', cycle: { id: 'c1' }, entries: [carried], removed: [{ id: 'e1', base: 'v1' }] };
  const queue = enqueueSyncOp(enqueueSyncOp([], op), op);
  assert.equal(queue.length, 1);
  for (const cloud of [[entry(120)], [carried]]) {
    assert.deepEqual(applyQueueToState({ entries: cloud }, queue).entries.map((e) => e.id), ['n1']);
  }
});

test('o que não foi aplicado fica guardado até a pessoa ver', () => {
  const storage = memory();
  addConflict('u1', { key: 'upsert:e1', typed: entry(180) }, storage);
  addConflict('u1', { key: 'upsert:e1', typed: entry(240) }, storage);
  assert.deepEqual(loadConflicts('u1', storage).map((c) => c.typed.minutes), [240]);
  assert.deepEqual(loadConflicts('u2', storage), []);
  clearConflicts('u1', storage);
  assert.deepEqual(loadConflicts('u1', storage), []);
});

test('desfazer uma exclusão que pode ter chegado à nuvem recria o lançamento', () => {
  let queue = enqueueSyncOp([], { kind: 'delete', id: 'e1', base: 'v1', was: entry(120), maybeSent: true });
  queue = enqueueSyncOp(queue, { kind: 'upsert', entry: entry(120), mode: 'restore' });
  assert.deepEqual([queue[0].mode, queue[0].base], ['restore', 'v1']);
});

test('ciclo encerrado no arquivo com lançamentos ainda abertos aqui não entra em dobro', () => {
  const row = (id, minutes, type = 'credit') => ({ id, date: '2026-12-01', title: 'Item', type, minutes, expiry: '', notes: '' });
  const own = (id) => deriveUUID(`import:u1:${id}`);
  const cycle = { id: 'c1', entries: [row('a', 480), row('b', 180, 'debit')] };
  const carried = [row('n', 300)];
  // A conta recebeu os mesmos lançamentos antes, com números próprios
  const inAccount = [row(own('a'), 480), row(own('b'), 180, 'debit')];
  assert.equal(compareClosedCycles([cycle], carried, inAccount, [], 'u1').relation, 'same');
  // Encerrados na conta em outro ciclo, ou reconhecíveis só pelo conteúdo
  assert.equal(compareClosedCycles([cycle], carried, [row('z', 300)], [{ id: 'c2', entries: inAccount }], 'u1').relation, 'mixed');
  assert.equal(compareClosedCycles([cycle], carried, [row('x', 480)], [], 'u1').relation, 'mixed');
  // Sem conta: editado depois da cópia não pode ser descartado
  assert.equal(compareClosedCycles([cycle], carried, [row('a', 600), row('b', 180, 'debit')], []).relation, 'mixed');
  assert.equal(compareClosedCycles([cycle], carried, [row('a', 480), row('b', 180, 'debit')], []).relation, 'same');
  // Sem relação, ou o que sobrou já está aqui
  assert.equal(compareClosedCycles([cycle], carried, [row('y', 60)], []).relation, 'none');
  assert.equal(compareClosedCycles([{ id: 'c1', entries: [row('a', 480)] }], [row('n', 480)], [row('x', 480)], []).relation, 'none');
});
