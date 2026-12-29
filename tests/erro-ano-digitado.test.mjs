// Ano digitado com dois números (29/12/26) vira 0026: o app avisa em vez de gravar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { editForm } from './tela.mjs';

const credit = { id: 'e1', type: 'credit', date: '2026-12-28', title: 'Extra', category: 'overtime', status: 'realized', minutes: 120, workedMinutes: 120, multiplier: 1, expiry: '2027-06-26' };

for (const date of ['0026-12-29', '0202-12-29', '20266-12-29']) {
  test(`data ${date} não é gravada`, async () => {
    const errors = [];
    const form = editForm(credit, { triggerInlineFieldError: (_wrap, id, text) => errors.push([id, text]) });
    form.page.getElementById('entryDate').value = date;
    await form.submit();
    assert.equal(form.saved.length, 0);
    assert.equal(errors[0][0], 'entryDate');
  });
  test(`vencimento ${date} não é gravado`, async () => {
    const form = editForm(credit);
    form.page.getElementById('entryExpiry').value = date;
    await form.submit();
    assert.equal(form.saved.length, 0);
    assert.match(form.toasts[0], /Vence em/);
  });
}

test('datas certas seguem gravando', async () => {
  const form = editForm(credit);
  form.page.getElementById('entryDate').value = '2028-02-29';
  assert.equal((await form.submit()).date, '2028-02-29');
});
