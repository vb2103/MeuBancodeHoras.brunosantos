// Lançar mais rápido e "Você tirou essa folga?"
import assert from 'node:assert/strict';
import test from 'node:test';
import { getPastPlannedQuestions, loadPostponed, savePostponed } from '../js/past-planned.js';
import { collectUserStorageKeysToClear } from '../js/pwa.js';
import { getLastManualCredit, loadPunchMemory, savePunchMemory } from '../js/quick-entry.js';

const store = (start = {}) => {
  const map = new Map(Object.entries(start));
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k),
    key: (i) => [...map.keys()][i] ?? null,
    get length() { return map.size; }
  };
};
const leave = (id, date, extra = {}) => ({ id, date, title: 'Folga', type: 'debit', category: 'time_off', minutes: 480, status: 'planned', ...extra });
const credit = (id, createdAt, extra = {}) => ({ id, createdAt, date: '2026-12-10', title: 'Plantão', type: 'credit', category: 'overtime', minutes: 180, workedMinutes: 120, status: 'realized', notes: '', ...extra });

test('Ponto: cada conta lembra o seu, e valor estranho não entra no formulário', () => {
  const s = store();
  savePunchMemory('a', { entryTime: '09:15', breakMode: 'custom', breakText: '00:40', wholeDay: true }, s);
  assert.deepEqual(loadPunchMemory('a', s), { entryTime: '09:15', breakMode: 'custom', breakText: '00:40', wholeDay: true });
  assert.equal(loadPunchMemory('b', s), null);
  savePunchMemory('b', { entryTime: '08:00', breakMode: 'x', wholeDay: 'sim' }, s);
  assert.deepEqual(loadPunchMemory('b', s), { entryTime: '08:00', breakMode: '60', breakText: '', wholeDay: null });
  savePunchMemory('b', { entryTime: '99:99' }, s);
  assert.equal(loadPunchMemory('b', s), null);
  assert.equal(loadPunchMemory('c', store({ saldohoras_ponto_v1_c: '{' })), null);
  assert.doesNotThrow(() => savePunchMemory('a', {}, { setItem() { throw new Error('cheio'); } }));
});

test('Sair da conta apaga do aparelho o ponto e as perguntas adiadas', () => {
  const s = store({ saldohoras_ponto_v1_a: '{}', saldohoras_depois_v1_a: '{}', saldohoras_theme: 'dark' });
  assert.deepEqual([...collectUserStorageKeysToClear(s)].sort(), ['saldohoras_depois_v1_a', 'saldohoras_ponto_v1_a']);
});

test('Repetir o último: vale o registrado por último, só hora extra ou "outro" lançado à mão', () => {
  assert.equal(getLastManualCredit([]), null);
  const list = [
    credit('antigo', '2026-12-01T10:00:00Z', { date: '2026-12-20' }),
    credit('ultimo', '2026-12-05T10:00:00+00:00', { date: '2026-12-02' }),
    credit('feriado', '2026-12-20T10:00:00Z', { category: 'holiday' }),
    credit('ajuste', '2026-12-20T10:00:00Z', { category: 'adjustment' }),
    credit('ciclo', '2026-12-20T10:00:00Z', { notes: 'Do ciclo anterior' }),
    credit('exemplo', '2026-12-20T10:00:00Z', { isDemo: true }),
    leave('folga', '2026-12-20', { createdAt: '2026-12-20T10:00:00Z' })
  ];
  assert.equal(getLastManualCredit(list).id, 'ultimo');
  assert.equal(getLastManualCredit([credit('a', '', { date: '2026-12-01' }), credit('b', '', { date: '2026-12-03' })]).id, 'b');
});

const ids = (list) => list.map((q) => q.map((e) => e.id).join('+'));

test('Previstos que passaram: do mais antigo para o mais novo, sem hoje nem futuro nem realizado', () => {
  const list = [
    leave('hoje', '2026-12-26'), leave('futuro', '2027-01-15'), leave('feita', '2026-12-01', { status: 'realized' }),
    leave('b', '2026-12-18'), credit('c', '', { date: '2026-12-10', status: 'planned' }), leave('a', '2026-12-04')
  ];
  assert.deepEqual(ids(getPastPlannedQuestions(list, '2026-12-26')), ['a', 'c', 'b']);
  assert.deepEqual(ids(getPastPlannedQuestions(list, '2026-12-26', { postponed: ['a'] })), ['c', 'b']);
});

test('Dias seguidos da mesma folga viram uma pergunta, pulando fim de semana e feriado', () => {
  const list = [
    leave('qui', '2026-12-17'), leave('sex', '2026-12-18'), leave('seg', '2026-12-21'),
    leave('outra-semana', '2026-12-28'), leave('ter-outra', '2026-12-22', { title: 'Consulta' }), leave('longe', '2026-12-30')
  ];
  assert.deepEqual(ids(getPastPlannedQuestions(list, '2027-01-02')), ['qui+sex+seg', 'ter-outra', 'outra-semana', 'longe']);
  assert.deepEqual(ids(getPastPlannedQuestions([leave('qui', '2026-12-24'), leave('seg', '2026-12-28')], '2027-01-02', { isHoliday: (d) => d === '2026-12-25' })), ['qui+seg']);
  assert.deepEqual(ids(getPastPlannedQuestions(list.slice(0, 3), '2027-01-02', { separate: new Set(['qui', 'sex', 'seg']) })), ['qui', 'sex', 'seg']);
  assert.deepEqual(ids(getPastPlannedQuestions([leave('a', '2026-12-17'), leave('b', '2026-12-17')], '2027-01-02')), ['a', 'b'], 'mesmo dia não é período');
  assert.deepEqual(ids(getPastPlannedQuestions([leave('a', '2026-12-17'), leave('b', '2026-12-18', { minutes: 240 })], '2027-01-02')), ['a', 'b'], 'horas diferentes');
});

test('X adia só até o dia seguinte, por conta', () => {
  const s = store();
  savePostponed('a', '2026-12-26', ['x'], s);
  assert.deepEqual(loadPostponed('a', '2026-12-26', s), ['x']);
  assert.deepEqual(loadPostponed('a', '2026-12-27', s), []);
  assert.deepEqual(loadPostponed('b', '2026-12-26', s), []);
});
