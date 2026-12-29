// "Selecionar todos" não marca ponto facultativo, nem o do estado.
import test from 'node:test';
import assert from 'node:assert/strict';
import { isWeekendISO } from '../js/config.js';
import { fetchHolidaysForYear } from '../js/holidays.js';
import { fakePage, listener } from './tela.mjs';

for (const uf of ['GO', 'PE', 'RJ', 'SP']) {
  test(`${uf}: só entram os feriados de verdade`, async () => {
    globalThis.fetch = async () => { throw new Error('sem internet'); };
    const { items } = await fetchHolidaysForYear(2027, uf);
    const page = fakePage();
    const scope = {
      document: page, isWeekendISO, ctx: { getEntries: () => [] }, selectedHolidayDates: new Set(), currentHolidayList: items, holidayFilter: 'all'
    };
    listener('selectAllHolidaysBtn', 'click', scope);
    page.fire('selectAllHolidaysBtn', 'click');
    const expected = items.filter((h) => !isWeekendISO(h.date) && !h.scope.startsWith('Facultativo')).map((h) => h.date);
    assert.ok(expected.length >= 5);
    assert.deepEqual([...scope.selectedHolidayDates], expected);
  });
}
