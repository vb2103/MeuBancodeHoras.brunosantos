import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { APP_PUBLIC_URL, APP_VERSION, STORAGE_KEYS, addDaysToISO, escapeXml, formatDateBR, getAppRedirectUrl, getLocalDateISO, isValidISODate, isValidUUID, sanitizeCsvCell, sanitizePdfText } from '../js/config.js';
import {
  clearClientUserStorage,
  clearPendingRulePreset,
  collectUserStorageKeysToClear,
  formatPendingLogoutWarning,
  loadPendingRulePreset,
  parseAndCleanAppLaunchUrl,
  removeOtherAccountsData,
  parseAndCleanShortcutUrl,
  savePendingRulePreset
} from '../js/pwa.js';
import { adaptImportedEntries, selectBackupEntries, submitFeedbackToCloud, validateAndNormalizeImportedEntries } from '../js/db.js';
import {
  buildCalendarEventsFromEntries,
  computeExportSummary,
  computeIntegrityDigest,
  exportCSV,
  exportPDF,
  generateCsvContent,
  generateExcelXlsxBytes,
  generateIcsContent,
  generateStructuredXml
} from '../js/export.js';
import { buildCommunicationTemplates } from '../js/messages.js';
import { computeEasterISO, computeOfflineHolidays, getHolidayBridgeOpportunity, getHolidayNameForDate, isHolidayAlreadyInEntries } from '../js/holidays.js';
import { findSectorByCode, findUnionByCode } from '../js/rules-catalog.js';
import { evaluatePasswordPolicy, formatAuthTimestampBR, getUserInitials, mapAuthErrorMessage } from '../js/security.js';
import {
  clearGuestState,
  computeGuestMigrationPlan,
  createDemoEntries,
  isGuestModeActive,
  loadGuestState,
  mergeGuestWithCloudEntries,
  partitionGuestEntries,
  saveGuestState,
  setGuestModeActive
} from '../js/guest.js';
import {
  applyQueueToState,
  countStoredPendingOps,
  drainSyncQueue,
  enqueueSyncOp,
  hasCompletedOnboarding,
  isLikelyNetworkError,
  loadSyncQueue,
  loadUserCache,
  markOnboardingCompleted,
  saveSyncQueue,
  saveUserCache
} from '../js/sync-queue.js';
import { prefersReducedMotion, readCssMs } from '../js/ui-motion.js';
import { PINNED_VENDORS } from '../js/vendor-loader.js';
import { commitCycleRollover, computeCycleCarryOver, mergeArchivedCycles } from '../js/cycles.js';
import {
  applyMultiplierToMinutes,
  buildExpiryAlertSummary,
  computeAnalyticsSummary,
  computeChronologicalAndFIFO,
  computePunchBalance,
  formatDaysFromMinutes,
  formatExpiringQuickPillLabel,
  formatHHMM,
  formatMultiplier,
  formatUrgentExpiryCardNote,
  getExpiryBadge,
  isHolidayEntry,
  isInitialBalanceEntry,
  isWriteOffEntry,
  maskPrivacyDays,
  maskPrivacyHours,
  maskPrivacyTemplateText,
  parseDurationToMinutes
} from '../js/time.js';

test('parseDurationToMinutes aceita HH:MM, decimal, XhYY e minutos', () => {
  assert.equal(parseDurationToMinutes('08:00'), 480);
  assert.equal(parseDurationToMinutes('1:30'), 90);
  assert.equal(parseDurationToMinutes('1,5'), 90);
  assert.equal(parseDurationToMinutes('1.5h'), 90);
  assert.equal(parseDurationToMinutes('8h48'), 528);
  assert.equal(parseDurationToMinutes('45m'), 45);
  assert.equal(parseDurationToMinutes('08:75'), null);
  assert.equal(parseDurationToMinutes('-01:00'), null);
  assert.equal(parseDurationToMinutes('00:00'), null);
});

test('formatHHMM e formatDaysFromMinutes calculam exatamente em minutos inteiros', () => {
  assert.equal(formatHHMM(90, true), '+01:30');
  assert.equal(formatHHMM(-90, true), '-01:30');
  assert.equal(formatHHMM(0, true), '00:00');
  assert.equal(formatHHMM(528, false), '08:48');
  assert.equal(formatDaysFromMinutes(240, 480), '0,5 dias');
  assert.equal(formatDaysFromMinutes(720, 480), '1,5 dias');
  assert.equal(applyMultiplierToMinutes(480, 1.5), 720);
  const partialExp = getExpiryBadge('2026-12-31', 240, '2026-11-24', 672);
  assert.match(partialExp.label, /restam 04:00/);
});

test('utilitários de data local evitam desvio UTC', () => {
  const lateNightBRT = new Date(2026, 10, 24, 23, 45, 0); // 24/11/2026 23:45 local
  assert.equal(getLocalDateISO(lateNightBRT), '2026-11-24');
  assert.equal(addDaysToISO('2026-11-24', 10), '2026-12-04');
  assert.equal(formatDateBR('2026-11-24'), '24/11/2026');
  assert.equal(isValidISODate('2026-02-30'), false);
});

test('computeChronologicalAndFIFO ordena deterministicamente e abate créditos por FIFO', () => {
  const sample = [
    { id: 'b', date: '2026-02-01', type: 'debit', minutes: 480, status: 'realized', createdAt: '2026-02-01T10:00:00Z' },
    { id: 'a', date: '2026-01-01', type: 'credit', minutes: 480, status: 'realized', expiry: '2026-06-30', category: 'holiday', title: 'Confraternização', createdAt: '2026-01-01T10:00:00Z' },
    { id: 'c', date: '2026-05-01', type: 'credit', minutes: 240, status: 'planned', expiry: '2026-12-01', category: 'overtime', title: 'Plantão Extra', createdAt: '2026-05-01T10:00:00Z' }
  ];

  const result = computeChronologicalAndFIFO(sample, '2026-11-24');
  assert.equal(result.summary.realizedMinutes, 0);
  assert.equal(result.summary.projectedMinutes, 240);
  // O crédito de 01/01 (480m) foi totalmente compensado pelo débito de 01/02 (480m), não deve gerar alerta de vencido
  assert.equal(result.remainingMap.get('a'), 0);
  assert.equal(result.remainingMap.get('c'), 240);
  assert.equal(result.urgentItems.length, 1);
  assert.equal(result.urgentItems[0].id, 'c');
  assert.equal(getExpiryBadge('2026-06-30', 0, '2026-11-24').isAlert, false);
});

test('isHolidayEntry diferencia feriados de horas extras comuns', () => {
  assert.equal(isHolidayEntry({ type: 'credit', category: 'holiday', title: 'Plantão' }), true);
  assert.equal(isHolidayEntry({ type: 'credit', category: 'overtime', title: 'Deploy noturno' }), false);
  assert.equal(isHolidayEntry({ type: 'credit', category: 'manual', title: 'Tiradentes' }), true);
});

test('catálogo de sindicatos e ramos cobre perfis principais e regra Sindpd-SP 1,4x (+40%)', () => {
  const sindpd = findUnionByCode('sindpd_sp');
  assert.equal(sindpd?.dailyMinutes, 480);
  assert.equal(sindpd?.holidayMultiplier, 1.4);
  assert.equal(findUnionByCode('ti_sindpd')?.overtimeMultiplier, 1.5);
  assert.equal(findUnionByCode('ti_sindpd')?.holidayMultiplier, 1.4);
  assert.equal(findSectorByCode('tecnologia')?.holidayMultiplier, 1.4);
  assert.equal(findSectorByCode('financeiro')?.dailyMinutes, 360);

  // 01:00 trabalhada em feriado Sindpd-SP = 01:24 no banco (84 min)
  const oneHourHoliday = applyMultiplierToMinutes(60, sindpd.holidayMultiplier);
  assert.equal(oneHourHoliday, 84);
  assert.equal(formatHHMM(oneHourHoliday, true), '+01:24');

  // 08:00 trabalhadas em feriado Sindpd-SP = 11:12 no banco (672 min)
  const fullDayHoliday = applyMultiplierToMinutes(480, sindpd.holidayMultiplier);
  assert.equal(fullDayHoliday, 672);
  assert.equal(formatHHMM(fullDayHoliday, true), '+11:12');
});

test('calendário offline de feriados calcula Páscoa e feriados por ano/UF corretamente', () => {
  assert.equal(computeEasterISO(2026), '2026-04-05');
  assert.equal(computeEasterISO(2027), '2027-03-28');

  const sp2026 = computeOfflineHolidays(2026, 'SP');
  assert.ok(sp2026.some((h) => h.date === '2026-02-17' && h.name === 'Carnaval'));
  assert.ok(sp2026.some((h) => h.date === '2026-06-04' && h.name === 'Corpus Christi'));
  assert.ok(sp2026.some((h) => h.date === '2026-07-09' && h.scope === 'SP'));

  const already = isHolidayAlreadyInEntries(
    [{ date: '2026-07-09', type: 'credit', category: 'holiday', title: 'Revolução Constitucionalista' }],
    '2026-07-09',
    'Revolução Constitucionalista de 1932 (SP)'
  );
  assert.equal(already, true);
});

test('validateAndNormalizeImportedEntries valida campos e corrige IDs não-UUID', () => {
  const { validEntries, skippedCount } = validateAndNormalizeImportedEntries([
    { id: '123', date: '2026-04-21', title: 'Tiradentes', type: 'credit', hours: 8, status: 'realized' },
    { id: 'invalid', date: '2026-99-99', title: 'Ruim', type: 'credit', hours: 4 },
    { date: '2026-05-01', title: 'Folga', type: 'debit', minutes: 90, status: 'planned' }
  ]);

  assert.equal(validEntries.length, 2);
  assert.equal(skippedCount, 1);
  assert.equal(isValidUUID(validEntries[0].id), true);
  assert.equal(validEntries[0].minutes, 480);
  assert.equal(validEntries[1].minutes, 90);
});

test('política de senha segura e helpers de perfil/segurança validam corretamente', () => {
  const shortPwd = evaluatePasswordPolicy('Ab1!');
  assert.equal(shortPwd.valid, false);
  assert.equal(shortPwd.checks.minLength, false);

  const commonPwd = evaluatePasswordPolicy('Password123', { email: 'alice@empresa.com' });
  const containsEmail = evaluatePasswordPolicy('Alice2026!', { email: 'alice@empresa.com' });
  assert.equal(commonPwd.valid, false);
  assert.equal(containsEmail.valid, false);
  assert.equal(containsEmail.checks.notTrivial, false);

  const sameAsCurrent = evaluatePasswordPolicy('Forte#2026', {
    email: 'bruno@empresa.com',
    currentPassword: 'Forte#2026'
  });
  assert.equal(sameAsCurrent.valid, false);
  assert.equal(sameAsCurrent.checks.differsFromCurrent, false);

  const strongPwd = evaluatePasswordPolicy('Banco#2026!Hora', {
    email: 'bruno@empresa.com',
    currentPassword: 'Antiga#2025'
  });
  assert.equal(strongPwd.valid, true);
  assert.ok(strongPwd.score >= 3);

  assert.equal(getUserInitials('Vítor Bruno Santos', 'v@b.com'), 'VS');
  assert.equal(getUserInitials('', 'bruno@empresa.com'), 'BR');
  assert.notEqual(formatAuthTimestampBR('2026-11-25T03:00:00Z'), '—');
});

