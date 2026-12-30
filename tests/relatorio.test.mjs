import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateExcelXlsxBytes, renderPrintReportSheet } from '../js/export.js';
import { addDaysToISO, formatDateBR, getLocalDateISO } from '../js/config.js';
import { computeChronologicalAndFIFO, getWriteOffTitle } from '../js/time.js';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const today = getLocalDateISO();
const day = (n) => addDaysToISO(today, n);
const settings = { userName: 'Ana Souza', stateUf: 'SP', dailyMinutes: 480, unionMode: 'custom', overtimeMultiplier: 1.5, holidayMultiplier: 2 };
let lastId = 0;
const credit = (n, title, worked, expiry, extra = {}) => ({ id: `e${++lastId}`, date: day(n), title, type: 'credit', category: 'overtime', status: 'realized', workedMinutes: worked, minutes: worked * 1.5, multiplier: 1.5, expiry, notes: '', ...extra });
const debit = (n, title, minutes, extra = {}) => ({ id: `e${++lastId}`, date: day(n), title, type: 'debit', category: 'time_off', status: 'realized', workedMinutes: minutes, minutes, multiplier: 1, expiry: '', notes: '', ...extra });

/** Lê as partes de um .xlsx gravado sem compressão. */
function unzip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  const text = new TextDecoder();
  const parts = {};
  for (let at = 0; view.getUint32(at, true) === 0x04034b50;) {
    const size = view.getUint32(at + 18, true);
    const nameSize = view.getUint16(at + 26, true);
    parts[text.decode(bytes.subarray(at + 30, at + 30 + nameSize))] = text.decode(bytes.subarray(at + 30 + nameSize, at + 30 + nameSize + size));
    at += 30 + nameSize + size;
  }
  return parts;
}

function excel(entries, options = {}, rows = null) {
  const { chrono, remainingMap } = computeChronologicalAndFIFO(entries);
  const parts = unzip(generateExcelXlsxBytes(rows ? rows(chrono) : chrono, remainingMap, settings, { globalChrono: chrono, ...options }));
  const sheet = (n) => parts[`xl/worksheets/sheet${n}.xml`];
  const cell = (n, ref) => {
    const found = sheet(n).match(new RegExp(`<c r="${ref}" s="(\\d+)"(?:/>|([^>]*)>(.*?)</c>)`, 's'));
    if (!found) return null;
    const body = found[3] || '';
    return { style: Number(found[1]), isText: /inlineStr/.test(found[2] || ''), formula: body.match(/<f>(.*?)<\/f>/)?.[1] || '', value: (body.match(/<v>(.*?)<\/v>/) || body.match(/<t[^>]*>(.*?)<\/t>/s))?.[1] ?? '' };
  };
  return { parts, sheet, cell };
}

function print(entries, options = {}, rows = null) {
  const { chrono, remainingMap } = computeChronologicalAndFIFO(entries);
  const el = {};
  renderPrintReportSheet(el, rows ? rows(chrono) : chrono, settings, { globalChrono: chrono, remainingMap, ...options });
  return el.innerHTML;
}

const minutes = (value) => Math.round(Number(value) * 1440);

