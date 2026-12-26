// Conferir com a empresa e meta de folga.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { computeCycleCarryOver } from '../js/cycles.js';
import { buildParamsPayload, normalizeSettingsRow } from '../js/db.js';
import {
  buildCheckMessage, computeGoalProgress, findDifferenceReasons, formatGoalLine, getBalanceOn, getGoal,
  newestExtras, normalizeExtras, putExtra, sameExtras
} from '../js/extras.js';
import { loadGuestState, saveGuestState } from '../js/guest.js';
import { applyQueueToState, enqueueSyncOp } from '../js/sync-queue.js';

const settings = { dailyMinutes: 480, overtimeMultiplier: 1.5, holidayMultiplier: 1.4, stateUf: 'SP', userName: 'Ana' };
let serial = 0;
const entry = (date, minutes, extra = {}) => {
  serial += 1;
  return {
    id: `00000000-0000-4000-8000-${String(serial).padStart(12, '0')}`,
    date, minutes: Math.abs(minutes), workedMinutes: Math.abs(minutes), multiplier: 1, type: minutes < 0 ? 'debit' : 'credit',
    category: minutes < 0 ? 'time_off' : 'overtime', status: 'realized', title: `Item ${serial}`, notes: '', expiry: '',
    createdAt: '2026-01-01T00:00:00Z', ...extra
  };
};
const balance = (entries, date, cycles = []) => getBalanceOn(entries, cycles, date);
const reasons = (entries, dateISO, diff, extra = {}) => findDifferenceReasons({
  entries, cycles: [], settings, dateISO, diff, todayISO: '2026-12-26', ...extra
});
const ids = (list) => list.map((item) => item.id);

// ==================== SALDO NUMA DATA ====================
test('Saldo na data: só o realizado até o dia, com as horas vencidas ainda no saldo', () => {
  const entries = [
    entry('2026-01-10', 600, { expiry: '2026-06-10' }), // vencida e não usada
    entry('2026-11-30', 60),
    entry('2026-12-01', 120),
    entry('2026-11-20', 480, { status: 'planned' }),
    entry('2026-11-25', -90)
  ];
  assert.equal(balance(entries, '2026-11-30'), 570);
  assert.equal(balance(entries, '2026-12-01'), 690);
  assert.equal(balance(entries, '2025-12-31'), 0);
  assert.equal(balance([entry('2026-11-01', -150)], '2026-11-30'), -150);
});

test('Saldo na data: atravessa um ciclo encerrado sem contar a sobra duas vezes', () => {
  const before = [
    entry('2026-10-01', 300, { expiry: '2027-04-01' }),
    entry('2026-11-10', 200, { expiry: '2027-05-10' }),
    entry('2026-12-05', -350),
    entry('2027-01-10', -480, { status: 'planned' })
  ];
  const { archivedCycle, nextEntries } = computeCycleCarryOver(before, settings, { closingDate: '2026-12-10' });
  assert.equal(balance(nextEntries, '2026-12-26', [archivedCycle]), 150, 'depois da virada vale o ciclo novo');
  assert.equal(balance(nextEntries, '2026-11-30', [archivedCycle]), 500, 'antes da folga de dezembro havia 08:20');
  assert.equal(balance(nextEntries, '2026-12-10', [archivedCycle]), 150);
  assert.equal(balance(nextEntries, '2026-10-15', [archivedCycle]), 300);

  // Esquecido e lançado depois da virada: também existia naquela data. Mudar a observação da sobra não a duplica.
  const later = [...nextEntries.map((e) => ({ ...e, notes: 'minha nota' })), entry('2026-11-15', 45)];
  assert.equal(balance(later, '2026-11-30', [archivedCycle]), 545);
  assert.equal(balance(later, '2026-12-26', [archivedCycle]), 195);
});

test('Saldo na data: dois ciclos encerrados, saldo negativo levado adiante e ciclo zerado', () => {
  const one = computeCycleCarryOver([entry('2026-05-01', 60), entry('2026-05-20', -200)], settings, { closingDate: '2026-06-01' });
  assert.equal(one.nextEntries[0].type, 'debit');
  const two = computeCycleCarryOver([...one.nextEntries, entry('2026-08-01', 500)], settings, { mode: 'zero', closingDate: '2026-09-01' });
  const cycles = [two.archivedCycle, one.archivedCycle]; // o app guarda do mais novo para o mais antigo
  const now = [...two.nextEntries, entry('2026-10-01', 30)];
  assert.equal(balance(now, '2026-05-10', cycles), 60);
  assert.equal(balance(now, '2026-05-31', cycles), -140);
  assert.equal(balance(now, '2026-08-15', cycles), 360);
  assert.equal(balance(now, '2026-09-01', cycles), 360);
  assert.equal(balance(now, '2026-10-05', cycles), 30, 'ciclo zerado não leva horas');
});

