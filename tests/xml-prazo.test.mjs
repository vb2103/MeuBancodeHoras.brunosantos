import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as exp from '../js/export.js';
import { addDaysToISO, formatDateBR, getLocalDateISO } from '../js/config.js';

test('XML: a situação do prazo mantém o texto de sempre, mesmo com a tela falando de outro jeito', () => {
  const hoje = getLocalDateISO();
  const c = (id, expiry, minutes = 120) => ({ id, type: 'credit', category: 'overtime', status: 'realized', date: addDaysToISO(hoje, -100 + Number(id)), minutes, workedMinutes: minutes, multiplier: 1, expiry, title: `H${id}`, notes: '' });
  const em = (n) => addDaysToISO(hoje, n);
  const entries = [c('1', em(-3)), c('2', em(9)), c('3', em(100)), c('4', null), { ...c('5', null, 30), type: 'debit', category: 'time_off' }];
  const xml = exp.generateStructuredXml(entries, new Map([['1', 90]]), { unionMode: 'custom', dailyMinutes: 480, stateUf: 'SP' });
  const achou = [...xml.matchAll(/situacao="([^"]*)"/g)].map((m) => m[1]);
  assert.deepEqual(achou.toSorted(), [`${formatDateBR(em(-3))} (Vencido • resta 01:30)`, `${formatDateBR(em(9))} (9d)`, formatDateBR(em(100)), 'Sem vencimento'].toSorted());
});