test('Excel: data é data, hora é hora, e os totais são contas que acompanham o filtro', () => {
  const { cell, sheet, parts } = excel([credit(-30, 'Plantão', 120, day(100)), credit(-20, 'Mudança', 1000, day(110)), debit(-10, 'Folga', 480)]);
  const serial = Date.UTC(...day(-30).split('-').map((v, i) => Number(v) - (i === 1 ? 1 : 0))) / 86400000 + 25569;
  assert.equal(Number(cell(2, 'A2').value), serial);
  assert.equal(cell(2, 'A2').isText, false);
  assert.deepEqual(['E2', 'G2', 'G3', 'H4'].map((ref) => minutes(cell(2, ref).value)), [120, 180, 1500, 480]);
  assert.equal(cell(2, 'H2').value, '', 'o que entrou não aparece em Saiu');
  assert.equal(cell(2, 'E4').value, '', 'folga não entra na soma das horas');
  assert.match(parts['xl/styles.xml'], /formatCode="\[hh\]:mm"/, '25 horas aparecem como 25:00');
  assert.deepEqual(['E5', 'G5', 'H5'].map((ref) => [cell(2, ref).formula, minutes(cell(2, ref).value)]), [['SUBTOTAL(109,E2:E4)', 1120], ['SUBTOTAL(109,G2:G4)', 1680], ['SUBTOTAL(109,H2:H4)', 480]]);
  assert.equal(Number(cell(2, 'I5').value), 20);
  assert.equal(Number(excel([credit(-3, 'Reunião', 40, day(90), { minutes: 53 })]).cell(2, 'I2').value), 53 / 60, 'sem arredondar: a soma de muitas linhas fecha');
  assert.match(sheet(2), /<autoFilter ref="A1:L4"\/>/);
  assert.match(sheet(2), /fitToWidth="1" fitToHeight="0"/);
  assert.match(parts['xl/workbook.xml'], /<sheet name="Resumo"[^>]*\/><sheet name="Extrato"[^>]*\/><sheet name="Horas a vencer"/);
});

test('Excel: abre no saldo, e hora negativa nunca vai como número de hora', () => {
  const { cell, parts } = excel([credit(-30, 'Plantão', 40, day(100)), debit(-10, 'Folga', 540)]);
  assert.deepEqual(['A5', 'B5', 'C5', 'D5'].map((ref) => cell(1, ref).value), ['Saldo atual', '-08:00', '-8', 'Falta 1 dia']);
  assert.equal(cell(2, 'J3').value, '-08:00');
  assert.equal(cell(2, 'J3').isText, true);
  assert.equal(cell(3, 'B2').value, 'Nenhuma hora disponível');
  for (const n of [2, 3]) assert.doesNotMatch(parts[`xl/worksheets/sheet${n}.xml`].replace(/<c r="I\d+".*?<\/c>/g, ''), /<v>-/);
});

test('Excel: texto da pessoa nunca vira conta, e o arquivo continua válido', () => {
  const { cell, parts, sheet } = excel([
    credit(-9, '=SOMA(A1:A9)', 60, day(90), { notes: '+55 11 99999-0000' }),
    credit(-8, '-Plantão', 60, day(90), { notes: '@equipe' }),
    credit(-7, 'Ação & coração 🎉 <b>', 60, day(90), { notes: `linha\u0001 um\nlinha dois ${'x'.repeat(40000)}` })
  ]);
  const xfs = parts['xl/styles.xml'].split('<cellXfs')[1].match(/<xf .*?<\/xf>/g);
  for (const ref of ['B2', 'L2', 'B3', 'L3']) {
    assert.equal(cell(2, ref).isText, true, ref);
    assert.equal(cell(2, ref).formula, '', ref);
    assert.match(xfs[cell(2, ref).style], /quotePrefix="1"/, ref);
  }
  assert.doesNotMatch(xfs[cell(2, 'B4').style], /quotePrefix/);
  assert.equal(cell(2, 'B4').value, 'Ação &amp; coração 🎉 &lt;b&gt;');
  assert.doesNotMatch(sheet(2), /\u0001/);
  assert.ok(cell(2, 'L4').value.length < 32767, 'cabe no limite de uma célula');
  assert.ok([...sheet(2).matchAll(/<row [^>]*ht="(\d+)"/g)].every(([, height]) => Number(height) <= 409));
});