// ==================== POSSÍVEIS MOTIVOS ====================
test('Motivos: sem diferença, nenhum; e só entra o que explica o lado certo', () => {
  const entries = [entry('2026-11-12', 144), entry('2026-11-13', -144)];
  assert.deepEqual(reasons(entries, '2026-11-30', 0), []);
  const more = reasons(entries, '2026-11-30', 144).find((r) => r.id === 'valor');
  assert.deepEqual(ids(more.entries), [entries[0].id], 'app com mais horas: um crédito que falta na empresa');
  const less = reasons(entries, '2026-11-30', -144).find((r) => r.id === 'valor');
  assert.deepEqual(ids(less.entries), [entries[1].id], 'app com menos horas: uma folga que a empresa não descontou');
});

test('Motivos: repetidos no mesmo dia, e o que fecha a conta vem primeiro', () => {
  const entries = [
    entry('2026-11-12', 120, { title: 'Plantão' }), entry('2026-11-12', 120, { title: 'Plantão' }),
    entry('2026-03-01', 90, { expiry: '2026-08-01' })
  ];
  const found = reasons(entries, '2026-11-30', 120);
  assert.deepEqual(ids(found), ['repetido', 'vencidas']);
  assert.equal(found[0].exact, true);
  assert.equal(found[0].entries.length, 2);
});

test('Motivos: previsto com data passada, nos dois lados; previsto para hoje ou depois não', () => {
  const leave = entry('2026-11-20', -480, { status: 'planned' });
  const extra = entry('2026-11-21', 60, { status: 'planned' });
  const today = entry('2026-12-26', -480, { status: 'planned' });
  const list = [entry('2026-01-05', 900), leave, extra, today];
  const more = reasons(list, '2026-12-26', 480).find((r) => r.id === 'previsto');
  assert.deepEqual(ids(more.entries), [leave.id]);
  assert.equal(more.exact, true);
  const less = reasons(list, '2026-12-26', -60).find((r) => r.id === 'previsto');
  assert.deepEqual(ids(less.entries), [extra.id]);
});

test('Motivos: horas vencidas naquela data, já descontadas as folgas', () => {
  const old = entry('2026-01-10', 600, { expiry: '2026-07-10' });
  const list = [old, entry('2026-08-01', -240)];
  const found = reasons(list, '2026-11-30', 360).find((r) => r.id === 'vencidas');
  assert.equal(found.exact, true);
  assert.match(found.text, /^06:00 já tinham vencido/);
  assert.deepEqual(ids(found.entries), [old.id]);
  assert.equal(reasons(list, '2026-07-10', 360).some((r) => r.id === 'vencidas'), false, 'no dia do prazo ainda vale');
});

test('Motivos: adicional a mais no app, somado, ou que falta no app', () => {
  const holiday = entry('2026-11-20', 672, { workedMinutes: 480, multiplier: 1.4, category: 'holiday' });
  const overtime = entry('2026-11-10', 90, { workedMinutes: 60, multiplier: 1.5 });
  const single = reasons([holiday, overtime], '2026-11-30', 192).find((r) => r.id === 'adicional');
  assert.match(single.text, /1,4x.*08:00 em vez de 11:12/);
  assert.match(reasons([holiday, overtime], '2026-11-30', 222).find((r) => r.id === 'adicional').text, /somam 03:42/);
  const plain = entry('2026-11-10', 120);
  const missing = reasons([plain], '2026-11-30', -60).find((r) => r.id === 'adicional');
  assert.match(missing.text, /03:00 em vez de 02:00/);
  assert.equal(reasons([{ ...plain, notes: 'Do ciclo anterior' }], '2026-11-30', -60).some((r) => r.id === 'adicional'), false, 'a sobra já veio com o adicional');
});

test('Motivos: feriado de dia útil sem lançamento, só depois do primeiro uso e nunca ponto facultativo', () => {
  const first = entry('2026-10-01', 60);
  const found = reasons([first], '2026-11-30', -480).find((r) => r.id === 'feriado');
  assert.match(found.text, /20\/11\/2026/);
  assert.match(found.text, /02\/11\/2026/);
  assert.equal(found.entries.length, 0);
  assert.equal(reasons([first], '2026-11-30', 480).some((r) => r.id === 'feriado'), false);
  assert.equal(reasons([entry('2026-11-25', 60)], '2026-11-30', -480).some((r) => r.id === 'feriado'), false);
  assert.equal(reasons([entry('2026-06-01', 60)], '2026-06-05', -480).some((r) => r.id === 'feriado'), false, 'Corpus Christi é facultativo');
  const off = [first, entry('2026-11-20', -480), entry('2026-11-02', 30)];
  assert.equal(reasons(off, '2026-11-30', -480).some((r) => r.id === 'feriado'), false, 'dia com lançamento não entra');
});

