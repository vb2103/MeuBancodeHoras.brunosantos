import test from 'node:test';
import assert from 'node:assert/strict';
import { computeOfflineHolidays, fetchHolidaysForYear } from '../js/holidays.js';
import { UNION_CATALOG, SECTOR_CATALOG, findUnionByCode, findSectorByCode } from '../js/rules-catalog.js';

test('item 40: nenhuma regra pronta sugere jornada da escala de 44h', () => {
  for (const rule of [...UNION_CATALOG, ...SECTOR_CATALOG]) {
    assert.ok(![440, 528].includes(rule.dailyMinutes), rule.code);
    assert.doesNotMatch(rule.note || rule.desc, /44h/, rule.code);
  }
  assert.equal(findSectorByCode('industria').dailyMinutes, 504);
  assert.equal(findSectorByCode('comercio').dailyMinutes, 504);
  assert.equal(findUnionByCode('logistica').dailyMinutes, 504);
});

test('item 42: telemarketing sugere 06:00 por dia (NR-17)', () => {
  assert.equal(findUnionByCode('callcenter').dailyMinutes, 360);
});

const estaduais = (ano, uf) => computeOfflineHolidays(ano, uf)
  .filter((h) => h.scope.includes(uf))
  .map((h) => h.date.slice(5));

test('item 41: feriados estaduais por UF', () => {
  assert.deepEqual(estaduais(2027, 'PR'), []);
  assert.deepEqual(estaduais(2027, 'RO'), ['01-04']);
  assert.deepEqual(estaduais(2027, 'AM'), ['09-05']);
  assert.deepEqual(estaduais(2026, 'ES'), ['04-13']);
  assert.deepEqual(estaduais(2027, 'ES'), ['04-05']);
  assert.deepEqual(estaduais(2026, 'RJ'), ['02-17', '04-23', '10-19']);
  assert.deepEqual(estaduais(2027, 'RJ'), ['02-09', '04-23', '10-18']);
  assert.deepEqual(estaduais(2026, 'SC'), ['08-16']);
  assert.deepEqual(estaduais(2024, 'SC'), ['08-11']); // já é domingo
  assert.ok(estaduais(2026, 'AL').includes('11-30'));
  assert.ok(estaduais(2027, 'AL').includes('11-29')); // terça -> segunda
  assert.ok(estaduais(2023, 'AL').includes('12-01')); // quinta -> sexta
  assert.ok(estaduais(2025, 'TO').includes('08-15'));
  assert.ok(!estaduais(2024, 'TO').includes('08-15'));
});

test('item 41: Acre leva para sexta o feriado de terça a quinta', () => {
  // Calendário oficial de 2026: Católico em 22/01, Tratado de Petrópolis em 19/11
  assert.deepEqual(estaduais(2026, 'AC'), ['01-22', '01-23', '03-08', '06-15', '09-05', '11-19']);
  // 2024: 23/01 (terça) e 05/09 (quinta) vão para sexta; 20/01 (sábado) e 17/11 (domingo) ficam
  assert.deepEqual(estaduais(2024, 'AC'), ['01-20', '01-26', '03-08', '06-15', '09-06', '11-17']);
});

test('item 41: Páscoa sai; Carnaval e Corpus Christi são facultativos, com ou sem BrasilAPI', async (t) => {
  const api = [
    { date: '2027-02-09', name: 'Carnaval' },
    { date: '2027-03-28', name: 'Páscoa' },
    { date: '2027-05-27', name: 'Corpus Christi' },
    { date: '2027-12-25', name: 'Natal' }
  ];
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  for (const fetchFake of [async () => ({ ok: true, json: async () => api }), async () => { throw new Error('sem rede'); }]) {
    globalThis.fetch = fetchFake;
    for (const [uf, carnaval] of [['SP', 'Facultativo'], ['RJ', 'RJ']]) {
      const { items } = await fetchHolidaysForYear(2027, uf, true);
      const escopo = (data) => items.find((h) => h.date === data)?.scope;
      assert.equal(escopo('2027-03-28'), undefined);
      assert.equal(escopo('2027-02-09'), carnaval);
      assert.equal(escopo('2027-05-27'), 'Facultativo');
      assert.equal(escopo('2027-12-25'), 'Nacional');
    }
  }
});
