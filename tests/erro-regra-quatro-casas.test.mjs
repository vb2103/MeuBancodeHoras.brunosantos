// Regra com 4 casas (ex.: 1,3333, aceita no link de regra): o navegador não pode recusar o formulário nem obrigar a arredondar.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildRuleCode, parseRuleCode } from '../js/links.js';

const html = fs.readFileSync(new URL('../app.html', import.meta.url), 'utf8');

test('os campos de multiplicador aceitam as mesmas casas que o link de regra', () => {
  const rule = { unionMode: 'custom', dailyMinutes: 480, overtimeMultiplier: 1.3333, holidayMultiplier: 1.6667, expiryDays: 180 };
  assert.equal(parseRuleCode(buildRuleCode(rule)).overtimeMultiplier, 1.3333);
  for (const id of ['entryCustomMultiplier', 'settingOvertimeMult', 'settingHolidayMult']) {
    const [field] = html.match(new RegExp(`<input[^>]*id="${id}"[^>]*>`));
    assert.match(field, /step="any"/, id);
  }
});