test('Motivos: lançados depois da conferência que bateu', () => {
  const lastMatch = { data: '2026-10-31', em: Date.parse('2026-11-01T12:00:00Z') };
  const old = entry('2026-10-10', 60, { createdAt: '2026-10-10T10:00:00Z' });
  const fresh = entry('2026-10-15', 75, { createdAt: '2026-11-10T10:00:00Z' });
  const debit = entry('2026-10-16', -30, { createdAt: '2026-11-10T10:00:00Z' });
  const found = reasons([old, fresh, debit], '2026-11-30', 40, { lastMatch }).find((r) => r.id === 'novos');
  assert.deepEqual(ids(found.entries), [fresh.id]);
  assert.match(found.text, /31\/10\/2026/);
});

test('Motivos: acha o lançamento dentro de um ciclo encerrado', () => {
  const { archivedCycle, nextEntries } = computeCycleCarryOver(
    [entry('2026-10-01', 300), entry('2026-10-20', 144, { title: 'Reunião' })], settings, { closingDate: '2026-12-01' }
  );
  const found = reasons(nextEntries, '2026-10-31', 144, { cycles: [archivedCycle] });
  assert.equal(found[0].entries[0].title, 'Reunião');
});

test('Mensagem para a empresa: educada, com os dois saldos, sem apontar culpado', () => {
  const text = buildCheckMessage({ dateISO: '2026-11-30', companyMinutes: -30, appMinutes: 114, settings });
  assert.match(text, /30\/11\/2026/);
  assert.match(text, /\+01:54/);
  assert.match(text, /-00:30/);
  assert.match(text, /02:24/);
  assert.match(text, /por favor\?\n\nAna$/);
  assert.doesNotMatch(text, /erro|errad/i);
  assert.doesNotMatch(buildCheckMessage({ dateISO: '2026-11-30', companyMinutes: 0, appMinutes: 1, settings: { userName: 'Modo Teste' } }), /Modo Teste/);
});

// ==================== META DE FOLGA ====================
const goal = (dias, extra = {}) => ({ dias, quando: '', nome: '', em: 1, ...extra });
const progress = (entries, g) => computeGoalProgress(entries, g, 480, '2026-12-26');

test('Meta: quanto falta, sem contar o que só está previsto', () => {
  const entries = [entry('2026-12-01', 1056), entry('2027-01-10', 480, { status: 'planned' })];
  const result = progress(entries, goal(3));
  assert.equal(result.missing, 384);
  assert.equal(result.plannedCredits, 480);
  assert.equal(formatGoalLine(goal(3), result), 'Faltam 06:24 para seus 3 dias');
  assert.equal(progress(entries, goal(3, { quando: '2027-01-05' })).plannedCredits, 0, 'previsto para depois da folga não ajuda');
});

test('Meta: folga já marcada desconta, e saldo negativo aumenta o que falta', () => {
  const result = progress([entry('2026-12-01', 960), entry('2027-01-05', -480, { status: 'planned' })], goal(1.5));
  assert.equal(result.available, 480);
  assert.equal(result.missing, 240);
  const negative = progress([entry('2026-12-01', -120)], goal(1));
  assert.equal(negative.missing, 600);
  assert.equal(negative.done, false);
  assert.equal(formatGoalLine(goal(0.5), negative), 'Faltam 10:00 para seu meio dia de folga');
  const later = [entry('2026-12-01', 960), entry('2027-01-05', -480, { status: 'planned' })];
  assert.equal(progress(later, goal(2, { quando: '2027-01-04' })).missing, 0, 'folga marcada para depois da meta não desconta');
  assert.equal(progress(later, goal(2, { quando: '2027-01-05' })).missing, 480, 'folga até o dia da meta desconta');
  assert.equal(progress(later, goal(2, { quando: '2026-12-02' })).missing, 480, 'meta com data vencida desconta todas');
});

test('Meta: avisa só das horas da folga que vencem antes da data, e das já vencidas', () => {
  const entries = [
    entry('2026-01-01', 120, { expiry: '2026-12-01' }),
    entry('2026-08-01', 300, { expiry: '2027-01-20' }),
    entry('2026-12-01', 900, { expiry: '2027-06-01' })
  ];
  const result = progress(entries, goal(1, { quando: '2027-02-01' }));
  assert.equal(result.done, true);
  assert.equal(result.expiredMinutes, 120);
  assert.equal(result.expiringMinutes, 300);
  assert.equal(result.firstExpiry, '2027-01-20');
  assert.equal(progress(entries, goal(1, { quando: '2027-01-20' })).expiringMinutes, 0, 'no dia do prazo ainda vale');
  assert.equal(progress(entries, goal(0.5)).expiringMinutes, 0, 'sem data não há o que avisar');
  // Folga marcada usa as que vencem primeiro
  assert.equal(progress([...entries, entry('2027-01-10', -420, { status: 'planned' })], goal(1, { quando: '2027-02-01' })).expiringMinutes, 0);
  assert.equal(progress(entries, goal(1, { quando: '2026-12-20' })).datePassed, true);
});

