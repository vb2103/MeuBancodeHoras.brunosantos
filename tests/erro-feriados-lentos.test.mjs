// Internet lenta e troca rápida de ano ou estado: a lista tem de ser a do que está escolhido.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakePage, functions, later } from './tela.mjs';

function calendar() {
  const waiting = {};
  const page = fakePage({ holidayUfSelect: 'SP' });
  const scope = {
    document: page, page, waiting, holidayYear: 2027, currentHolidayList: [], calViewYear: 2027, calHolidayDates: new Set(), entryDateMode: 'single',
    ctx: { getSettings: () => ({ stateUf: 'SP' }) },
    fetchHolidaysForYear: async (year, uf) => {
      waiting[year + uf] = later();
      await waiting[year + uf].promise;
      return { year, stateUf: uf, items: [{ date: `${year}-05-01`, uf }] };
    },
    formatHolidayMetaSubtitle: (uf, year) => `${uf} ${year}`
  };
  functions('telas1.js', ['refreshHolidaysView'], scope);
  return functions('modals.js', ['ensureCalendarMonthHolidays'], scope);
}

test('ano: a resposta atrasada de 2027 não entra embaixo de 2028', async () => {
  const s = calendar();
  const old = s.refreshHolidaysView();
  s.holidayYear = 2028;
  const current = s.refreshHolidaysView();
  s.waiting['2028SP'].resolve();
  await current;
  s.waiting['2027SP'].resolve();
  await old;
  assert.equal(s.currentHolidayList[0].date, '2028-05-01');
  assert.equal(s.page.getElementById('holidaysMetaText').textContent, 'SP 2028');
});

test('estado: a resposta atrasada do RJ não entra embaixo da BA', async () => {
  const s = calendar();
  s.page.getElementById('holidayUfSelect').value = 'RJ';
  const old = s.refreshHolidaysView();
  s.page.getElementById('holidayUfSelect').value = 'BA';
  const current = s.refreshHolidaysView();
  s.waiting['2027BA'].resolve();
  await current;
  s.waiting['2027RJ'].resolve();
  await old;
  assert.equal(s.currentHolidayList[0].uf, 'BA');
});

test('calendário da folga de vários dias: idem', async () => {
  const s = calendar();
  const old = s.ensureCalendarMonthHolidays();
  s.calViewYear = 2028;
  const current = s.ensureCalendarMonthHolidays();
  s.waiting['2028SP'].resolve();
  await current;
  s.waiting['2027SP'].resolve();
  await old;
  assert.deepEqual([...s.calHolidayDates], ['2028-05-01']);
});
