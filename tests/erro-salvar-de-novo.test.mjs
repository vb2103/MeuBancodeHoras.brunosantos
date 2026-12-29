// O servidor grava, responde com erro (504) e a pessoa salva de novo: as horas não podem dobrar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { addDaysToISO, generateUUID, getLeaveStage } from '../js/config.js';
import { applyMultiplierToMinutes } from '../js/time.js';
import { fakePage, functions, listener } from './tela.mjs';

function screen(values, extra = {}) {
  const sent = [];
  const answers = [false, true]; // erro na primeira vez, sucesso na segunda
  const save = async (list) => { sent.push([].concat(list).map((e) => e.id)); return answers.shift(); };
  const page = fakePage(values);
  const scope = {
    addDaysToISO, applyMultiplierToMinutes, generateUUID, getLeaveStage, draftIds: new Map(), page, sent, document: page,
    ENTRY_CATEGORIES: {}, getLocalDateISO: () => '2026-12-29', entryDateMode: 'single', multiDaySelected: new Set(),
    readEntryDuration: () => 120, getActiveEntryType: () => 'credit', getActiveMultiplierForForm: () => 1.5,
    confirmLeaveWarnings: async () => true, withLeaveStage: (entry) => entry,
    runWithButtonLoading: (_btn, _text, work) => work(),
    ctx: { getEntries: () => [], getSettings: () => ({ expiryDays: 180, holidayMultiplier: 2 }), showToast() {}, saveEntry: save, addEntriesBatch: save },
    ...extra
  };
  try { functions('modals.js', ['draftId'], scope); } catch { /* versão antiga */ }
  return scope;
}

test('lançamento salvo de novo depois do erro é o mesmo', async () => {
  const s = screen({ entryDate: '2026-12-28', entryTitle: 'Plantão', entryStatus: 'realized', entryCategory: 'overtime' });
  listener('entryForm', 'submit', s);
  await s.page.fire('entryForm', 'submit');
  await s.page.fire('entryForm', 'submit');
  assert.equal(s.sent.length, 2);
  assert.deepEqual(s.sent[0], s.sent[1]);
});

test('folga de vários dias salva de novo repete os mesmos lançamentos, um por dia', async () => {
  const s = screen({ entryCategory: 'time_off', entryStatus: 'planned' }, {
    entryDateMode: 'multi', multiDaySelected: new Set(['2027-01-04', '2027-01-05']), getActiveEntryType: () => 'debit'
  });
  listener('entryForm', 'submit', s);
  await s.page.fire('entryForm', 'submit');
  await s.page.fire('entryForm', 'submit');
  assert.deepEqual(s.sent[0], s.sent[1]);
  assert.equal(new Set(s.sent[0]).size, 2);
});

test('baixa repetida depois do erro não desconta duas vezes; outra baixa depois é outra', async () => {
  const entry = { id: 'c1', date: '2026-01-10', title: 'Crédito' };
  const s = screen({}, { writeOffTarget: { entry, remainingMinutes: 60 }, writeOffReason: 'expired' });
  listener('confirmWriteOffBtn', 'click', s);
  await s.page.fire('confirmWriteOffBtn', 'click');
  await s.page.fire('confirmWriteOffBtn', 'click');
  await s.page.fire('confirmWriteOffBtn', 'click');
  assert.deepEqual(s.sent[0], s.sent[1]);
  assert.notDeepEqual(s.sent[1], s.sent[2]);
});

test('feriado e saldo inicial também mantêm o número', async () => {
  const s = screen({ initHoursPart: '10', initMinutesPart: '00' }, { initBalanceMode: 'custom', initBalanceSign: 'credit' });
  functions('telas1.js', ['buildHolidayEntry'], s);
  const day = { date: '2026-12-25', name: 'Natal', scope: 'Nacional' };
  assert.equal(s.buildHolidayEntry(day, 480).id, s.buildHolidayEntry(day, 480).id);
  assert.notEqual(s.buildHolidayEntry(day, 480).id, s.buildHolidayEntry({ ...day, date: '2026-11-15' }, 480).id);
  listener('saveInitialSetupBtn', 'click', s);
  await s.page.fire('saveInitialSetupBtn', 'click');
  await s.page.fire('saveInitialSetupBtn', 'click');
  assert.deepEqual(s.sent[0], s.sent[1]);
});
