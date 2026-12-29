// "Calcular pelo ponto" preenche a duração; não pode trocar a regra que a pessoa escolheu.
import test from 'node:test';
import assert from 'node:assert/strict';
import { editForm, functions, listener } from './tela.mjs';

const credit = { id: 'e1', type: 'credit', date: '2026-12-27', title: 'Domingo', category: 'overtime', status: 'realized', minutes: 240, workedMinutes: 120, multiplier: 2, expiry: '' };

function punch(suggestedType) {
  const form = editForm(credit, {
    getPunchCalcResult: () => ({ suggestedType, durationMinutes: 90, workedMinutes: 570 }), getPunchWholeDay: () => true
  });
  functions('modals.js', ['applyEntryTypeSwitch'], form);
  listener('applyPunchCalcBtn', 'click', form);
  form.page.getElementById('entryRulePreset').value = '2.0';
  form.page.fire('applyPunchCalcBtn', 'click');
  return form;
}

test('hora extra pelo ponto mantém a regra 2,0x e não cria vencimento', async () => {
  const entry = await punch('credit').submit();
  assert.deepEqual([entry.workedMinutes, entry.multiplier, entry.minutes, entry.expiry], [90, 2, 180, '']);
});

test('quando faltou hora, o lançamento vira folga', async () => {
  const entry = await punch('debit').submit();
  assert.deepEqual([entry.type, entry.minutes], ['debit', 90]);
});
