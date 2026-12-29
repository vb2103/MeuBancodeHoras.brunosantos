// Crédito sem vencimento não pode ganhar um prazo só porque foi editado.
import test from 'node:test';
import assert from 'node:assert/strict';
import { editForm } from './tela.mjs';

const credit = { id: 'e1', type: 'credit', date: '2026-10-01', title: 'Sem prazo', category: 'overtime', status: 'realized', minutes: 120, workedMinutes: 120, multiplier: 1 };

test('editar crédito sem vencimento não cria um', async () => {
  assert.equal((await editForm({ ...credit, expiry: '' }).submit()).expiry, '');
});

test('vencimento guardado continua, e o lançamento novo ainda recebe o prazo da regra', async () => {
  assert.equal((await editForm({ ...credit, expiry: '2027-01-15' }).submit()).expiry, '2027-01-15');
  assert.equal((await editForm({ ...credit, expiry: undefined }, {}, false).submit()).expiry, '2027-03-30');
});