test('Relatório: horas encerradas com as palavras do app, sem mudar o que está guardado', () => {
  assert.equal(getWriteOffTitle('Baixa por vencimento — Plantão'), 'Venceram sem usar: Plantão');
  assert.equal(getWriteOffTitle('Fechamento de ciclo'), 'A empresa pagou');
  const entries = [credit(-200, 'Plantão', 60, day(-20)), debit(-5, 'Baixa por vencimento — Plantão', 90, { category: 'adjustment', notes: `Expirou sem uso (ref. ${formatDateBR(day(-200))})` })];
  const html = print(entries);
  assert.match(html, /Venceram sem usar: Plantão/);
  assert.match(html, new RegExp(`Horas ganhas em ${formatDateBR(day(-200))}`));
  assert.equal(entries[1].title, 'Baixa por vencimento — Plantão');
  const all = html + Object.values(excel(entries).parts).join('');
  assert.doesNotMatch(all, /Baixa por|Expirou|Colaborador|Gestor|Obs\.:|Pela regra|—/);
});

test('Impressão: total uma vez só, papel escolhido e aviso quando a lista não é tudo', () => {
  const entries = [credit(-30, '<img src=x onerror=alert(1)>', 120, day(100)), credit(-20, 'Plantão', 60, day(110)), debit(20, 'Folga', 60, { status: 'planned' })];
  const html = print(entries);
  assert.doesNotMatch(html, /<tfoot|<img/);
  assert.match(html, /&lt;img src=x/);
  assert.equal(html.match(/Total de 3 anotações/g).length, 1);
  assert.match(html, /size: A4 portrait/);
  assert.match(print(entries, { orientation: 'landscape' }), /size: A4 landscape/);
  assert.match(html, /Folga marcada/);
  assert.match(html, /Já usadas conta também 01:00 separadas para folga marcada\./);
  assert.doesNotMatch(html, /nesta lista|Esta lista mostra/);
  const filtered = print(entries, {}, (chrono) => chrono.slice(1, 2));
  assert.match(filtered, /Horas ganhas \(nesta lista\)/);
  assert.match(filtered, /Esta lista mostra 1 de 3 anotações, que somam \+01:30\. O saldo conta todas\./);
  assert.doesNotMatch(print(entries, { includeSignatures: false, includeFifo: false }), /Pela empresa|Horas disponíveis/);
});

test('Relatório: diz o que venceu e o que vence logo; no ciclo encerrado, conta do dia do encerramento', () => {
  const entries = [credit(-300, 'Antiga', 60, day(-100)), credit(-250, 'Seguinte', 60, day(-80))];
  assert.match(print(entries), /03:00 já venceram, mas continuam no saldo\./);
  assert.match(print([credit(-10, 'Nova', 60, day(5))]), /01:30 vencem nos próximos 60 dias\./);

  const closedOn = day(-90);
  const html = print(entries, { closedOn });
  assert.match(html, /Saldo ao encerrar o ciclo/);
  assert.match(html, new RegExp(`${formatDateBR(day(-100))} \\(venceram\\)`));
  assert.match(html, new RegExp(`${formatDateBR(day(-80))} \\(em 10 dias\\)`));
  assert.match(html, new RegExp(`Prazos contados em ${formatDateBR(closedOn)}, dia em que o ciclo foi encerrado\\.`));
  assert.doesNotMatch(html, /continuam no saldo/);
  const { cell } = excel(entries, { closedOn });
  assert.deepEqual(['G1', 'G2', 'G3'].map((ref) => cell(3, ref).value), [`Situação em ${formatDateBR(closedOn)}`, 'Já tinha vencido', 'Faltavam 10 dias']);
  assert.equal(read('js/main.js').match(/closedOn: c\.closedAt/g).length, 2);
});

test('PDF: começa em pé, e Deitado continua na opção', () => {
  const html = read('app.html');
  assert.ok(html.indexOf('<option value="portrait">Em pé') < html.indexOf('<option value="landscape">Deitado'));
  assert.match(read('js/export-modal.js'), /\?\.value \|\| 'portrait'/);
  assert.match(read('js/export.js'), /orientation === 'landscape' \? 'landscape' : 'portrait'/);
});
