// Horas que vencem, Feriados e Simular folga: frases, o que fica à vista e o campo de dias.
import test from 'node:test';
import assert from 'node:assert/strict';
import { countVisibleBuckets, describeDeadlines } from '../js/charts.js';
import { BRAZIL_UFS, getLocalDateISO, isWeekendISO } from '../js/config.js';
import { computeAnalyticsSummary, computeChronologicalAndFIFO } from '../js/time.js';
import { fakePage, functions } from './tela.mjs';

const summary = (entries) => {
  const { chrono, remainingMap } = computeChronologicalAndFIFO(entries, '2026-12-29');
  return computeAnalyticsSummary(chrono, remainingMap, 480, '2026-12-29');
};
const credit = (id, expiry, minutes = 120) => ({ id, type: 'credit', status: 'realized', date: '2026-10-01', title: id, minutes, expiry });
const leave = (minutes) => ({ id: 'folga', type: 'debit', status: 'realized', date: '2026-12-01', title: 'Folga', minutes });

test('prazos: vencida vem antes de perto de vencer, e nunca se diz que a hora sumiu', () => {
  const expired = describeDeadlines(summary([credit('a', '2026-12-01'), credit('b', '2027-01-05')]));
  assert.equal(expired.tone, 'is-vencida');
  assert.equal(expired.title, '02:00 já venceram');
  assert.match(expired.text, /continuam no seu saldo/);
  assert.equal(describeDeadlines(summary([credit('b', '2027-01-05')])).title, '02:00 vencem em breve');
  assert.equal(describeDeadlines(summary([credit('c', '2027-05-28', 90)])).text, 'As próximas a vencer são 01:30, em 28/05/2027.');
});

test('prazos: sem nada para vencer, a frase diz o motivo certo', () => {
  const texts = [[credit('a', '2027-05-28'), leave(120)], [credit('a', null)], []].map((list) => describeDeadlines(summary(list)));
  assert.deepEqual(new Set(texts.map(({ title }) => title)), new Set(['Nenhuma hora para vencer']));
  assert.deepEqual(texts.map(({ text }) => text), ['As horas com prazo já foram usadas em folgas.', 'As horas que você tem estão sem prazo.', '']);
});

test('prazos: a lista curta mostra cinco, mas nunca esconde hora vencida ou perto de vencer', () => {
  const buckets = (urgent, total) => Array.from({ length: total }, (_, i) => ({ badge: { isExpired: i < urgent, isAlert: false } }));
  assert.equal(countVisibleBuckets(buckets(0, 9), false), 5);
  assert.equal(countVisibleBuckets(buckets(7, 9), false), 7);
  assert.equal(countVisibleBuckets(buckets(0, 3), false), 3);
  assert.equal(countVisibleBuckets(buckets(0, 9), true), 9);
});

test('feriados: nome do estado e o que aparece embaixo do feriado', () => {
  const s = functions('telas1.js', ['withState', 'formatHolidayMetaSubtitle', 'describeHoliday'], {
    BRAZIL_UFS, isWeekendISO, UFS_COM_DA: ['BA', 'PB'], UFS_SEM_ARTIGO: ['AL', 'GO', 'MG', 'PE', 'RO', 'RR', 'SC', 'SP', 'SE']
  });
  assert.equal(s.formatHolidayMetaSubtitle('SP', 2027), 'Feriados de São Paulo, 2027');
  assert.equal(s.formatHolidayMetaSubtitle('BA', 2027), 'Feriados da Bahia, 2027');
  assert.equal(s.formatHolidayMetaSubtitle('NONE', 2027), 'Feriados nacionais, 2027');
  assert.equal(s.describeHoliday({ date: '2027-01-01', scope: 'Nacional', daysDiff: 3 }), 'Em 3 dias');
  assert.equal(s.describeHoliday({ date: '2027-10-18', scope: 'Facultativo (RJ)', daysDiff: 200 }), 'Ponto facultativo no Rio de Janeiro');
  assert.equal(s.describeHoliday({ date: '2026-12-26', scope: 'SP', daysDiff: 0, isToday: true }), 'Hoje, feriado em São Paulo, fim de semana');
});

test('simular: dias de meio em meio, e a data não pode ter passado', () => {
  const page = fakePage();
  const errors = [];
  const s = functions('telas1.js', ['getSimDays', 'readSimDate'], {
    document: page, getLocalDateISO, triggerInlineFieldError: (_wrap, _input, message) => errors.push(message)
  });
  const days = (value) => { page.getElementById('simDaysSlider').value = value; return s.getSimDays(); };
  assert.deepEqual(['0.5', '3.5', '3.7', '', '0.1', '-2'].map(days), [0.5, 3.5, 3.5, 1, 0.5, 0.5]);

  const input = page.getElementById('simTargetDate');
  input.validity = { badInput: false };
  assert.equal(s.readSimDate(), getLocalDateISO());
  input.value = '2020-01-01';
  assert.equal(s.readSimDate(), null);
  input.value = '';
  input.validity.badInput = true;
  assert.equal(s.readSimDate(), null);
  assert.deepEqual(errors, Array(2).fill('Escolha um dia de hoje em diante.'));
});
