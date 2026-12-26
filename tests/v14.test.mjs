import assert from 'node:assert/strict';
import test from 'node:test';
import { getLeaveStage } from '../js/config.js';
import { buildEntryPayload, entryContentKey, normalizeEntryRow, validateAndNormalizeImportedEntries } from '../js/db.js';
import { computeOfflineHolidays, getRecentUnloggedHolidays } from '../js/holidays.js';
import { buildCommunicationTemplates } from '../js/messages.js';
import { suggestLeaveForUrgentHours } from '../js/time.js';

const leave = (extra = {}) => ({ id: '00000000-0000-4000-8000-000000000001', title: 'Folga', date: '2027-01-15', type: 'debit', category: 'time_off', minutes: 480, hours: 8, status: 'planned', ...extra });

test('Agendar folga do alerta: último dia útil livre antes do prazo, no máximo um dia de jornada', () => {
  const urgent = [{ expiry: '2027-01-10', remainingMinutes: 600 }];
  const at = (entries = [], options = {}) => suggestLeaveForUrgentHours(urgent, entries, { todayISO: '2026-12-26', ...options });
  assert.deepEqual(at(), { date: '2027-01-08', minutes: 480 }, '10/01/2027 é domingo');
  assert.equal(at([{ type: 'debit', date: '2027-01-08' }]).date, '2027-01-07');
  assert.equal(at([], { isHoliday: (iso) => iso === '2027-01-08' }).date, '2027-01-07');
  assert.equal(at([], { dailyMinutes: 360 }).minutes, 360);
  assert.deepEqual(suggestLeaveForUrgentHours([{ expiry: '2026-12-01', remainingMinutes: 90 }], [], { todayISO: '2026-12-26' }), { date: '2026-12-28', minutes: 90 }, 'horas já vencidas: próximo dia útil');
  assert.equal(suggestLeaveForUrgentHours([{ expiry: '2026-12-26', remainingMinutes: 90 }], [], { todayISO: '2026-12-26' }).date, '2026-12-26');
  assert.equal(suggestLeaveForUrgentHours([], [], {}), null);
});

test('Feriados recentes: só dia útil, dentro de 45 dias, ainda não lançado e sem folga no dia', () => {
  const today = '2026-12-26';
  const dates = (entries) => getRecentUnloggedHolidays(entries, today, 'SP').map((h) => h.date);
  assert.deepEqual(dates([]), ['2026-12-25', '2026-11-20'], '15/11/2026 é domingo');
  assert.deepEqual(dates([{ type: 'debit', date: '2026-12-25' }]), ['2026-11-20']);
  const christmas = computeOfflineHolidays('2026', 'SP').find((h) => h.date === '2026-12-25');
  assert.deepEqual(dates([{ type: 'credit', category: 'holiday', date: christmas.date, title: christmas.name }]), ['2026-11-20']);
});

test('Folga pedida/aprovada: só em folga prevista e só vai para o banco quando ele tem a coluna', () => {
  assert.equal(getLeaveStage(leave({ leaveStage: 'approved' })), 'approved');
  assert.equal(getLeaveStage(leave({ leaveStage: 'approved', status: 'realized' })), '');
  assert.equal(getLeaveStage(leave({ leaveStage: 'approved', type: 'credit' })), '');
  assert.equal(getLeaveStage(leave({ leaveStage: 'toString' })), '');

  const row = { ...leave(), user_id: 'u' };
  assert.equal('leave_stage' in buildEntryPayload(normalizeEntryRow(row), 'u'), false, 'banco sem a coluna');
  assert.equal(buildEntryPayload(normalizeEntryRow({ ...row, leave_stage: null }), 'u').leave_stage, null);
  assert.equal(buildEntryPayload(normalizeEntryRow({ ...row, leave_stage: 'requested' }), 'u').leave_stage, 'requested');
  assert.notEqual(entryContentKey(leave({ leaveStage: 'approved' })), entryContentKey(leave()), 'mudar o andamento é uma edição');
  assert.equal(entryContentKey(leave({ leaveStage: '' })), entryContentKey(leave()));
  assert.equal(entryContentKey(normalizeEntryRow({ ...row, leave_stage: null })), entryContentKey(normalizeEntryRow(row)), 'coluna vazia e coluna ausente são iguais');
});

test('Backup: o andamento da folga volta, e valor estranho é ignorado', () => {
  const back = (value) => getLeaveStage(validateAndNormalizeImportedEntries([leave({ leaveStage: value })]).validEntries[0]);
  assert.equal(back('approved'), 'approved');
  assert.equal(back('<b>'), '');
});

test('Mensagem ao RH: só pede confirmação do que ainda não foi aprovado', () => {
  const settings = { userName: 'Ana', dailyMinutes: 480 };
  const text = (...entries) => buildCommunicationTemplates(entries.map((e) => ({ ...e, deltaMinutes: -e.minutes })), settings).whatsappText;
  assert.match(text(leave({ leaveStage: 'approved' })), /já aprovada/);
  assert.doesNotMatch(text(leave({ leaveStage: 'approved' })), /Podemos confirmar/);
  assert.match(text(leave({ leaveStage: 'requested' })), /Podemos confirmar/);
});