test('Meta: virar o ciclo não muda o que falta', () => {
  const before = [entry('2026-10-01', 700, { expiry: '2027-04-01' }), entry('2026-11-01', -100), entry('2027-01-05', -240, { status: 'planned' })];
  const { nextEntries } = computeCycleCarryOver(before, settings, { closingDate: '2026-12-26' });
  assert.deepEqual(progress(nextEntries, goal(1)), progress(before, goal(1)));
});

// ==================== GUARDAR ====================
test('Extras: valor estranho não entra e a ordem das chaves não importa', () => {
  assert.deepEqual(normalizeExtras(null), {});
  assert.deepEqual(normalizeExtras('x'), {});
  assert.deepEqual(normalizeExtras({ conferencia: { data: '2026-13-01', empresa: 1, app: 1, em: 1 }, meta: { dias: 3 }, outro: 1 }), {});
  assert.deepEqual(normalizeExtras({ meta: { dias: 0.7, em: 5 } }), { meta: { em: 5 } });
  assert.equal(normalizeExtras({ meta: { dias: 2, nome: 'a'.repeat(200), em: 1 } }).meta.nome.length, 40);
  const check = { data: '2026-11-30', empresa: -5, app: 10, em: 3 };
  assert.ok(sameExtras({ conferencia: check, meta: { em: 1, dias: 2 } }, { meta: { dias: 2, em: 1 }, conferencia: { em: 3, app: 10, empresa: -5, data: '2026-11-30' } }));
});

test('Extras: vale a gravação mais nova de cada informação, inclusive a remoção', () => {
  const phone = { meta: { dias: 3, em: 10 }, conferencia: { data: '2026-11-30', empresa: 60, app: 60, em: 5 } };
  const desktop = { meta: { em: 20 }, conferencia: { data: '2026-10-31', empresa: 0, app: 0, em: 2 } };
  const merged = newestExtras(phone, desktop, undefined);
  assert.equal(getGoal({ extras: merged }), null);
  assert.equal(merged.conferencia.data, '2026-11-30');
  // Relógio atrasado: gravar de novo sempre vale mais que o que estava lá
  const again = putExtra(merged, 'meta', { dias: 1 }, 1);
  assert.equal(again.meta.em, 21);
  assert.equal(getGoal({ extras: putExtra(again, 'meta', null, 1) }), null);
});

test('Extras: sem a coluna o campo não existe; com ela, vem conferido', () => {
  const row = { user_id: 'u', daily_minutes: 480 };
  assert.equal('extras' in normalizeSettingsRow(row), false);
  assert.deepEqual(normalizeSettingsRow({ ...row, extras: { meta: { dias: 2, em: 1 }, lixo: true } }).extras, { meta: { dias: 2, quando: '', nome: '', em: 1 } });
  assert.equal('extras' in buildParamsPayload({ ...settings, extras: { meta: { dias: 2, em: 1 } } }, 'u'), false, 'só vai para o banco depois de conferir a coluna');
});

test('Extras: fila sem internet não passa por cima de uma meta mais nova da nuvem', () => {
  const queue = enqueueSyncOp([], { kind: 'settings', settings: { ...settings, extras: { meta: { dias: 1, em: 10 } } } });
  const cloud = { settings: { ...settings, extras: { meta: { dias: 4, em: 50 } } }, entries: [] };
  assert.equal(applyQueueToState(cloud, queue).settings.extras.meta.dias, 4);
  // Fila de antes desta versão: não apaga
  const old = enqueueSyncOp([], { kind: 'settings', settings });
  assert.equal(applyQueueToState(cloud, old).settings.extras.meta.dias, 4);
});

test('Extras: ficam guardados no modo sem conta', () => {
  const data = new Map();
  const storage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: (k) => data.delete(k) };
  saveGuestState({ settings: { ...settings, extras: putExtra({}, 'meta', { dias: 2 }, 7) }, entries: [] }, storage);
  assert.equal(loadGuestState(storage).settings.extras.meta.dias, 2);
});

test('Migração 014: idempotente e com limite de tamanho', () => {
  const sql = fs.readFileSync(new URL('../supabase/migrations/014_extras.sql', import.meta.url), 'utf8');
  assert.match(sql, /ADD COLUMN IF NOT EXISTS extras jsonb NOT NULL DEFAULT '\{\}'/);
  assert.match(sql, /DROP CONSTRAINT IF EXISTS bh_params_extras_check/);
  assert.match(sql, /octet_length\(extras::text\) <= 4000/);
});
