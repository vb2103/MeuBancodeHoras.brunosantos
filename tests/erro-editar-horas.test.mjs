// Editar só o título de um lançamento antigo não pode mudar as horas já gravadas.
import test from 'node:test';
import assert from 'node:assert/strict';
import { editForm } from './tela.mjs';

const base = { id: 'e1', type: 'credit', date: '2026-10-01', title: 'Antigo', category: 'overtime', status: 'realized', expiry: '2027-03-30' };
const cases = [
  ['sem as horas trabalhadas', { minutes: 180, workedMinutes: undefined, multiplier: 1.5 }],
  ['cópia antiga importada', { minutes: 672, workedMinutes: 672, multiplier: 1.4, category: 'holiday' }],
  ['arredondamento antigo', { minutes: 113, workedMinutes: 80, multiplier: 1.4 }],
  ['folga', { type: 'debit', category: 'time_off', minutes: 200, workedMinutes: 240, multiplier: 1 }]
];
for (const [name, fields] of cases) {
  test(`${name}: mudar só o título mantém ${fields.minutes} minutos`, async () => {
    const form = editForm({ ...base, ...fields });
    form.page.getElementById('entryTitle').value = 'Corrigido';
    const entry = await form.submit();
    assert.equal(entry.title, 'Corrigido');
    assert.equal(entry.minutes, fields.minutes);
  });
}

test('mudar a duração ou a regra continua refazendo a conta', async () => {
  const old = { ...base, minutes: 113, workedMinutes: 80, multiplier: 1.4 };
  const byTime = editForm(old);
  byTime.worked = 100;
  assert.equal((await byTime.submit()).minutes, 140);
  const byRule = editForm(old);
  byRule.page.getElementById('entryRulePreset').value = '2.0';
  assert.equal((await byRule.submit()).minutes, 160);
});