test('sanitizeCsvCell neutraliza CSV formula injection', () => {
  assert.equal(sanitizeCsvCell('=CMD()'), '"\'=CMD()"');
  assert.equal(sanitizeCsvCell('+SUM(A1:A2)'), '"\'+SUM(A1:A2)"');
  assert.equal(sanitizeCsvCell('Tiradentes "SP"'), '"Tiradentes ""SP"""');
});

test('computeAnalyticsSummary resume bônus de multiplicadores, série mensal e buckets FIFO', () => {
  const sample = [
    { id: '1', date: '2026-09-07', title: 'Independência', type: 'credit', category: 'holiday', workedMinutes: 480, minutes: 672, multiplier: 1.4, status: 'realized', expiry: '2027-03-06' },
    { id: '2', date: '2026-09-20', title: 'Plantão Domingo', type: 'credit', category: 'overtime', workedMinutes: 240, minutes: 360, multiplier: 1.5, status: 'realized', expiry: '2027-03-19' },
    { id: '3', date: '2026-10-05', title: 'Folga Parcial', type: 'debit', category: 'time_off', workedMinutes: 240, minutes: 240, multiplier: 1.0, status: 'realized', expiry: '' }
  ];
  const { chrono, remainingMap } = computeChronologicalAndFIFO(sample, '2026-11-25');
  const summary = computeAnalyticsSummary(chrono, remainingMap, 480, '2026-11-25');

  assert.equal(summary.workedMinutesTotal, 720);
  assert.equal(summary.creditedMinutesTotal, 1032);
  assert.equal(summary.bonusMinutes, 312); // (672-480) + (360-240)
  assert.equal(summary.compensatedMinutes, 240);
  assert.equal(summary.openRemainingMinutes, 792);
  assert.equal(summary.monthlySeries.length, 2);
  assert.equal(summary.monthlySeries[0].label, 'Set/26');
  assert.equal(summary.monthlySeries[0].netMinutes, 1032);
  assert.equal(summary.monthlySeries[1].label, 'Out/26');
  assert.equal(summary.monthlySeries[1].debitsMinutes, 240);
  assert.equal(summary.openBuckets[0].remainingMinutes, 432); // 672 - 240 FIFO
});

test('computePunchBalance calcula saldo pelo ponto e turnos sem intervalo', () => {
  const overtime = computePunchBalance({
    entryTime: '08:00',
    breakStart: '12:00',
    breakEnd: '13:00',
    exitTime: '18:30',
    dailyMinutes: 480,
    compareWithJourney: true
  });
  assert.equal(overtime.workedMinutes, 570);
  assert.equal(overtime.diffMinutes, 90);
  assert.equal(overtime.suggestedType, 'credit');
  assert.equal(overtime.durationMinutes, 90);

  const earlyOut = computePunchBalance({
    entryTime: '08:00',
    breakStart: '12:00',
    breakEnd: '13:00',
    exitTime: '16:00',
    dailyMinutes: 480,
    compareWithJourney: true
  });
  assert.equal(earlyOut.diffMinutes, -60);
  assert.equal(earlyOut.suggestedType, 'debit');
  assert.equal(earlyOut.durationMinutes, 60);

  const holidayStraight = computePunchBalance({
    entryTime: '09:00',
    exitTime: '15:00',
    dailyMinutes: 480,
    compareWithJourney: false
  });
  assert.equal(holidayStraight.workedMinutes, 360);
  assert.equal(holidayStraight.durationMinutes, 360);
});

test('getHolidayBridgeOpportunity detecta pontes de terça/quinta e gera eventos ICS válidos', () => {
  // 2026-04-21 é terça-feira (Tiradentes) -> ponte 2026-04-20 (segunda)
  const tueBridge = getHolidayBridgeOpportunity({ date: '2026-04-21', name: 'Tiradentes' }, []);
  assert.equal(tueBridge.bridgeDate, '2026-04-20');
  assert.equal(tueBridge.bridgeLabel, 'Ponte na segunda');

  // 2026-06-04 é quinta-feira (Corpus Christi) -> ponte 2026-06-05 (sexta)
  const thuBridge = getHolidayBridgeOpportunity({ date: '2026-06-04', name: 'Corpus Christi' }, []);
  assert.equal(thuBridge.bridgeDate, '2026-06-05');
  assert.equal(thuBridge.bridgeLabel, 'Ponte na sexta');

  // 2026-09-07 é segunda-feira -> sem ponte
  assert.equal(getHolidayBridgeOpportunity({ date: '2026-09-07', name: 'Independência' }, []), null);

  const events = buildCalendarEventsFromEntries(
    [{ id: 'a1', date: '2026-06-05', title: 'Folga Ponte', type: 'debit', minutes: 480, status: 'planned', notes: 'Emenda' }],
    new Map(),
    { dailyMinutes: 480 }
  );
  const ics = generateIcsContent(events, new Date('2026-11-25T12:00:00Z'));
  assert.match(ics, /BEGIN:VCALENDAR/);
  assert.match(ics, /Folga: Folga Ponte \(banco de horas\) \(-08:00\)/);
  assert.match(ics, /DTSTART;VALUE=DATE:20260605/);
  assert.match(ics, /DTEND;VALUE=DATE:20260606/);
  assert.match(ics, /BEGIN:VALARM/);

  const expEvents = buildCalendarEventsFromEntries(
    [{ id: 'c1', date: '2026-11-15', title: 'Proclamação (Plantão/Feriado)', category: 'holiday', type: 'credit', minutes: 672, expiry: '2027-05-14', status: 'realized' }],
    new Map([['c1', 384]]),
    { dailyMinutes: 480 }
  );
  assert.equal(expEvents[0].summary, 'Vencem 06:24 do banco de horas (Proclamação)');
  assert.equal(expEvents[0].alarmDaysBefore, 15);
});

test('XML estruturado, Excel OOXML (.xlsx), CSV acentuado, sanitização PDF e digest SHA-256 funcionam', async () => {
  assert.equal(escapeXml('A & B <tag> "x" \'y\''), 'A &amp; B &lt;tag&gt; &quot;x&quot; &apos;y&apos;');
  assert.equal(sanitizePdfText('Ponto 08:00 → +01:00 ≈ 0,1d — ✓'), 'Ponto 08:00 -> +01:00 ~ 0,1d - OK');

  const sample = [
    { id: '1', date: '2026-09-07', title: 'Feriado & Plantão (Plantão/Feriado)', type: 'credit', category: 'holiday', workedMinutes: 480, minutes: 672, multiplier: 1.4, status: 'realized', expiry: '2027-03-06', notes: '<obs>' },
    { id: '2', date: '2026-10-05', title: 'Folga Compensatória', type: 'debit', category: 'time_off', workedMinutes: 480, minutes: 480, multiplier: 1.0, status: 'planned', expiry: '', notes: '' }
  ];
  const { chrono, remainingMap } = computeChronologicalAndFIFO(sample, '2026-11-25');
  const settings = { userName: 'Ana Souza', stateUf: 'SP', dailyMinutes: 480, holidayMultiplier: 1.4, overtimeMultiplier: 1.5, expiryDays: 180, unionMode: 'union', unionCode: 'sindpd_sp' };
  const digest = await computeIntegrityDigest(chrono, settings, 'Extrato completo');
  assert.match(digest, /^SH-[0-9A-F]{12}$/);

  const sum = computeExportSummary(chrono);
  assert.equal(sum.bonusMinutes, 192);
  assert.equal(sum.projectedMinutes, 192);

  const xml = generateStructuredXml(chrono, remainingMap, settings, { integrityCode: digest, globalChrono: chrono, userEmail: 'v@teste.com' });
  assert.match(xml, /<bancoHoras versao="1\.0"/);
  assert.match(xml, /codigoVerificacao="SH-/);
  assert.match(xml, /Feriado &amp; Plantão/);
  assert.match(xml, /&lt;obs&gt;/);

  const xlsxBytes = generateExcelXlsxBytes(chrono, remainingMap, settings, { globalChrono: chrono });
  assert.ok(xlsxBytes instanceof Uint8Array);
  assert.equal(xlsxBytes[0], 0x50);
  assert.equal(xlsxBytes[1], 0x4b);
  assert.equal(xlsxBytes[2], 0x03);
  assert.equal(xlsxBytes[3], 0x04);
  const xlsxText = new TextDecoder('utf-8').decode(xlsxBytes);
  assert.match(xlsxText, /\[Content_Types\]\.xml/);
  assert.match(xlsxText, /xl\/workbook\.xml/);
  assert.match(xlsxText, /xl\/styles\.xml/);
  assert.match(xlsxText, /xl\/worksheets\/sheet1\.xml/);
  assert.match(xlsxText, /xl\/worksheets\/sheet2\.xml/);
  assert.match(xlsxText, /name="Extrato"/);
  assert.match(xlsxText, /name="Horas a vencer"/);
  assert.match(xlsxText, /state="frozen"/);
  assert.match(xlsxText, /customWidth="1"/);
  assert.match(xlsxText, /Descrição/);
  assert.match(xlsxText, /Já usado/);
  assert.match(xlsxText, /TOTAL GERAL/);
  assert.match(xlsxText, /TOTAL DISPONÍVEL/);

  const csv = generateCsvContent(chrono, { includeSummary: true });
  assert.equal(csv.charCodeAt(0), 0xfeff);
  assert.match(csv, /^﻿Data;Descrição;Categoria;Tipo;Status;Horas trabalhadas \(HH:MM\);Regra;/);
  assert.match(csv, /;Crédito;Realizado;/);
  assert.match(csv, /;Débito;Previsto;/);
  assert.match(csv, /TOTAL GERAL;/);

  assert.throws(() => exportCSV([]), /Nada anotado nesse período/);
  assert.throws(() => exportPDF([], settings), /Nada anotado nesse período/);
});

test('filtros rápidos de extrato e detecção de duplicidades operam com precisão', () => {
  const entries = [
    { id: '1', date: '2026-11-02', title: 'Finados', type: 'credit', minutes: 672, status: 'realized', category: 'holiday' },
    { id: '2', date: '2026-11-15', title: 'Proclamação', type: 'credit', minutes: 672, status: 'planned', category: 'holiday' },
    { id: '3', date: '2026-11-20', title: 'Folga Compensatória', type: 'debit', minutes: 480, status: 'realized', category: 'time_off' },
    { id: '4', date: '2026-12-25', title: 'Natal', type: 'credit', minutes: 672, status: 'planned', category: 'holiday' }
  ];

  // Filtro credits
  const credits = entries.filter((e) => e.type === 'credit');
  assert.equal(credits.length, 3);

  // Filtro debits
  const debits = entries.filter((e) => e.type === 'debit');
  assert.equal(debits.length, 1);
  assert.equal(debits[0].id, '3');

  // Filtro thismonth (2026-11)
  const novemberEntries = entries.filter((e) => e.date.startsWith('2026-11'));
  assert.equal(novemberEntries.length, 3);

  // Detecção de duplicidade: mesma data e mesmo título (case-insensitive)
  const isDuplicateExact = entries.some(
    (e) => e.id !== 'new-id' && e.date === '2026-11-02' && e.title.trim().toLowerCase() === 'finados'
  );
  assert.equal(isDuplicateExact, true);

  const isDuplicateDifferentDate = entries.some(
    (e) => e.id !== 'new-id' && e.date === '2026-11-03' && e.title.trim().toLowerCase() === 'finados'
  );
  assert.equal(isDuplicateDifferentDate, false);

  // Em edição, o próprio registro não deve acusar duplicidade consigo mesmo
  const isDuplicateSelf = entries.some(
    (e) => e.id !== '1' && e.date === '2026-11-02' && e.title.trim().toLowerCase() === 'finados'
  );
  assert.equal(isDuplicateSelf, false);
});

test('buildExpiryAlertSummary e formatUrgentExpiryCardNote exibem mensagens exatas e linha condicional sem falsos positivos', () => {
  // 1) Somente expirado parcial (576 min = 09:36 de 672 min)
  const sample = [
    { id: 'c1', date: '2026-04-01', title: 'Sexta-feira Santa', type: 'credit', minutes: 672, status: 'realized', expiry: '2026-10-03' },
    { id: 'd1', date: '2026-05-01', title: 'Saída', type: 'debit', minutes: 96, status: 'realized' },
    { id: 'c2', date: '2026-09-07', title: 'Independência', type: 'credit', minutes: 672, status: 'realized', expiry: '2027-06-01' }
  ];
  const { chrono, remainingMap, urgentItems, summary } = computeChronologicalAndFIFO(sample, '2026-11-26');
  const alertObj = buildExpiryAlertSummary(urgentItems, { isFilteredExpiring: false, summaryProjectedMinutes: summary.projectedMinutes });
  assert.equal(alertObj.text, '09:36 já venceram, mas continuam no seu saldo');
  assert.equal(alertObj.actionLabel, 'Ver');
  assert.equal(alertObj.tone, 'expired');

  const filteredObj = buildExpiryAlertSummary(urgentItems, { isFilteredExpiring: true, summaryProjectedMinutes: summary.projectedMinutes });
  assert.equal(filteredObj.actionLabel, 'Mostrar tudo');
  assert.equal(filteredObj.tone, 'filtered');

  // Vencidas e perto de vencer juntas: cada parte com a sua soma
  const both = computeChronologicalAndFIFO([
    { id: 'v', date: '2026-04-01', title: 'Vencida', type: 'credit', minutes: 240, status: 'realized', expiry: '2026-10-03' },
    { id: 'p', date: '2026-06-10', title: 'Perto', type: 'credit', minutes: 360, status: 'realized', expiry: '2026-12-05' }
  ], '2026-11-26');
  assert.equal(buildExpiryAlertSummary(both.urgentItems, { isFilteredExpiring: false, summaryProjectedMinutes: 600 }).text, '04:00 já venceram e 06:00 vencem em breve');

  // Card 1 parcial expirado -> 3a linha mostra Restam 09:36 • Venceu em 03/10/2026
  const c1Note = formatUrgentExpiryCardNote(chrono[0], remainingMap.get('c1'), '2026-11-26');
  assert.equal(c1Note.text, 'Restam 09:36. Venceu em 03/10/2026');
  assert.equal(c1Note.isExpired, true);

  // Card 2 no prazo longo -> null (mantém card compacto de 2 linhas)
  const c2Note = formatUrgentExpiryCardNote(chrono[2], remainingMap.get('c2'), '2026-11-26');
  assert.equal(c2Note, null);

  // 2) Valor igual ao original expirando em breve
  const soonItem = { id: 's1', date: '2026-06-01', title: 'Corpus Christi', type: 'credit', minutes: 672, status: 'realized', expiry: '2026-12-15' };
  const soonState = computeChronologicalAndFIFO([soonItem], '2026-11-26');
  const soonAlert = buildExpiryAlertSummary(soonState.urgentItems, { summaryProjectedMinutes: soonState.summary.projectedMinutes });
  assert.equal(soonAlert.text, '11:12 vencem em 19 dias');
  assert.equal(soonAlert.tone, 'warning');
  const soonCard = formatUrgentExpiryCardNote(soonState.chrono[0], 672, '2026-11-26');
  assert.equal(soonCard.text, 'Vence em 15/12/2026');
  assert.equal(soonCard.isExpired, false);

  // 3) Sem alerta quando saldo líquido <= 0 ou lista vazia
  assert.equal(buildExpiryAlertSummary([], { summaryProjectedMinutes: 600 }), null);
  assert.equal(buildExpiryAlertSummary(urgentItems, { summaryProjectedMinutes: 0 }), null);
});

test('buildCommunicationTemplates adapta saldo, bloco de folgas e fechamento conforme agendamentos', () => {
  const settings = {
    userName: 'Ana Souza',
    dailyMinutes: 480,
    holidayMultiplier: 1.4,
    overtimeMultiplier: 1.5,
    expiryDays: 180,
    unionMode: 'union',
    unionCode: 'sindpd_sp'
  };

  const withoutPlanned = computeChronologicalAndFIFO([
    { id: '1', date: '2026-09-07', title: 'Independência', type: 'credit', minutes: 672, status: 'realized' },
    { id: '2', date: '2026-11-26', title: 'Folga Compensatória', type: 'debit', minutes: 480, status: 'realized' }
  ]).chrono;

  const tplNoPlanned = buildCommunicationTemplates(withoutPlanned, settings);
  // Sem previstos: um saldo só, sem bloco vazio de folgas
  for (const text of [tplNoPlanned.emailText, tplNoPlanned.whatsappText]) {
    assert.match(text, /Saldo em \d{2}\/\d{2}\/\d{4}: \+03:12 \(0,4 dias\)/);
    assert.doesNotMatch(text, /Folgas marcadas|Contando|confirmar essas datas/);
    assert.match(text, /Pode conferir, por favor\?\n\nAna Souza$/);
    assert.doesNotMatch(text, /\p{Extended_Pictographic}|\*/u);
  }

  const withPlanned = computeChronologicalAndFIFO([
    { id: '1', date: '2026-09-07', title: 'Independência', type: 'credit', minutes: 672, status: 'realized' },
    { id: '2', date: '2026-12-04', title: 'Folga Ponte', type: 'debit', minutes: 480, status: 'planned' }
  ]).chrono;

  const tplWithPlanned = buildCommunicationTemplates(withPlanned, settings);
  for (const text of [tplWithPlanned.emailText, tplWithPlanned.whatsappText]) {
    assert.match(text, /Saldo em \d{2}\/\d{2}\/\d{4}: \+11:12/);
    assert.match(text, /Folgas marcadas:\n- 04\/12\/2026: Folga Ponte \(-08:00\)/);
    assert.match(text, /Contando essas folgas, o saldo fica em \+03:12/);
    assert.match(text, /Podemos confirmar essas datas\?\n\nAna Souza$/);
  }

  // Hora marcada para depois também entra na conta: a frase não fala só de folga
  const withBoth = computeChronologicalAndFIFO([
    { id: '1', date: '2026-09-07', title: 'Independência', type: 'credit', minutes: 672, status: 'realized' },
    { id: '2', date: '2026-12-04', title: 'Folga Ponte', type: 'debit', minutes: 480, status: 'planned' },
    { id: '3', date: '2026-12-05', title: 'Plantão', type: 'credit', minutes: 120, status: 'planned' }
  ]).chrono;
  assert.match(buildCommunicationTemplates(withBoth, settings).whatsappText, /Contando o que está marcado, o saldo fica em \+05:12/);
});

test('ponto noturno (cruzando meia-noite), breakMinutes, privacidade e lançamentos especiais', () => {
  const nightWithBreak = computePunchBalance({
    entryTime: '22:00',
    exitTime: '06:00',
    breakMinutes: 60,
    dailyMinutes: 480
  });
  assert.equal(nightWithBreak.crossesMidnight, true);
  assert.equal(nightWithBreak.workedMinutes, 420);
  assert.equal(nightWithBreak.durationMinutes, 420);

  const nightNoBreak = computePunchBalance({
    entryTime: '22:00',
    exitTime: '02:30',
    breakMinutes: 0
  });
  assert.equal(nightNoBreak.crossesMidnight, true);
  assert.equal(nightNoBreak.workedMinutes, 270);

  assert.equal(maskPrivacyHours('+08:00'), '+••:••');
  assert.equal(maskPrivacyHours('-01:30'), '-••:••');
  assert.equal(maskPrivacyHours('00:00'), '••:••');
  assert.equal(maskPrivacyDays('-1,5 dias'), '-•• dias');
  assert.equal(maskPrivacyDays('3,2 dias', true), '•• dias de folga');

  assert.equal(isInitialBalanceEntry({ category: 'adjustment', title: 'Saldo inicial informado' }), true);
  assert.equal(isInitialBalanceEntry({ category: 'adjustment', title: 'Outro ajuste' }), false);
  assert.equal(isWriteOffEntry({ category: 'adjustment', title: 'Baixa por vencimento — Feriado' }), true);
  assert.equal(isWriteOffEntry({ category: 'adjustment', title: 'Fechamento de ciclo — Plantão' }), true);
  assert.equal(isWriteOffEntry({ category: 'overtime', title: 'Baixa por vencimento — Teste' }), false);
});

test('fila offline (sync-queue.js) mescla operações, aplica estado e persiste cache/onboarding', () => {
  let queue = [];
  queue = enqueueSyncOp(queue, { kind: 'settings', settings: { dailyMinutes: 480 } });
  queue = enqueueSyncOp(queue, { kind: 'settings', settings: { dailyMinutes: 440 } });
  assert.equal(queue.length, 1);
  assert.equal(queue[0].settings.dailyMinutes, 440);

  queue = enqueueSyncOp(queue, { kind: 'upsert', entry: { id: 'e1', title: 'Plantão', minutes: 120, type: 'credit', status: 'realized', date: '2026-11-26' } });
  queue = enqueueSyncOp(queue, { kind: 'upsert', entry: { id: 'e2', title: 'Folga', minutes: 60, type: 'debit', status: 'realized', date: '2026-11-26' } });
  queue = enqueueSyncOp(queue, { kind: 'delete', id: 'e1' });
  assert.equal(queue.length, 3); // settings + upsert(e2) + delete(e1)

  const baseState = {
    settings: { dailyMinutes: 480, stateUf: 'SP' },
    entries: [{ id: 'e1', title: 'Plantão', minutes: 120, type: 'credit', status: 'realized', date: '2026-11-26' }]
  };
  const merged = applyQueueToState(baseState, queue);
  assert.equal(merged.settings.dailyMinutes, 440);
  assert.equal(merged.settings.stateUf, 'SP');
  assert.equal(merged.entries.length, 1);
  assert.equal(merged.entries[0].id, 'e2');

  // Estado original permanece intacto
  assert.equal(baseState.entries.length, 1);
  assert.equal(baseState.entries[0].id, 'e1');

  assert.equal(isLikelyNetworkError(new Error('Failed to fetch')), true);
  assert.equal(isLikelyNetworkError(new Error('Invalid JWT')), false);

  const memStore = new Map();
  const mockStorage = {
    getItem: (k) => (memStore.has(k) ? memStore.get(k) : null),
    setItem: (k, v) => memStore.set(k, String(v)),
    removeItem: (k) => memStore.delete(k)
  };

  saveUserCache('u1', merged, mockStorage);
  assert.equal(loadUserCache('u1', mockStorage)?.entries?.length, 1);
  saveSyncQueue('u1', queue, mockStorage);
  assert.equal(loadSyncQueue('u1', mockStorage).length, 3);
  saveSyncQueue('u1', [], mockStorage);
  assert.equal(loadSyncQueue('u1', mockStorage).length, 0);

  assert.equal(hasCompletedOnboarding('u1', mockStorage), false);
  markOnboardingCompleted('u1', mockStorage);
  assert.equal(hasCompletedOnboarding('u1', mockStorage), true);
});

test('dependências CDN v25 têm versão fixa, SRI SHA-384 e helpers de motion seguros em Node', () => {
  const vendors = Object.values(PINNED_VENDORS);
  assert.equal(vendors.length, 5);
  for (const v of vendors) {
    assert.match(v.url, /^https:\/\/.*@\d+\.\d+\.\d+\/|\/\d+\.\d+\.\d+\//);
    assert.match(v.integrity, /^sha384-[A-Za-z0-9+/=]{60,}$/);
  }
  assert.equal(prefersReducedMotion(), false);
  assert.equal(readCssMs('--modal-open-dur', 250), 250);
});

test('computeCycleCarryOver preserva créditos em aberto por FIFO com vencimentos originais, saldo negativo e modo zerado', () => {
  const settings = { dailyMinutes: 480, unionMode: 'union', unionCode: 'sindpd_sp', stateUf: 'SP' };
  const sampleEntries = [
    { id: 'c1', date: '2026-08-01', type: 'credit', minutes: 480, category: 'holiday', title: 'Feriado Agosto', status: 'realized', expiry: '2027-01-28', createdAt: '2026-08-01T10:00:00Z' },
    { id: 'd1', date: '2026-09-10', type: 'debit', minutes: 240, category: 'time_off', title: 'Meia Folga', status: 'realized', createdAt: '2026-09-10T10:00:00Z' },
    { id: 'c2', date: '2026-10-12', type: 'credit', minutes: 672, category: 'holiday', title: 'Feriado Outubro', status: 'realized', expiry: '2027-04-10', createdAt: '2026-10-12T10:00:00Z' }
  ];

  // Cenário 1: Continuar com minhas horas (+15:12 = 240 + 672)
  const carryRes = computeCycleCarryOver(sampleEntries, settings, { mode: 'carry', cycleName: 'Ciclo 2026', closingDate: '2026-11-26' });
  assert.equal(carryRes.archivedCycle.name, 'Ciclo 2026');
  assert.equal(carryRes.archivedCycle.finalBalanceMinutes, 912);
  assert.equal(carryRes.archivedCycle.entriesCount, 3);
  assert.equal(carryRes.nextEntries.length, 2);
  assert.equal(carryRes.nextEntries[0].minutes, 240);
  assert.equal(carryRes.nextEntries[0].expiry, '2027-01-28');
  assert.equal(carryRes.nextEntries[0].notes, 'Do ciclo anterior');
  assert.equal(carryRes.nextEntries[1].minutes, 672);
  assert.equal(carryRes.nextEntries[1].expiry, '2027-04-10');

  // Cenário 2: Começar zerado
  const zeroRes = computeCycleCarryOver(sampleEntries, settings, { mode: 'zero', cycleName: 'Empresa Antiga', closingDate: '2026-11-26' });
  assert.equal(zeroRes.nextEntries.length, 0);
  assert.equal(zeroRes.archivedCycle.finalBalanceMinutes, 912);

  // Cenário 3: Saldo negativo transportado
  const negEntries = [{ id: 'n1', date: '2026-11-20', type: 'debit', minutes: 180, category: 'time_off', title: 'Consulta', status: 'realized' }];
  const negRes = computeCycleCarryOver(negEntries, settings, { mode: 'carry', closingDate: '2026-11-26' });
  assert.equal(negRes.nextEntries.length, 1);
  assert.equal(negRes.nextEntries[0].type, 'debit');
  assert.equal(negRes.nextEntries[0].minutes, 180);
  assert.equal(negRes.nextEntries[0].title, 'Saldo anterior (-03:00)');

  // Cenário 4: Fluxo 3 folgas independentes -> exclusão de 1 -> recálculo FIFO e exportação Excel do ciclo arquivado
  const multiLeaves = ['2026-11-16', '2026-11-17', '2026-11-19'].map((d, idx) => ({
    id: `leave-${idx}`,
    date: d,
    type: 'debit',
    minutes: 480,
    category: 'time_off',
    title: 'Folga Compensatória',
    status: 'realized'
  }));
  const with3 = computeChronologicalAndFIFO([sampleEntries[0], ...multiLeaves], '2026-11-26');
  assert.equal(with3.summary.debitsCount, 3);
  assert.equal(with3.summary.realizedMinutes, -960);

  const afterDel1 = computeChronologicalAndFIFO([sampleEntries[0], multiLeaves[0], multiLeaves[2]], '2026-11-26');
  assert.equal(afterDel1.summary.debitsCount, 2);
  assert.equal(afterDel1.summary.realizedMinutes, -480);

  const mergedCycles = mergeArchivedCycles([carryRes.archivedCycle], [carryRes.archivedCycle, zeroRes.archivedCycle]);
  assert.equal(mergedCycles.length, 2);
  const xlsxArchived = generateExcelXlsxBytes(carryRes.archivedCycle.entries, new Map(), settings, {
    scopeLabel: `Arquivo: ${carryRes.archivedCycle.name}`
  });
  assert.equal(xlsxArchived[0], 0x50); // PK zip header
});

test('modo teste local (guest), exemplos isDemo, migração inteligente e erros auth em PT-BR', () => {
  // 1. Erros Supabase nunca vazam em inglês
  assert.match(mapAuthErrorMessage({ message: 'Invalid login credentials' }), /errados/);
  assert.match(mapAuthErrorMessage({ message: 'Email not confirmed' }), /confirmar o e-mail/);
  assert.match(mapAuthErrorMessage({ message: 'User already registered' }), /Já existe/);
  assert.match(mapAuthErrorMessage({ message: 'Unable to validate email address: invalid format' }), /Confira o e-mail/);
  assert.match(mapAuthErrorMessage({ message: 'Some unknown English error' }), /Não deu certo/);

  // 2. Storage isolado do modo teste + persistência entre recargas
  const store = new Map();
  const mockStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  };
  setGuestModeActive(true, mockStorage);
  assert.equal(isGuestModeActive(mockStorage), true);

  const demoList = createDemoEntries({ dailyMinutes: 480, overtimeMultiplier: 1.5, holidayMultiplier: 1.4, expiryDays: 180 }, '2026-11-26');
  assert.equal(demoList.length, 5);
  assert.equal(demoList.every((e) => e.isDemo === true), true);
  assert.equal(partitionGuestEntries(demoList).hasOnlyDemo, true);
  // O feriado do exemplo é um feriado de verdade, e as folgas caem em dia de trabalho
  assert.equal(demoList.find((e) => e.category === 'holiday').date, '2026-11-20');
  assert.deepEqual(createDemoEntries({ dailyMinutes: 480, expiryDays: 180, stateUf: 'SP' }, '2026-12-30').slice(2).map((e) => e.date), ['2026-12-25', '2026-12-24', '2027-01-11']);

  // Cenário A: só exemplos -> migração silenciosa
  assert.equal(computeGuestMigrationPlan({ guestEntries: demoList, cloudEntries: [] }).action, 'silent');

  // Cenário B: 2 lançamentos reais -> prompt para conta nova com contagem e saldo exatos
  const realEntries = [
    { id: 'r1', date: '2026-11-10', type: 'credit', minutes: 240, title: 'Extra', status: 'realized' },
    { id: 'r2', date: '2026-11-12', type: 'debit', minutes: 60, title: 'Saída', status: 'realized' }
  ];
  saveGuestState({ settings: { dailyMinutes: 440 }, entries: [...demoList, ...realEntries] }, mockStorage);
  assert.equal(loadGuestState(mockStorage).entries.length, 7);

  const newAccPlan = computeGuestMigrationPlan({ guestEntries: [...demoList, ...realEntries], cloudEntries: [], isNewAccount: true });
  assert.equal(newAccPlan.action, 'new_account_prompt');
  assert.equal(newAccPlan.realEntries.length, 2);
  assert.equal(newAccPlan.balanceMinutes, 180);

  // Cenário C: conta existente com 1 duplicado -> mescla evitando duplicata
  const cloudExisting = [{ id: 'cloud-1', date: '2026-11-10', type: 'credit', minutes: 240, title: 'Extra', status: 'realized' }];
  const mergePlan = computeGuestMigrationPlan({ guestEntries: realEntries, cloudEntries: cloudExisting, isNewAccount: false });
  assert.equal(mergePlan.action, 'merge_prompt');
  const toInsert = mergeGuestWithCloudEntries(cloudExisting, mergePlan.realEntries);
  assert.equal(toInsert.length, 1);
  assert.equal(toInsert[0].id, 'r2');

  clearGuestState(mockStorage);
  assert.equal(isGuestModeActive(mockStorage), false);
});

test('PWA offline: sw.js, manifest shortcuts, limpeza de sessão no logout e RLS estrito', async () => {
  const swSource = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  const manifestJson = JSON.parse(fs.readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
  const rlsSql = fs.readFileSync(new URL('../supabase/migrations/004_archived_cycles_and_strict_rls.sql', import.meta.url), 'utf8');

  // 1. Versão sincronizada entre config.js e sw.js + estrutura de cache segura
  assert.match(swSource, new RegExp(`const APP_VERSION = '${APP_VERSION.replace(/\./g, '\\.')}'`));
  assert.ok(fs.readFileSync(new URL('../app.html', import.meta.url), 'utf8').includes(`data-version="${APP_VERSION}"`), 'app.html precisa do mesmo APP_VERSION');
  assert.match(swSource, /const CACHE_NAME = `saldohoras-static-\$\{APP_VERSION\}`/);
  assert.match(swSource, /'\.\/js\/pwa\.js'/);
  assert.match(swSource, /type === 'SKIP_WAITING'/);
  assert.doesNotMatch(swSource, /skipWaiting\(\);\s*\}\);\s*self\.addEventListener\('activate'/);
  assert.match(swSource, /k !== CACHE_NAME && \(k\.startsWith\('saldohoras-static-'\) \|\| k\.startsWith\('saldohoras-shell-'\)\)/);
  assert.match(swSource, /if \(request\.method !== 'GET'\) return;/);

  // 2. Manifest start_url e shortcuts com caminhos relativos apontando para app.html
  assert.equal(manifestJson.start_url, './app.html');
  assert.equal(manifestJson.scope, './');
  assert.ok(Array.isArray(manifestJson.shortcuts));
  assert.deepEqual(
    manifestJson.shortcuts.map((s) => ({ name: s.name, url: s.url })),
    [
      { name: 'Ganhei horas extras', url: './app.html?atalho=ganho' },
      { name: 'Folga', url: './app.html?atalho=folga' }
    ]
  );

  // 3. Parser e limpeza de parâmetro ?atalho= na URL
  assert.deepEqual(parseAndCleanShortcutUrl('https://vb2103.github.io/MeuBancodeHoras.brunosantos/?atalho=ganho'), {
    shortcut: 'ganho',
    cleanUrl: '/MeuBancodeHoras.brunosantos/',
    hadParam: true
  });
  assert.deepEqual(parseAndCleanShortcutUrl('https://vb2103.github.io/?atalho=FOLGA&aba=extrato#topo'), {
    shortcut: 'folga',
    cleanUrl: '/?aba=extrato#topo',
    hadParam: true
  });
  assert.deepEqual(parseAndCleanShortcutUrl('https://vb2103.github.io/?atalho=invalido'), {
    shortcut: null,
    cleanUrl: '/',
    hadParam: true
  });
  assert.deepEqual(parseAndCleanShortcutUrl('https://vb2103.github.io/'), {
    shortcut: null,
    cleanUrl: '/',
    hadParam: false
  });

  // 4. Mensagem de proteção contra perda de alterações offline no logout
  assert.match(formatPendingLogoutWarning(1), /1 mudança que ainda não foi para a sua conta.*ela se perde/);
  assert.match(formatPendingLogoutWarning(3), /3 mudanças que ainda não foram para a sua conta.*elas se perdem/);

  // 5. Higiene total de sessão em localStorage/sessionStorage e IndexedDB no logout
  const createMockWebStorage = (initialEntries) => {
    const map = new Map(Object.entries(initialEntries));
    return {
      get length() { return map.size; },
      key: (i) => Array.from(map.keys())[i] ?? null,
      getItem: (k) => (map.has(k) ? map.get(k) : null),
      setItem: (k, v) => map.set(k, String(v)),
      removeItem: (k) => map.delete(k),
      _map: map
    };
  };

  const mockLocal = createMockWebStorage({
    [STORAGE_KEYS.THEME]: 'dark',
    [STORAGE_KEYS.PRIVACY]: '1',
    [STORAGE_KEYS.HOLIDAY_UF]: 'RJ',
    [`${STORAGE_KEYS.CACHE_PREFIX}user-a`]: '{"entries":[1]}',
    [`${STORAGE_KEYS.QUEUE_PREFIX}user-a`]: '[{"kind":"upsert"}]',
    [`${STORAGE_KEYS.CYCLES_PREFIX}user-a`]: '[{"id":"c1"}]',
    [`${STORAGE_KEYS.ONBOARDING_PREFIX}user-a`]: '1',
    [STORAGE_KEYS.GUEST_STATE]: '{"entries":[]}',
    'sb-opctsxkugbljvghcgnvj-auth-token': '{"access_token":"secret"}',
    'saldohoras_draft_entry': '{"title":"rascunho"}'
  });
  const mockSession = createMockWebStorage({
    'sb-opctsxkugbljvghcgnvj-code-verifier': 'xyz'
  });
  const deletedIdbs = [];
  const mockIdb = {
    databases: async () => [{ name: 'saldohoras_local' }, { name: 'supabase_session' }],
    deleteDatabase: (name) => {
      deletedIdbs.push(name);
      const req = {};
      queueMicrotask(() => req.onsuccess?.());
      return req;
    }
  };

  assert.equal(collectUserStorageKeysToClear(mockLocal).includes(STORAGE_KEYS.THEME), false);
  const cleanupRes = await clearClientUserStorage({ local: mockLocal, session: mockSession, idb: mockIdb });
  assert.equal(mockLocal.getItem(STORAGE_KEYS.THEME), 'dark');
  assert.equal(mockLocal.length, 1); // Somente o tema do aparelho permanece
  assert.equal(mockSession.length, 0);
  assert.equal(cleanupRes.removedLocal, 9);
  assert.equal(deletedIdbs.includes('saldohoras_local'), true);
  assert.equal(deletedIdbs.includes('supabase_session'), true);

  // 6. Auditoria SQL RLS (004)
  assert.match(rlsSql, /ADD COLUMN IF NOT EXISTS archived_cycles jsonb/);
  assert.match(rlsSql, /ALTER TABLE public\.bh_params FORCE ROW LEVEL SECURITY/);
  assert.match(rlsSql, /ALTER TABLE public\.bh_entries FORCE ROW LEVEL SECURITY/);
  assert.match(rlsSql, /bh_params_owner_select[\s\S]*FOR SELECT/);
  assert.match(rlsSql, /bh_params_owner_insert[\s\S]*FOR INSERT/);
  assert.match(rlsSql, /bh_params_owner_update[\s\S]*FOR UPDATE/);
  assert.match(rlsSql, /bh_params_owner_delete[\s\S]*FOR DELETE/);
  assert.match(rlsSql, /bh_entries_owner_select[\s\S]*FOR SELECT/);
  assert.match(rlsSql, /bh_entries_owner_delete[\s\S]*FOR DELETE/);
});

test('Open Graph 1200x630, Desktop 1120px/modais 480px, FAQ 5 itens, Feedback e Compartilhar', async () => {
  const html = fs.readFileSync(new URL('../app.html', import.meta.url), 'utf8');
  const landingHtml = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../assets/app.css', import.meta.url), 'utf8');
  const feedbackSql = fs.readFileSync(new URL('../supabase/migrations/005_user_feedback.sql', import.meta.url), 'utf8');
  const ogImg = fs.readFileSync(new URL('../assets/og-cover.jpg', import.meta.url));

  // 1. assets/og-cover.jpg 1200x630 real + meta tags absolutas https:// na Landing Page e no App
  const sof = ogImg.indexOf(Buffer.from([0xff, 0xc0]));
  assert.equal(ogImg.readUInt16BE(sof + 7), 1200);
  assert.equal(ogImg.readUInt16BE(sof + 5), 630);
  assert.ok(ogImg.length < 150 * 1024);
  assert.equal(APP_PUBLIC_URL, 'https://vb2103.github.io/MeuBancodeHoras.brunosantos/');
  assert.match(landingHtml, /property="og:image" content="https:\/\/vb2103\.github\.io\/MeuBancodeHoras\.brunosantos\/assets\/og-cover\.jpg"/);
  assert.match(landingHtml, /property="og:image:secure_url" content="https:\/\/vb2103\.github\.io\/MeuBancodeHoras\.brunosantos\/assets\/og-cover\.jpg"/);
  assert.match(landingHtml, /property="og:image:width" content="1200"/);
  assert.match(landingHtml, /property="og:image:height" content="630"/);
  assert.match(landingHtml, /name="twitter:card" content="summary_large_image"/);
  assert.match(landingHtml, /name="twitter:image" content="https:\/\/vb2103\.github\.io\/MeuBancodeHoras\.brunosantos\/assets\/og-cover\.jpg"/);
  assert.match(html, /property="og:image" content="https:\/\/vb2103\.github\.io\/MeuBancodeHoras\.brunosantos\/assets\/og-cover\.jpg"/);

  // 2. Desktop layout 1120px, 2 colunas, modal centralizado 480px e navegação no header
  assert.match(css, /@media \(min-width: 768px\)[\s\S]*max-width: 480px !important/);
  assert.match(css, /@media \(min-width: 1024px\)[\s\S]*max-width: 1120px !important/);
  assert.match(html, /id="desktopHeaderNav"/);
  assert.match(html, /id="desktopNavBtn-extrato"/);
  assert.match(html, /id="desktopNavHolidaysBtn"/);
  assert.match(html, /id="desktopNavBtn-graficos"/);
  assert.match(html, /id="desktopNavBtn-comunicacao"/);

  // 3. FAQ 5 dúvidas + canal feedback + botão compartilhar no menu Perfil
  assert.match(html, /id="openHelpFeedbackBtn"/);
  assert.match(html, /id="shareAppMenuBtn"/);
  assert.match(html, /id="faqAccBody5"/);
  assert.match(html, /id="feedbackForm"/);
  await assert.rejects(() => submitFeedbackToCloud({ message: 'cur' }), /5 caracteres/);

  // 4. SQL feedback com RLS INSERT-only
  assert.match(feedbackSql, /CREATE TABLE IF NOT EXISTS public\.bh_feedback/);
  assert.match(feedbackSql, /FORCE ROW LEVEL SECURITY/);
  assert.match(feedbackSql, /GRANT INSERT ON TABLE public\.bh_feedback TO anon, authenticated/);
});

test('iOS PWA standalone: safe-area-inset-top sem corte, header auto, h-14 interno e botão perfil w-10 h-10 shrink-0', () => {
  const html = fs.readFileSync(new URL('../app.html', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../assets/app.css', import.meta.url), 'utf8');

  // 1. Meta tags obrigatórias para notch / status bar iOS standalone
  assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1\.0, viewport-fit=cover" \/>/);
  assert.match(html, /<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" \/>/);
  assert.match(html, /<link rel="manifest" href="\.\/manifest\.json" \/>/);

  // 2. <header> sem h-14/h-16 direta; altura fixa apenas no container flex interno e botão w-10 h-10 shrink-0
  const headerTagMatch = html.match(/<header\b[^>]*>/);
  assert.ok(headerTagMatch, '<header> deve existir no HTML');
  assert.doesNotMatch(headerTagMatch[0], /\bh-1[46]\b/);
  assert.match(headerTagMatch[0], /\bsh-app-header\b/);
  assert.match(html, /<div class="sh-header-inner [^"]*\bh-14 md:h-16\b/);
  assert.match(html, /id="userMenuBtn"[^>]*\bw-10 h-10 shrink-0\b/);

  // 3. CSS mobile + @media (display-mode: standalone): height auto + safe-area + sem blur + compensação do <main>
  assert.match(css, /\.sh-app-header\s*\{[\s\S]*?height:\s*auto\s*!important;[\s\S]*?padding-top:\s*env\(safe-area-inset-top\)\s*!important;[\s\S]*?backdrop-filter:\s*none\s*!important;[\s\S]*?-webkit-backdrop-filter:\s*none\s*!important;/);
  assert.match(css, /@media \(display-mode:\s*standalone\)[\s\S]*?\.sh-app-header\s*\{[\s\S]*?height:\s*auto\s*!important;[\s\S]*?padding-top:\s*env\(safe-area-inset-top\)\s*!important;[\s\S]*?backdrop-filter:\s*none\s*!important;/);
  assert.match(css, /\.sh-main\s*\{[\s\S]*?padding-top:\s*calc\(3\.5rem \+ env\(safe-area-inset-top\)/);

  // 4. Desktop (>= 768px) preservado com inner h-16 (4rem), botão do Mais
  assert.match(css, /@media \(min-width:\s*768px\)[\s\S]*?\.sh-header-inner\s*\{\s*height:\s*4rem;/);
  assert.match(css, /@media \(min-width:\s*768px\)[\s\S]*?\.sh-app-header \.sh-user-menu-btn\s*\{/);
  // Um botão só de esconder os valores, junto do saldo, em qualquer tela
  assert.match(html, /<button\b[^>]*id="mobilePrivacyToggleBtn"/);
});

test('Landing page (index.html), rotas app.html (?mode=, ?preset=), redirectTo Supabase e Service Worker dual', () => {
  const landingHtml = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const swSource = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  const authSource = fs.readFileSync(new URL('../js/auth.js', import.meta.url), 'utf8');
  const profileSource = fs.readFileSync(new URL('../js/profile.js', import.meta.url), 'utf8');

  // 1. Links, interatividade e CSS estático na Landing Page (sem Tailwind CDN em runtime)
  assert.match(landingHtml, /href="app\.html\?mode=login"/);
  assert.match(landingHtml, /href="app\.html\?mode=signup"/);
  assert.match(landingHtml, /href="app\.html\?mode=guest"/);
  assert.match(landingHtml, /href="\.\/assets\/landing\.css\?v=36"/);
  assert.doesNotMatch(landingHtml, /cdn\.tailwindcss\.com/);
  for (const foto of ['anotar', 'somou', 'pediu']) {
    for (const cor of ['claro', 'escuro']) assert.match(landingHtml, new RegExp(`src="\\./assets/shots/${foto}-${cor}-480\\.webp\\?v=\\d+"`), foto);
  }
  assert.match(landingHtml, /sb-opctsxkugbljvghcgnvj-auth-token/);
  // Entrou ou saiu em outra aba, ou voltou do app: as três páginas releem a sessão e o uso sem conta
  const cabecalho = fs.readFileSync(new URL('../js/cabecalho.js', import.meta.url), 'utf8');
  assert.match(cabecalho, /const reler = \(\) => \{ refreshSessionUI\(\);/);
  assert.match(cabecalho, /addEventListener\('storage', reler\)/);
  assert.match(cabecalho, /addEventListener\('pageshow'[^\n]*reler\(\)/);
  // Cada estado tem o seu botão e só um deles aparece: quem é novo experimenta; quem já usa, com ou sem conta, abre o app
  for (const pagina of ['index.html', 'manuais/index.html', 'quando-vence/index.html']) {
    const texto = fs.readFileSync(new URL(`../${pagina}`, import.meta.url), 'utf8');
    assert.match(texto, /classList\.toggle\('sh-has-session', hasActiveSession\)/, pagina);
    assert.match(texto, /classList\.toggle\('sh-sem-conta', !hasActiveSession && guardado\('saldohoras_guest_active_v1'\) === '1'\)/, pagina);
    for (const [link] of texto.matchAll(/<a [^>]*app\.html[^>]*>/g)) assert.match(link, /class="[^"]*\b(?:novo|ja|menos-conta)\b/, `${pagina}: ${link}`);
    assert.equal((texto.match(/>Experimentar sem criar conta</g) || []).length, (texto.match(/class="bt bt-1 ja" href="[^"]*app\.html">Abrir o app</g) || []).length, pagina);
  }

  // 2. Parser de parâmetros (?mode=, ?preset=, ?cat=, ?h=, ?m=, ?atalho=) preservando PKCE ?code=
  const signupWithPreset = parseAndCleanAppLaunchUrl(
    'https://vb2103.github.io/MeuBancodeHoras.brunosantos/app.html?mode=signup&preset=industria&cat=overtime&h=8&m=48&code=pkce-123'
  );
  assert.equal(signupWithPreset.mode, 'signup');
  assert.equal(signupWithPreset.preset?.unionCode, 'metalurgicos');
  assert.equal(signupWithPreset.category, 'overtime');
  assert.equal(signupWithPreset.hours, 8);
  assert.equal(signupWithPreset.minutes, 48);
  assert.equal(signupWithPreset.cleanUrl, '/MeuBancodeHoras.brunosantos/app.html?code=pkce-123');

  const guestLaunch = parseAndCleanAppLaunchUrl('https://vb2103.github.io/MeuBancodeHoras.brunosantos/app.html?mode=guest');
  assert.equal(guestLaunch.mode, 'guest');
  assert.equal(guestLaunch.cleanUrl, '/MeuBancodeHoras.brunosantos/app.html');

  const loginLaunch = parseAndCleanAppLaunchUrl('https://vb2103.github.io/MeuBancodeHoras.brunosantos/app.html?mode=login');
  assert.equal(loginLaunch.mode, 'login');
  assert.equal(loginLaunch.cleanUrl, '/MeuBancodeHoras.brunosantos/app.html');

  // 3. Persistência temporária em sessionStorage do preset do simulador (incl. category)
  const mockSessionStorage = (() => {
    const map = new Map();
    return {
      getItem: (k) => (map.has(k) ? map.get(k) : null),
      setItem: (k, v) => map.set(k, String(v)),
      removeItem: (k) => map.delete(k)
    };
  })();
  assert.equal(savePendingRulePreset(signupWithPreset, mockSessionStorage), true);
  assert.equal(loadPendingRulePreset(mockSessionStorage)?.unionCode, 'metalurgicos');
  assert.equal(loadPendingRulePreset(mockSessionStorage)?.category, 'overtime');
  clearPendingRulePreset(mockSessionStorage);
  assert.equal(loadPendingRulePreset(mockSessionStorage), null);

  // 4. redirectTo / emailRedirectTo sempre apontando para URL completa de app.html
  assert.equal(
    getAppRedirectUrl('https://vb2103.github.io/MeuBancodeHoras.brunosantos/app.html?mode=signup'),
    'https://vb2103.github.io/MeuBancodeHoras.brunosantos/app.html'
  );
  assert.equal(
    getAppRedirectUrl('https://vb2103.github.io/MeuBancodeHoras.brunosantos/'),
    'https://vb2103.github.io/MeuBancodeHoras.brunosantos/app.html'
  );
  assert.match(authSource, /getAppRedirectUrl\(/);
  assert.match(profileSource, /getAppRedirectUrl\(/);

  // 5. sw.js inclui landing + landing.css + app.html + assets/og-cover.jpg e distingue rota app.html no fallback offline
  assert.match(swSource, /'\.\/app\.html'/);
  assert.match(swSource, /'\.\/index\.html'/);
  assert.match(swSource, /'\.\/assets\/landing\.css\?v=36'/);
  assert.match(swSource, /'\.\/assets\/app\.css\?v=43'/);
  assert.match(swSource, /'\.\/assets\/og-cover\.jpg'/);
  assert.match(swSource, /isAppRoute/);

  const appHtmlSource = fs.readFileSync(new URL('../app.html', import.meta.url), 'utf8');
  assert.match(appHtmlSource, /href="\.\/assets\/app\.css\?v=43"/);
  assert.match(appHtmlSource, /id="authScreen"[^>]*class="[^"]*s-entrada/);
  assert.match(appHtmlSource, /id="exportScopeGrid" role="radiogroup"/);
  // O último botão da janela "Saldo inicial" não fica embaixo da barra do iPhone
  assert.match(fs.readFileSync(new URL('../assets/simples-telas2.css', import.meta.url), 'utf8'), /#initialSetupModal \.s-jan-meio[^{]*\{[^}]*safe-area-inset-bottom/);
  // O botão flutuante de voltar ao topo cobria o que se ia tocar: não volta
  assert.doesNotMatch(landingHtml, /btn-back-to-top/);
  assert.match(authSource, /showLoadingOverlay\(\)/);
  assert.match(authSource, /forgotBtn\.classList\.toggle\('hidden',\s*mode !== 'login'\)/);

  assert.equal(formatExpiringQuickPillLabel({ count: 2, hasExpired: true, hasUpcoming: false }), 'Vencidas (2)');
  assert.equal(formatExpiringQuickPillLabel({ count: 3, hasExpired: false, hasUpcoming: true }), 'Vencem logo (3)');
  assert.equal(formatExpiringQuickPillLabel({ count: 4, hasExpired: true, hasUpcoming: true }), 'Venceram ou vencem logo (4)');
  assert.equal(
    maskPrivacyTemplateText('Saldo: +11:12 (1,4 dias)\nFolga: -08:00\nData: 20/11/2026'),
    'Saldo: ••••• (•• dias)\nFolga: •••••\nData: 20/11/2026'
  );
});

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    get length() { return map.size; },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  };
}

test('folga desconta primeiro das horas vencidas, sem perder minutos nem esconder o alerta', () => {
  const today = '2026-12-25';
  const expiring = { id: 'a', date: '2026-07-10', title: 'Plantão', type: 'credit', minutes: 480, status: 'realized', expiry: '2027-01-06' };
  const alertFor = (state) => buildExpiryAlertSummary(state.urgentItems, {
    summaryProjectedMinutes: state.summary.projectedMinutes,
    openMinutes: state.summary.openMinutes
  });

  // Folga prevista para depois do prazo: saldo projetado zera, mas o alerta continua
  const late = computeChronologicalAndFIFO([
    expiring,
    { id: 'd', date: '2027-03-10', title: 'Folga', type: 'debit', minutes: 480, status: 'planned' }
  ], today);
  assert.equal(late.summary.projectedMinutes, 0);
  assert.equal(late.remainingMap.get('a'), 480);
  assert.equal(late.carryRemainingMap.get('a'), 0);
  assert.equal(alertFor(late)?.text, '08:00 vencem em 12 dias');

  // Folga prevista até o último dia do prazo compensa normalmente
  const inTime = computeChronologicalAndFIFO([
    expiring,
    { id: 'd', date: '2027-01-06', title: 'Folga', type: 'debit', minutes: 480, status: 'planned' }
  ], today);
  assert.equal(inTime.remainingMap.get('a'), 0);
  assert.equal(alertFor(inTime), null);

  // Horas vencidas ficam no saldo até a folga ser tirada, e são as primeiras a sair
  const expired = { id: 'old', date: '2026-01-01', title: 'Feriado', type: 'credit', minutes: 487, status: 'realized', expiry: '2026-03-01' };
  const valid = { id: 'new', date: '2026-10-01', title: 'Feriado', type: 'credit', minutes: 480, status: 'realized', expiry: '2027-10-31' };
  const leave = (minutes, status = 'realized', date = today) => ({ id: `l-${status}`, date, title: 'Folga', type: 'debit', minutes, status });
  const stateOf = (...items) => {
    const { remainingMap, summary } = computeChronologicalAndFIFO([expired, valid, ...items], today);
    return [summary.realizedMinutes, remainingMap.get('old'), remainingMap.get('new')];
  };
  assert.deepEqual(stateOf(), [967, 487, 480]);
  assert.deepEqual(stateOf(leave(240)), [727, 247, 480]);
  assert.deepEqual(stateOf(leave(720)), [247, 0, 247]);
  assert.deepEqual(stateOf(leave(967)), [0, 0, 0]);

  // Folga só prevista não encerra as vencidas nem consome as válidas no lugar delas
  assert.deepEqual(stateOf(leave(480, 'planned', '2027-02-01')), [967, 487, 480]);
  // Ao ser realizada, sai das vencidas
  assert.deepEqual(stateOf(leave(480, 'realized', '2027-02-01')), [487, 7, 480]);

  // Baixa por vencimento encerra o crédito vencido sem consumir o válido
  assert.deepEqual(
    stateOf({ id: 'w', date: today, title: 'Baixa por vencimento — Feriado', category: 'adjustment', type: 'debit', minutes: 487, status: 'realized' }),
    [480, 0, 480]
  );

  // Entradas − folgas tiradas fecha com o saldo atual, mesmo com folga prevista
  const { summary: split } = computeChronologicalAndFIFO([expired, valid, leave(240), leave(480, 'planned', '2027-02-01')], today);
  assert.equal(split.realizedCreditsMinutes - split.realizedDebitsMinutes, split.realizedMinutes);
  assert.deepEqual([split.realizedDebitsMinutes, split.debitsMinutes - split.realizedDebitsMinutes], [240, 480]);

  // Virada de ciclo: compacta só o realizado e leva o previsto intacto (item 15, aprovado pelo dono).
  // Antes a folga prevista era descontada e sumia; por isso a soma agora leva o sinal de cada lançamento.
  const carry = computeCycleCarryOver([
    expiring,
    { ...valid, minutes: 300 },
    { id: 'd', date: '2027-12-01', title: 'Folga', type: 'debit', minutes: 200, status: 'planned' }
  ], {}, { closingDate: today });
  assert.equal(computeChronologicalAndFIFO(carry.nextEntries, today).summary.realizedMinutes, 780);
  assert.equal(computeChronologicalAndFIFO(carry.nextEntries, today).summary.projectedMinutes, 580);
  assert.ok(carry.nextEntries.some((e) => e.id === 'd' && e.status === 'planned' && e.minutes === 200));
});

test('virada de ciclo mantém previstos, saldo atual e projetado, e não duplica entre aparelhos', () => {
  const today = '2026-12-26';
  const list = [
    { id: 'c1', date: '2026-08-01', type: 'credit', minutes: 960, status: 'realized', title: 'Plantão', expiry: '2027-01-28' },
    { id: 'p1', date: '2027-01-15', type: 'debit', minutes: 480, status: 'planned', title: 'Folga combinada' },
    { id: 'p2', date: '2027-01-20', type: 'credit', minutes: 120, status: 'planned', title: 'Plantão previsto', expiry: '2027-07-19' }
  ];
  const balance = (entries) => {
    const { summary } = computeChronologicalAndFIFO(entries, today);
    return [summary.realizedMinutes, summary.projectedMinutes];
  };
  for (const source of [list, [{ id: 'n', date: '2026-12-01', type: 'debit', minutes: 60, status: 'realized', title: 'Saída' }, list[1]]]) {
    const carry = computeCycleCarryOver(source, {}, { closingDate: today });
    assert.deepEqual(balance(carry.nextEntries), balance(source));
    for (const item of source.filter((e) => e.status === 'planned')) {
      assert.deepEqual(carry.nextEntries.find((e) => e.id === item.id), item);
      assert.ok(!carry.removedIds.includes(item.id));
      assert.ok(!carry.newEntries.some((e) => e.id === item.id));
    }
    assert.ok(carry.archivedCycle.entries.every((e) => e.status === 'realized'));
    // Mesmo conteúdo em outro aparelho: mesmos identificadores, então nada é somado duas vezes
    const other = computeCycleCarryOver(source, {}, { closingDate: today });
    assert.deepEqual(other.newEntries.map((e) => e.id), carry.newEntries.map((e) => e.id));
    assert.equal(other.archivedCycle.id, carry.archivedCycle.id);
    assert.equal(mergeArchivedCycles([carry.archivedCycle], [other.archivedCycle]).length, 1);
  }
  const zero = computeCycleCarryOver(list, {}, { mode: 'zero', closingDate: today });
  assert.deepEqual(zero.nextEntries.map((e) => e.id), ['p1', 'p2']);
  assert.deepEqual(zero.removedIds, ['c1']);
  assert.ok(computeCycleCarryOver(list, {}, { closingDate: today }).newEntries.every((e) => isValidUUID(e.id)));
});

test('commitCycleRollover só exclui os lançamentos antigos depois de gravar o novo ciclo', async () => {
  const run = async (failAt) => {
    const calls = [];
    const step = (name) => async () => {
      calls.push(name);
      if (name === failAt) throw new Error('internal error');
      return name;
    };
    const outcome = await commitCycleRollover({
      saveCycles: step('cycles'),
      insertNext: step('insert'),
      deletePrevious: step('delete')
    }).catch((err) => err);
    return { calls, outcome };
  };

  const ok = await run(null);
  assert.deepEqual(ok.calls, ['cycles', 'insert', 'delete']);
  assert.deepEqual(ok.outcome, { cycleResult: 'cycles', deletesPending: false });

  const cyclesFail = await run('cycles');
  assert.deepEqual(cyclesFail.calls, ['cycles']);
  assert.ok(cyclesFail.outcome instanceof Error);

  const insertFail = await run('insert');
  assert.deepEqual(insertFail.calls, ['cycles', 'insert']);
  assert.ok(insertFail.outcome instanceof Error);

  assert.equal((await run('delete')).outcome.deletesPending, true);
});

test('drainSyncQueue respeita alterações feitas durante o envio e nunca descarta o que falhou', async () => {
  const upsert = (id, title) => ({ kind: 'upsert', entry: { id, title }, ts: 1 });
  const storageWith = (ops) => {
    const storage = createMemoryStorage();
    saveSyncQueue('u1', ops.reduce((queue, op) => enqueueSyncOp(queue, op), []), storage);
    return storage;
  };
  const label = (op) => `${op.kind}:${op.id || ''}:${op.entry?.title || ''}`;

  // Excluir B e editar A enquanto a versão antiga de A está sendo enviada
  let storage = storageWith([upsert('a', 'A antigo'), upsert('b', 'B antigo')]);
  let sent = [];
  let result = await drainSyncQueue({
    userId: 'u1',
    storage,
    send: async (op) => {
      sent.push(label(op));
      if (sent.length === 1) {
        let queue = enqueueSyncOp(loadSyncQueue('u1', storage), { kind: 'delete', id: 'b', ts: 2 });
        queue = enqueueSyncOp(queue, { ...upsert('a', 'A novo'), ts: 2 });
        saveSyncQueue('u1', queue, storage);
      }
    }
  });
  assert.deepEqual(sent, ['upsert:a:A antigo', 'delete:b:', 'upsert:a:A novo']);
  assert.equal(result.error, null);
  assert.equal(loadSyncQueue('u1', storage).length, 0);

  // Recusa do servidor não trava os demais, mas segura as exclusões da virada de ciclo
  storage = storageWith([
    upsert('ruim', 'X'),
    upsert('bom', 'Y'),
    { kind: 'delete', id: 'antigo', guarded: true, ts: 1 },
    { kind: 'delete', id: 'avulso', ts: 1 }
  ]);
  sent = [];
  result = await drainSyncQueue({
    userId: 'u1',
    storage,
    send: async (op) => {
      sent.push(op.id);
      if (op.id === 'ruim') throw new Error('internal error');
    }
  });
  assert.deepEqual(sent, ['ruim', 'bom', 'avulso']);
  assert.equal(result.synced, 2);
  assert.deepEqual(loadSyncQueue('u1', storage).map((op) => op.id), ['ruim', 'antigo']);

  // Queda de rede interrompe e mantém tudo
  storage = storageWith([upsert('a', 'A'), upsert('b', 'B')]);
  sent = [];
  await drainSyncQueue({
    userId: 'u1',
    storage,
    send: async (op) => {
      sent.push(op.id);
      throw new Error('Failed to fetch');
    }
  });
  assert.deepEqual(sent, ['a']);
  assert.equal(loadSyncQueue('u1', storage).length, 2);
});

test('sessão que cai sozinha preserva a fila não enviada; sair por vontade própria limpa tudo', async () => {
  const seed = {
    [`${STORAGE_KEYS.QUEUE_PREFIX}u1`]: '[{"kind":"delete","id":"x","ts":1}]',
    [`${STORAGE_KEYS.CACHE_PREFIX}u1`]: '{"entries":[1]}',
    'sb-projeto-auth-token': '{}'
  };

  const dropped = createMemoryStorage(seed);
  await clearClientUserStorage({ local: dropped, session: null, idb: null, keepPendingSync: true });
  assert.equal(dropped.length, 1);
  assert.equal(countStoredPendingOps(dropped), 1);

  const loggedOut = createMemoryStorage(seed);
  await clearClientUserStorage({ local: loggedOut, session: null, idb: null });
  assert.equal(loggedOut.length, 0);
  assert.equal(countStoredPendingOps(loggedOut), 0);
});

test('Sair da conta preserva o que foi criado sem conta e a troca de conta limpa só a conta anterior', async () => {
  const guest = JSON.stringify({ entries: [{ id: 'g1', minutes: 60 }] });
  const cycles = JSON.stringify([{ id: 'c1' }]);
  const local = createMemoryStorage({
    [STORAGE_KEYS.GUEST_STATE]: guest,
    [STORAGE_KEYS.GUEST_ACTIVE]: '1',
    [`${STORAGE_KEYS.CYCLES_PREFIX}guest`]: cycles,
    [`${STORAGE_KEYS.CACHE_PREFIX}user-a`]: '{}'
  });
  await clearClientUserStorage({ local, session: null, idb: null });
  assert.equal(local.getItem(STORAGE_KEYS.GUEST_STATE), guest);
  assert.equal(local.getItem(`${STORAGE_KEYS.CYCLES_PREFIX}guest`), cycles);
  assert.equal(local.length, 2);

  const shared = createMemoryStorage({
    [STORAGE_KEYS.GUEST_STATE]: guest,
    [`${STORAGE_KEYS.CACHE_PREFIX}user-a`]: '{}',
    [`${STORAGE_KEYS.CYCLES_PREFIX}user-a`]: cycles,
    [`${STORAGE_KEYS.CACHE_PREFIX}user-b`]: '{}',
    [`${STORAGE_KEYS.CACHE_PREFIX}user-c`]: '{}',
    [`${STORAGE_KEYS.QUEUE_PREFIX}user-c`]: '[{"type":"delete","id":"x"}]'
  });
  assert.equal(removeOtherAccountsData('user-b', shared), 1);
  assert.equal(shared.getItem(`${STORAGE_KEYS.CACHE_PREFIX}user-a`), null);
  assert.equal(shared.getItem(`${STORAGE_KEYS.CYCLES_PREFIX}user-a`), cycles); // pode ser a única cópia
  assert.equal(shared.getItem(`${STORAGE_KEYS.CACHE_PREFIX}user-b`), '{}');
  assert.equal(shared.getItem(`${STORAGE_KEYS.CACHE_PREFIX}user-c`), '{}'); // tem envio pendente
  assert.equal(shared.getItem(STORAGE_KEYS.GUEST_STATE), guest);
});

test('Baixa encerra o crédito escolhido e folga já tirada não gasta ganho previsto', () => {
  const credit = (id, date, expiry, extra = {}) => ({ id, type: 'credit', date, title: id, minutes: 240, status: 'realized', expiry, ...extra });
  const old = credit('Velha', '2026-05-01', '2026-10-28');
  const soon = credit('Nova', '2026-07-20', '2027-01-15', { minutes: 480 });
  const writeOff = {
    id: 'b', type: 'debit', date: '2026-12-01', minutes: 480, status: 'realized', category: 'adjustment',
    title: 'Baixa por vencimento — Nova', notes: 'Expirou sem uso (ref. 20/07/2026)'
  };
  const afterWriteOff = computeChronologicalAndFIFO([old, soon, writeOff], '2026-12-01');
  assert.equal(afterWriteOff.remainingMap.get('Nova'), 0);
  assert.equal(afterWriteOff.remainingMap.get('Velha'), 240);

  const planned = credit('Plano', '2026-04-01', '2026-09-28', { status: 'planned' });
  const real = credit('Real', '2026-11-01', '2027-04-30');
  const leave = { id: 'f', type: 'debit', date: '2026-12-01', minutes: 240, status: 'realized', title: 'Folga' };
  const afterLeave = computeChronologicalAndFIFO([planned, real, leave], '2026-12-02');
  assert.equal(afterLeave.remainingMap.get('Real'), 0);
  assert.equal(afterLeave.remainingMap.get('Plano'), 240);
});

test('mesclar dados sem conta não descarta lançamentos iguais que a nuvem não tem', () => {
  const e = (id) => ({ id, date: '2026-12-01', type: 'credit', minutes: 60, title: 'Hora extra' });
  assert.deepEqual(mergeGuestWithCloudEntries([], [e('a'), e('b')]).map((x) => x.id), ['a', 'b']);
  assert.deepEqual(mergeGuestWithCloudEntries([e('c')], [e('a'), e('b')]).map((x) => x.id), ['b']);
});

test('Arredondamento do bônus, entrada igual à saída e saldo negativo pequeno', () => {
  assert.equal(applyMultiplierToMinutes(50, 1.13), 57);
  assert.equal(computePunchBalance({ entryTime: '08:00', exitTime: '08:00', breakMinutes: 0 }), null);
  assert.equal(formatDaysFromMinutes(-10, 480), '0,0 dias');
});

test('Página inicial e app informam ícone, nome e manifesto para o atalho na tela de início', () => {
  for (const file of ['../index.html', '../app.html']) {
    const html = fs.readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.match(html, /<link rel="apple-touch-icon" href="\.\/assets\/icons\/icon-192\.png"/);
    assert.match(html, /<meta name="apple-mobile-web-app-title" content="SaldoHoras"/);
    assert.match(html, /<link rel="manifest" href="\.\/manifest\.json"/);
  }
});

test('Item 8: a regra do simulador vale em outra aba e expira em 7 dias', () => {
  const store = new Map();
  const local = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  };
  const antes = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { value: local, configurable: true, writable: true });
  try {
    // Outra aba só compartilha o localStorage
    assert.equal(savePendingRulePreset({ presetKey: 'bancarios', hours: 6, minutes: 0 }), true);
    assert.equal(loadPendingRulePreset()?.unionCode, 'bancarios');
    assert.equal(loadPendingRulePreset()?.hours, 6);
    const salvo = JSON.parse(store.get(STORAGE_KEYS.PENDING_PRESET));
    store.set(STORAGE_KEYS.PENDING_PRESET, JSON.stringify({ ...salvo, savedAt: Date.now() - 8 * 24 * 60 * 60 * 1000 }));
    assert.equal(loadPendingRulePreset(), null);
    assert.equal(store.has(STORAGE_KEYS.PENDING_PRESET), false);
  } finally {
    if (antes) Object.defineProperty(globalThis, 'localStorage', antes);
    else delete globalThis.localStorage;
  }
});

test('lembrete da agenda usa o que resta do crédito e multiplicador aparece com vírgula', () => {
  const credit = { id: 'c1', date: '2099-01-10', title: 'Plantão', type: 'credit', minutes: 600, status: 'realized', category: 'overtime', expiry: '2099-06-10' };
  const [event] = buildCalendarEventsFromEntries([credit], new Map([['c1', 120]]), { dailyMinutes: 480 });
  assert.match(event.summary, /02:00/);
  assert.doesNotMatch(event.summary, /10:00/);
  assert.equal(buildCalendarEventsFromEntries([credit], new Map([['c1', 0]]), {}).length, 0);

  assert.equal(formatMultiplier(1.4), '1,4x');
  assert.equal(formatMultiplier(2), '2,0x');
  assert.equal(formatMultiplier(undefined), '1,0x');
  assert.equal(getHolidayNameForDate('2026-12-25', 'SP'), 'Natal');
  assert.equal(getHolidayNameForDate('2026-12-22', 'SP'), '');
});

test('importar cópia de segurança não conta horas de novo nem desfaz alterações mais novas', () => {
  const credit = (n, minutes = 480) => ({ id: `00000000-0000-4000-8000-00000000000${n}`, date: `2026-07-0${n}`, title: `Extra ${n}`, type: 'credit', minutes, workedMinutes: minutes, multiplier: 1, category: 'overtime', status: 'realized', expiry: '2027-01-05', notes: '' });
  const sum = (list) => list.reduce((acc, e) => acc + (e.type === 'credit' ? e.minutes : -e.minutes), 0);
  const settings = { dailyMinutes: 480 };

  // Cópia feita antes de encerrar o ciclo e importada depois
  for (const mode of ['carry', 'zero']) {
    const before = [credit(1), credit(2)];
    const { archivedCycle, nextEntries } = computeCycleCarryOver(before, settings, { mode, closingDate: '2026-07-31' });
    const { incoming, archivedCount } = selectBackupEntries([...before, credit(3, 60)], nextEntries, [archivedCycle], 'user-a');
    assert.equal(archivedCount, 2);
    assert.equal(sum([...nextEntries, ...incoming]), (mode === 'carry' ? 960 : 0) + 60);
  }
  // A mesma cópia, quando os lançamentos entraram nesta conta vindos de outra
  const adopted = adaptImportedEntries([credit(1)], [], 'user-b');
  const { archivedCycle } = computeCycleCarryOver(adopted, settings, { closingDate: '2026-07-31' });
  assert.equal(selectBackupEntries([credit(1)], [], [archivedCycle], 'user-b').incoming.length, 0);

  // Lançamento alterado depois da cópia fica como está; o que foi excluído volta
  const edited = { ...credit(1, 600), title: 'Corrigido' };
  const back = selectBackupEntries([credit(1, 60), credit(2)], [edited], [], 'user-a').incoming;
  assert.deepEqual(back.map((e) => e.title), ['Extra 2']);
  // Aparelho vazio: volta tudo
  assert.equal(selectBackupEntries([credit(1), credit(2)], [], [], '').incoming.length, 2);
});

test('ciclo encerrado sem conta é oferecido ao entrar na conta', () => {
  assert.equal(computeGuestMigrationPlan({ guestCycles: [{ id: 'c1' }] }).action, 'new_account_prompt');
  assert.equal(computeGuestMigrationPlan({ guestCycles: [{ id: 'c1' }], cloudEntries: [{ id: 'x' }] }).action, 'merge_prompt');
  assert.equal(computeGuestMigrationPlan({}).action, 'silent');
});

test('regra SINDPD-SP: acerto em 4 meses, e o que venceu continua no saldo para folgar depois', async () => {
  const { findUnionByCode, findSectorByCode } = await import('../js/rules-catalog.js');
  const { createDefaultSettings, normalizeSettingsRow } = await import('../js/db.js');
  assert.equal(findUnionByCode('sindpd_sp').expiryDays, 120);
  assert.equal(findSectorByCode('tecnologia').expiryDays, 120);
  assert.equal(createDefaultSettings().expiryDays, 120);
  // Quem já usa o app fica com o prazo que está na conta
  assert.equal(normalizeSettingsRow({ expiry_days: 180, union_code: 'sindpd_sp' }).expiryDays, 180);

  const time = await import('../js/time.js');
  const base = { status: 'realized', notes: '', multiplier: 1 };
  const feriado = { ...base, id: 'f', type: 'credit', category: 'holiday', title: 'Tiradentes', date: '2026-04-21', minutes: 672, workedMinutes: 480, expiry: '2026-08-19', createdAt: '1' };
  const nova = { ...base, id: 'n', type: 'credit', category: 'overtime', title: 'Extra', date: '2026-12-01', minutes: 120, workedMinutes: 120, expiry: '2027-03-31', createdAt: '2' };
  const folga = { ...base, id: 'g', type: 'debit', category: 'leave', title: 'Folga', date: '2026-12-20', minutes: 480, expiry: '', createdAt: '3' };
  assert.equal(time.computeChronologicalAndFIFO([feriado, nova], '2026-12-26').remainingMap.get('f'), 672);
  const depois = time.computeChronologicalAndFIFO([feriado, nova, folga], '2026-12-26').remainingMap;
  assert.equal(depois.get('f'), 192);
  assert.equal(depois.get('n'), 120);
});
