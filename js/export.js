import {
  ENTRY_CATEGORIES,
  addDaysToISO,
  escapeHtml,
  escapeXml,
  formatDateBR,
  getLocalDateISO,
  isValidISODate,
  sanitizeCsvCell,
  sanitizePdfText
} from './config.js';
import { getOwnerName } from './messages.js';
import { formatHourWorth, getActiveRuleSummary, getRuleNameForScreen } from './rules-catalog.js';
import {
  computeAnalyticsSummary,
  computeChronologicalAndFIFO,
  formatDaysForScreen as formatDaysFromMinutes,
  formatHHMM,
  getWriteOffTitle,
  isInitialBalanceEntry,
  isWriteOffEntry,
  minutesToDecimalHours
} from './time.js';

/** Situação do prazo no arquivo XML. O texto é fixo: quem lê o arquivo pode depender dele. */
function getExpiryFileLabel(bucket) {
  if (!bucket.expiry || !isValidISODate(bucket.expiry)) return 'Sem vencimento';
  const date = formatDateBR(bucket.expiry);
  if (bucket.remainingMinutes <= 0) return `${date} (Compensado)`;
  const rest = bucket.remainingMinutes < bucket.totalMinutes ? `resta ${formatHHMM(bucket.remainingMinutes)}` : '';
  const { isExpired, daysRemaining } = bucket.badge;
  const when = isExpired ? 'Vencido' : daysRemaining <= 60 ? `${daysRemaining}d` : '';
  const detail = [when, rest].filter(Boolean).join(' • ');
  return detail ? `${date} (${detail})` : date;
}

function triggerDownload(content, mimeType, filename) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  // O Safari ainda lê o arquivo depois do toque (e pergunta antes de baixar): soltar já faz o download falhar
  setTimeout(() => URL.revokeObjectURL(url), 40000);
}

/**
 * Resume totais inteiros de um recorte cronológico.
 */
export function computeExportSummary(rows = []) {
  let realizedMinutes = 0;
  let projectedMinutes = 0;
  let creditsMinutes = 0;
  let debitsMinutes = 0;
  let workedMinutesTotal = 0;
  let bonusMinutes = 0;
  let creditsCount = 0;
  let debitsCount = 0;
  let plannedDebitsMinutes = 0;

  for (const item of rows) {
    const mins = Math.max(0, Math.round(Number(item.minutes) || 0));
    const delta = Number(item.deltaMinutes ?? (item.type === 'credit' ? mins : -mins));
    projectedMinutes += delta;
    if (item.status === 'realized') realizedMinutes += delta;

    if (item.type === 'credit') {
      const worked = Math.max(0, Math.round(Number(item.workedMinutes ?? mins)));
      workedMinutesTotal += worked;
      creditsMinutes += mins;
      bonusMinutes += Math.max(0, mins - worked);
      creditsCount += 1;
    } else {
      debitsMinutes += mins;
      debitsCount += 1;
      if (item.status === 'planned') plannedDebitsMinutes += mins;
    }
  }

  return {
    realizedMinutes,
    projectedMinutes,
    creditsMinutes,
    debitsMinutes,
    workedMinutesTotal,
    bonusMinutes,
    count: rows.length,
    creditsCount,
    debitsCount,
    plannedDebitsMinutes
  };
}

/**
 * Gera código verificador SHA-256 curto (ex.: SH-A1B2C3D4E5F6) para conferência de integridade.
 */
export async function computeIntegrityDigest(rows = [], settings = {}, scopeLabel = 'Extrato completo') {
  const canonical = JSON.stringify({
    scopeLabel,
    user: settings?.userName || '',
    dailyMinutes: Number(settings?.dailyMinutes) || 480,
    rows: rows.map((r) => [r.id || '', r.date, r.type, r.status, r.minutes, r.workedMinutes ?? r.minutes, r.multiplier ?? 1, r.expiry || ''])
  });

  try {
    if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
      const buf = new TextEncoder().encode(canonical);
      const hashBuffer = await crypto.subtle.digest('SHA-256', buf);
      const hex = Array.from(new Uint8Array(hashBuffer))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('')
        .slice(0, 12)
        .toUpperCase();
      return `SH-${hex}`;
    }
  } catch {
    // Fallback determinístico em ambiente sem SubtleCrypto
  }

  let h1 = 2166136261;
  let h2 = 2166136261 ^ 0x9e3779b9;
  for (let i = 0; i < canonical.length; i += 1) {
    const ch = canonical.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 16777619) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i), 2246822519) >>> 0;
  }
  return `SH-${h1.toString(16).padStart(8, '0').toUpperCase()}${h2.toString(16).padStart(4, '0').toUpperCase().slice(0, 4)}`;
}

function formatCleanEntryTitle(item) {
  const rawTitle = String(item?.title || '').trim();
  if (!rawTitle) return '';
  if (item?.category === 'holiday') {
    return rawTitle.replace(/\s*\((?:Plantão\/Feriado|Feriado)\)\s*$/i, '').trim() || rawTitle;
  }
  return rawTitle;
}

function getEntryTypeDisplayLabel(item) {
  if (isInitialBalanceEntry(item)) return 'Saldo inicial';
  if (isWriteOffEntry(item)) return 'Horas encerradas';
  if (item?.category === 'holiday') return 'Feriado trabalhado';
  if (item?.category === 'overtime') return 'Hora extra';
  if (item?.category === 'time_off') return 'Folga';
  if (item?.category === 'adjustment') return 'Ajuste de saldo';
  return 'Outro';
}

function getCleanEntryNotes(item) {
  const note = String(item?.notes || '').trim();
  if (!note) return '';
  if (item?.category === 'holiday' && /^Feriado\s+(Nacional|Estadual|Municipal)$/i.test(note)) {
    return '';
  }
  const cleanTitle = formatCleanEntryTitle(item);
  if (note.toLowerCase() === cleanTitle.toLowerCase()) return '';
  return note;
}

function formatFifoExpiryClean(bucket) {
  if (!bucket?.expiry || !isValidISODate(bucket.expiry)) return 'Sem prazo';
  const brDate = formatDateBR(bucket.expiry);
  if (bucket.badge?.isExpired) return `${brDate} (venceram)`;
  if (typeof bucket.badge?.daysRemaining === 'number' && bucket.badge.daysRemaining <= 60) {
    return `${brDate} (${bucket.badge.daysRemaining === 0 ? 'hoje' : bucket.badge.daysRemaining === 1 ? 'amanhã' : `em ${bucket.badge.daysRemaining} dias`})`;
  }
  return brDate;
}

/* ==================== RELATÓRIO: o que PDF, Excel e impressão têm em comum ==================== */

const countLabel = (n) => `${n} ${n === 1 ? 'anotação' : 'anotações'}`;

/** O título guardado não muda; no arquivo vai o mesmo nome que a lista do app mostra. */
function getReportTitle(item) {
  return isWriteOffEntry(item) ? getWriteOffTitle(item.title) : formatCleanEntryTitle(item);
}

function getReportNote(item) {
  const note = getCleanEntryNotes(item);
  return isWriteOffEntry(item)
    ? note.replace(/^(?:Expirou sem uso|Pago no fechamento) \(ref\. (\d{2}\/\d{2}\/\d{4})\)$/, 'Horas ganhas em $1')
    : note;
}

function getReportType(item) {
  const base = getEntryTypeDisplayLabel(item);
  if (item.status !== 'planned') return base;
  return item.type === 'debit' ? `${base} marcada` : `${base} (para depois)`;
}

/** Quanto vale 1 hora. Folga, horas encerradas e saldo inicial não têm. */
function getHourWorthLabel(item) {
  return item.type === 'debit' || isInitialBalanceEntry(item) ? '' : formatHourWorth(item.multiplier);
}

/** "Dá 2 dias de folga" ou, com saldo negativo, "Falta 1 dia" (como no Início). */
function getBalanceInDays(minutes, dailyMinutes) {
  const days = formatDaysFromMinutes(Math.abs(minutes), dailyMinutes);
  if (minutes < 0) return `${days === '1 dia' ? 'Falta' : 'Faltam'} ${days}`;
  return `Dá ${days} de folga`;
}

/** Nome do arquivo sem acento nem símbolo, que alguns aparelhos trocam por outra coisa. */
function getReportFilename(name, extension) {
  const slug = String(name).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  return `${['SaldoHoras', slug, getLocalDateISO()].filter(Boolean).join('_')}.${extension}`;
}

/**
 * Junta números e textos do relatório. `closedOn` é o dia em que o ciclo foi encerrado:
 * nele, os prazos contam daquele dia, e não de hoje.
 */
function buildReport(chronoEntries, settings, options = {}) {
  const withDelta = (list) => list.map((i) => ({ ...i, deltaMinutes: i.deltaMinutes ?? (i.type === 'credit' ? i.minutes : -i.minutes) }));
  const rows = withDelta(chronoEntries);
  const globalRows = Array.isArray(options.globalChrono) ? withDelta(options.globalChrono) : rows;
  const listed = computeExportSummary(rows);
  const total = computeExportSummary(globalRows);
  const { dailyMinutes } = settings;
  const closedOn = isValidISODate(options.closedOn) ? options.closedOn : '';
  const analytics = computeAnalyticsSummary(globalRows, options.remainingMap, dailyMinutes, closedOn || getLocalDateISO());
  const name = getOwnerName(settings) || options.userEmail || '';
  const isFiltered = globalRows.length !== rows.length;
  const inList = isFiltered ? ' (nesta lista)' : '';

  // Folga marcada também aparece em "Já usadas": diz quanto é
  const doneMap = computeChronologicalAndFIFO(globalRows.filter((i) => i.status !== 'planned')).remainingMap;
  const reservedMinutes = analytics.openBuckets.reduce((sum, b) => sum + Math.max(0, (doneMap.get(b.id) ?? b.totalMinutes) - b.remainingMinutes), 0);

  const lines = [
    {
      label: `Horas ganhas${inList}`,
      minutes: listed.creditsMinutes,
      value: formatHHMM(listed.creditsMinutes, true),
      detail: listed.bonusMinutes > 0 ? `+${formatHHMM(listed.bonusMinutes)} a mais pela regra` : countLabel(listed.creditsCount)
    },
    {
      label: `Folgas e horas encerradas${inList}`,
      minutes: -listed.debitsMinutes,
      value: formatHHMM(-listed.debitsMinutes),
      detail: listed.plannedDebitsMinutes > 0 ? `${formatHHMM(listed.plannedDebitsMinutes)} ainda marcadas` : countLabel(listed.debitsCount)
    }
  ];
  if (total.realizedMinutes !== total.projectedMinutes) {
    lines.push({
      label: 'Saldo contando o que está marcado',
      minutes: total.projectedMinutes,
      value: formatHHMM(total.projectedMinutes, true),
      detail: formatDaysFromMinutes(total.projectedMinutes, dailyMinutes)
    });
  }

  const deadlines = closedOn ? [] : [
    analytics.expiredMinutes > 0 && `${formatHHMM(analytics.expiredMinutes)} já venceram, mas continuam no saldo.`,
    analytics.expiringSoonMinutes > 0 && `${formatHHMM(analytics.expiringSoonMinutes)} vencem nos próximos 60 dias.`
  ].filter(Boolean);

  return {
    rows,
    listed,
    analytics,
    closedOn,
    name,
    lines,
    heading: name ? `Banco de horas de ${name}` : 'Meu banco de horas',
    scopeLine: `O que entra: ${options.scopeLabel || 'Tudo'}`,
    ruleText: `${getRuleNameForScreen(settings)} (${settings.stateUf || 'SP'})`,
    dailyText: formatHHMM(dailyMinutes || 480),
    balance: {
      label: closedOn ? 'Saldo ao encerrar o ciclo' : isFiltered ? 'Saldo atual (todas as anotações)' : 'Saldo atual',
      minutes: total.realizedMinutes,
      value: formatHHMM(total.realizedMinutes, true),
      days: getBalanceInDays(total.realizedMinutes, dailyMinutes)
    },
    deadlineText: deadlines.join(' '),
    filterText: isFiltered
      ? `Esta lista mostra ${rows.length} de ${countLabel(globalRows.length)}, que somam ${formatHHMM(listed.projectedMinutes, true)}. O saldo conta todas.`
      : '',
    openText: [
      'A folga desconta primeiro das horas que vencem antes.',
      reservedMinutes > 0 && `Já usadas conta também ${formatHHMM(reservedMinutes)} separadas para folga marcada.`,
      closedOn && `Prazos contados em ${formatDateBR(closedOn)}, dia em que o ciclo foi encerrado.`
    ].filter(Boolean).join(' '),
    openInitialMinutes: analytics.openBuckets.reduce((sum, b) => sum + b.totalMinutes, 0),
    openUsedMinutes: analytics.openBuckets.reduce((sum, b) => sum + b.usedMinutes, 0),
    lastRunningMinutes: rows[rows.length - 1]?.runningMinutes ?? listed.projectedMinutes,
    footerText: `Anotação pessoal, feita no SaldoHoras${options.integrityCode ? `   |   Código desta cópia: ${options.integrityCode}` : ''}`,
    signatures: [name || 'Quem anotou', 'Pela empresa']
  };
}

const OPEN_HOURS_TITLE = 'Horas disponíveis para folga (as que vencem primeiro)';

export function generateCsvContent(chronoEntries, options = {}) {
  if (!Array.isArray(chronoEntries) || chronoEntries.length === 0) {
    throw new Error('Nada anotado nesse período para baixar');
  }

  const includeSummary = options.includeSummary !== false;
  const headers = [
    'Data',
    'Descrição',
    'Categoria',
    'Tipo',
    'Status',
    'Horas trabalhadas (HH:MM)',
    'Regra',
    'Impacto (HH:MM)',
    'Impacto decimal (h)',
    'Saldo acumulado (HH:MM)',
    'Vencimento',
    'Observações'
  ];

  const rows = chronoEntries.map((i) => {
    const isCredit = i.type === 'credit';
    return [
      formatDateBR(i.date),
      sanitizeCsvCell(formatCleanEntryTitle(i)),
      sanitizeCsvCell(getEntryTypeDisplayLabel(i)),
      isCredit ? 'Crédito' : 'Débito',
      i.status === 'realized' ? 'Realizado' : 'Previsto',
      formatHHMM(i.workedMinutes ?? i.minutes, false),
      isCredit ? String(i.multiplier ?? 1).replace('.', ',') : '-',
      formatHHMM(i.deltaMinutes, true),
      String(isCredit ? minutesToDecimalHours(i.minutes) : -minutesToDecimalHours(i.minutes)).replace('.', ','),
      formatHHMM(i.runningMinutes, true),
      isCredit && i.expiry ? formatDateBR(i.expiry) : '',
      sanitizeCsvCell(i.notes || '')
    ];
  });

  if (includeSummary) {
    const sum = computeExportSummary(chronoEntries);
    const lastRunning = chronoEntries[chronoEntries.length - 1]?.runningMinutes ?? sum.projectedMinutes;
    const balanceNote = sum.realizedMinutes === sum.projectedMinutes
      ? `Saldo: ${formatHHMM(sum.realizedMinutes, true)}`
      : `Realizado: ${formatHHMM(sum.realizedMinutes, true)} | Projetado: ${formatHHMM(sum.projectedMinutes, true)}`;
    rows.push([
      'TOTAL GERAL',
      sanitizeCsvCell(`${sum.count} ${sum.count === 1 ? 'anotação' : 'anotações'}`),
      'Resumo',
      '-',
      '-',
      formatHHMM(sum.workedMinutesTotal, false),
      '-',
      formatHHMM(sum.projectedMinutes, true),
      String(minutesToDecimalHours(sum.projectedMinutes)).replace('.', ','),
      formatHHMM(lastRunning, true),
      '',
      sanitizeCsvCell(balanceNote)
    ]);
  }

  return '\uFEFF' + [headers.join(';'), ...rows.map((r) => r.join(';'))].join('\n');
}

export function exportCSV(chronoEntries, options = {}) {
  const csv = generateCsvContent(chronoEntries, options);
  triggerDownload(csv, 'text/csv;charset=utf-8;', `saldohoras-extrato-${getLocalDateISO()}.csv`);
}

function normalizePdfOptions(userEmailOrOptions, legacyScopeLabel) {
  if (typeof userEmailOrOptions === 'object' && userEmailOrOptions !== null) {
    return {
      userEmail: userEmailOrOptions.userEmail || '',
      scopeLabel: userEmailOrOptions.scopeLabel || 'Tudo',
      globalChrono: Array.isArray(userEmailOrOptions.globalChrono) ? userEmailOrOptions.globalChrono : null,
      remainingMap: userEmailOrOptions.remainingMap instanceof Map ? userEmailOrOptions.remainingMap : new Map(),
      includeFifo: userEmailOrOptions.includeFifo !== false,
      includeSignatures: userEmailOrOptions.includeSignatures !== false,
      orientation: userEmailOrOptions.orientation === 'landscape' ? 'landscape' : 'portrait',
      closedOn: userEmailOrOptions.closedOn || '',
      integrityCode: userEmailOrOptions.integrityCode || ''
    };
  }
  return {
    userEmail: userEmailOrOptions || '',
    scopeLabel: legacyScopeLabel || 'Tudo',
    globalChrono: null,
    remainingMap: new Map(),
    includeFifo: true,
    includeSignatures: true,
    orientation: 'portrait',
    closedOn: '',
    integrityCode: ''
  };
}

const PDF_PLAIN_LETTERS = { Ł: 'L', ł: 'l', Đ: 'D', đ: 'd', ı: 'i', Œ: 'OE', œ: 'oe' };

/** A letra do PDF só tem os sinais do português; um sinal de fora embaralharia o texto inteiro. */
function pdfText(str) {
  return sanitizePdfText(String(str ?? '').normalize('NFC'))
    .replace(/[^\u0020-\u007e\u00a0-\u00ff\u20ac]/gu, (ch) => PDF_PLAIN_LETTERS[ch] ?? ch.normalize('NFD').replace(/[^\u0020-\u007e]/g, ''))
    .replace(/ {2,}/g, ' ')
    .trim();
}

const PDF_INK = [15, 23, 42];
const PDF_SOFT = [71, 85, 105];
const PDF_LINE = [203, 213, 225];
const PDF_INDIGO = [79, 70, 229];
const PDF_MARGIN = 12;
const PDF_TOP = 15; // folhas de continuação
const PDF_BOTTOM = 14;
const PDF_SIGNATURE_H = 27;
const PDF_TAIL_ROWS = 4; // linhas que acompanham as assinaturas quando elas não cabem na folha

/** Escreve um texto e devolve quantas linhas ocupou. */
function pdfWrite(doc, text, x, y, size, { bold = false, color = PDF_INK, align = 'left', maxWidth = 0, lineH = 4.2 } = {}) {
  doc.setFont('helvetica', bold ? 'bold' : 'normal');
  doc.setFontSize(size);
  doc.setTextColor(...color);
  const lines = maxWidth ? doc.splitTextToSize(text, maxWidth) : [text];
  lines.forEach((line, i) => doc.text(line, x, y + i * lineH, { align }));
  return lines.length;
}

/**
 * Desenha uma tabela a partir de `startY`. Com `keepTail`, as últimas linhas e o total vão juntos
 * para uma folha nova, para as assinaturas nunca ficarem sozinhas.
 */
function drawPdfTable(doc, { startY, head, body, foot, columnStyles, rightColumns, boldCell, notes, keepTail }) {
  const pad = 1.65;
  const fontSize = 9;
  const lineH = 3.65;
  const lineWidth = { top: 0, right: 0, bottom: 0.2, left: 0 };
  let descLines = { lines: [], titleCount: 0 };

  const draw = (from, to, y, withFoot) => doc.autoTable({
    startY: y,
    margin: { left: PDF_MARGIN, right: PDF_MARGIN, top: PDF_TOP, bottom: PDF_BOTTOM },
    head: [head],
    body: body.slice(from, to),
    foot: withFoot ? [foot] : [],
    showFoot: 'lastPage',
    theme: 'plain',
    rowPageBreak: 'avoid',
    styles: { font: 'helvetica', fontSize, textColor: PDF_INK, cellPadding: { top: pad, bottom: pad, left: 1.5, right: 1.5 }, lineColor: PDF_LINE, lineWidth, valign: 'top' },
    headStyles: { fontStyle: 'bold', lineColor: PDF_INK, lineWidth: { ...lineWidth, bottom: 0.5 }, valign: 'bottom' },
    footStyles: { fontStyle: 'bold', lineColor: PDF_INK, lineWidth: { ...lineWidth, top: 0.5, bottom: 0 } },
    columnStyles,
    didParseCell({ section, row, column, cell }) {
      if (section !== 'body' && rightColumns.includes(column.index)) cell.styles.halign = 'right';
      if (section === 'body' && boldCell(row.index + from, column.index)) cell.styles.fontStyle = 'bold';
      if (section === 'head' && columnStyles[column.index]?.cellPadding) cell.styles.cellPadding = columnStyles[column.index].cellPadding;
    },
    // A observação vai embaixo da descrição, menor e mais clara: a tabela não mistura letras na mesma célula
    willDrawCell({ section, row, column, cell }) {
      if (section !== 'body' || column.index !== 1) return;
      const note = notes?.[row.index + from];
      const title = body[row.index + from][1].split('\n')[0];
      descLines = { lines: cell.text, titleCount: note ? doc.splitTextToSize(title, cell.width - 3).length : cell.text.length };
      cell.text = [];
    },
    didDrawCell({ section, column, cell }) {
      if (section !== 'body' || column.index !== 1) return;
      descLines.lines.forEach((line, i) => {
        const isNote = i >= descLines.titleCount;
        pdfWrite(doc, line, cell.x + 1.5, cell.y + pad + 2.75 + i * lineH, isNote ? 8.5 : fontSize, { color: isNote ? PDF_SOFT : PDF_INK });
      });
    }
  });

  const cut = keepTail ? body.length - PDF_TAIL_ROWS : 0;
  if (cut > 0) {
    draw(0, cut, startY, false);
    doc.addPage();
    draw(cut, body.length, PDF_TOP, true);
  } else {
    draw(0, body.length, startY, true);
  }
  return doc.lastAutoTable.finalY;
}

/** Monta o PDF. Devolve null se as assinaturas ficariam sozinhas na última folha. */
function drawPdfReport(report, opts, keepTail) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: opts.orientation, unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const width = pageW - PDF_MARGIN * 2;
  const right = pageW - PDF_MARGIN;
  const heading = pdfText(report.heading);
  const { analytics, balance, lines, listed, rows } = report;
  const buckets = opts.includeFifo ? analytics.openBuckets : [];

  doc.setProperties({ title: heading, subject: 'Anotação pessoal de banco de horas', creator: 'SaldoHoras' });
  doc.setLanguage('pt-BR');
  doc.setFillColor(...PDF_INDIGO);
  doc.rect(0, 0, pageW, 2, 'F');

  // Alto da folha
  let y = 13;
  y += (pdfWrite(doc, heading, PDF_MARGIN, y, 17, { bold: true, maxWidth: width, lineH: 7 }) - 1) * 7 + 6;
  for (const text of [
    `${pdfText(report.scopeLine)}   |   Feito em ${formatDateBR(getLocalDateISO())}`,
    `Horas por dia: ${report.dailyText}   |   Regra: ${pdfText(report.ruleText)}`
  ]) {
    y += pdfWrite(doc, text, PDF_MARGIN, y, 9.5, { color: PDF_SOFT, maxWidth: width }) * 4.3;
  }
  y += 0.5;

  // Saldo grande à esquerda; o resto em linhas à direita
  const boxW = 62;
  const boxH = 31;
  doc.setDrawColor(...PDF_INDIGO);
  doc.setLineWidth(0.6);
  doc.roundedRect(PDF_MARGIN, y, boxW, boxH, 2, 2, 'S');
  pdfWrite(doc, balance.label, PDF_MARGIN + 4, y + 7, 10, { bold: true, color: PDF_SOFT });
  pdfWrite(doc, balance.value, PDF_MARGIN + 4, y + 19, balance.value.length > 7 ? 25 : 29, { bold: true });
  pdfWrite(doc, balance.days, PDF_MARGIN + 4, y + 26, 10.5);
  const lineX = PDF_MARGIN + boxW + 6;
  const step = boxH / lines.length;
  lines.forEach((line, i) => {
    const top = y + step * i;
    const middle = top + step / 2;
    if (i > 0) {
      doc.setDrawColor(...PDF_LINE);
      doc.setLineWidth(0.25);
      doc.line(lineX, top, right, top);
    }
    pdfWrite(doc, line.label, lineX, middle - 0.3, 10);
    pdfWrite(doc, line.detail, lineX, middle + 3.9, 8.5, { color: PDF_SOFT });
    pdfWrite(doc, line.value, right, middle + 1.4, 13, { bold: true, align: 'right' });
  });
  y += boxH + 6;
  if (report.deadlineText) {
    pdfWrite(doc, report.deadlineText, PDF_MARGIN, y, 10, { bold: true });
    y += 5.5;
  }
  if (report.filterText) {
    y += pdfWrite(doc, report.filterText, PDF_MARGIN, y, 9, { color: PDF_SOFT, maxWidth: width }) * 4.2 + 1;
  }

  // Anotações
  const notes = rows.map((i) => pdfText(getReportNote(i)));
  y = drawPdfTable(doc, {
    startY: y - 1,
    head: ['Data', 'Descrição', 'Tipo', 'Horas', '1 hora vale', 'Entra ou sai', 'Saldo no dia'],
    body: rows.map((i, idx) => [
      formatDateBR(i.date),
      [pdfText(getReportTitle(i)) || getReportType(i), notes[idx]].filter(Boolean).join('\n'),
      getReportType(i),
      i.type === 'credit' ? formatHHMM(i.workedMinutes ?? i.minutes) : '',
      getHourWorthLabel(i),
      formatHHMM(i.deltaMinutes, true),
      formatHHMM(i.runningMinutes, true)
    ]),
    foot: [
      { content: `Total de ${countLabel(rows.length)}`, colSpan: 3 },
      formatHHMM(listed.workedMinutesTotal),
      '',
      formatHHMM(listed.projectedMinutes, true),
      formatHHMM(report.lastRunningMinutes, true)
    ],
    columnStyles: {
      0: { cellWidth: 21 },
      2: { cellWidth: opts.orientation === 'landscape' ? 42 : 31 },
      3: { halign: 'right', cellWidth: 15 },
      4: { halign: 'right', cellWidth: 17 },
      5: { halign: 'right', fontStyle: 'bold', cellWidth: 19 },
      6: { halign: 'right', cellWidth: 20 }
    },
    rightColumns: [3, 4, 5, 6],
    boldCell: (row, column) => column === 2 && rows[row].status === 'planned',
    notes,
    keepTail: keepTail && !buckets.length
  });

  // Horas em aberto, na ordem do prazo
  if (buckets.length) {
    const needed = 13 + (buckets.length + 2) * 7.2 + (opts.includeSignatures ? PDF_SIGNATURE_H : 0);
    const free = pageH - PDF_BOTTOM - y - 8;
    const isShort = buckets.length <= 12;
    if (free < 45 || (isShort && needed > free) || (keepTail && buckets.length <= PDF_TAIL_ROWS)) {
      doc.addPage();
      y = 9;
    }
    y += 9;
    pdfWrite(doc, OPEN_HOURS_TITLE, PDF_MARGIN, y, 12, { bold: true });
    y += 5;
    y += pdfWrite(doc, report.openText, PDF_MARGIN, y, 9, { color: PDF_SOFT, maxWidth: width }) * 4.2 - 2;
    const lastPadding = { top: 1.65, bottom: 1.65, left: 5, right: 0 };
    y = drawPdfTable(doc, {
      startY: y,
      head: ['Data', 'Descrição', 'Ganhas', 'Já usadas', 'Restam', 'Vence em'],
      body: buckets.map((b) => [
        formatDateBR(b.date),
        pdfText(getReportTitle(b)) || 'Horas ganhas',
        formatHHMM(b.totalMinutes),
        formatHHMM(b.usedMinutes),
        formatHHMM(b.remainingMinutes),
        formatFifoExpiryClean(b)
      ]),
      foot: [
        { content: `Total de ${countLabel(buckets.length)}`, colSpan: 2 },
        formatHHMM(report.openInitialMinutes),
        formatHHMM(report.openUsedMinutes),
        formatHHMM(analytics.openRemainingMinutes),
        ''
      ],
      columnStyles: {
        0: { cellWidth: 21 },
        2: { halign: 'right', cellWidth: 17 },
        3: { halign: 'right', cellWidth: 19 },
        4: { halign: 'right', fontStyle: 'bold', cellWidth: 17 },
        5: { cellWidth: 44, cellPadding: lastPadding }
      },
      rightColumns: [2, 3, 4],
      boldCell: (row, column) => column === 5 && buckets[row].badge.isAlert,
      keepTail
    });
  }

  if (opts.includeSignatures) {
    if (y + PDF_SIGNATURE_H > pageH - PDF_BOTTOM) {
      if (!keepTail) return null;
      doc.addPage();
      y = PDF_TOP;
    }
    const lineY = Math.min(Math.max(y + 17, pageH - 60), pageH - 22);
    const lineW = (width - 16) / 2;
    doc.setDrawColor(...PDF_SOFT);
    doc.setLineWidth(0.3);
    report.signatures.forEach((label, i) => {
      const x = PDF_MARGIN + i * (lineW + 16);
      doc.line(x, lineY, x + lineW, lineY);
      pdfWrite(doc, pdfText(label), x + lineW / 2, lineY + 4.6, 9.5, { align: 'center', maxWidth: lineW });
    });
  }

  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    if (p > 1) pdfWrite(doc, doc.splitTextToSize(heading, width)[0], PDF_MARGIN, 9, 9, { color: PDF_SOFT });
    pdfWrite(doc, report.footerText, PDF_MARGIN, pageH - 7, 8.5, { color: PDF_SOFT });
    pdfWrite(doc, `Página ${p} de ${totalPages}`, right, pageH - 7, 8.5, { color: PDF_SOFT, align: 'right' });
  }
  return doc;
}

export function exportPDF(chronoEntries, settings, userEmailOrOptions = '', legacyScopeLabel = 'Tudo') {
  if (!Array.isArray(chronoEntries) || chronoEntries.length === 0) {
    throw new Error('Nada anotado nesse período para baixar');
  }
  if (!window.jspdf?.jsPDF) {
    const err = new Error('O PDF precisa de internet na primeira vez');
    err.code = 'JSPDF_UNAVAILABLE';
    throw err;
  }

  const opts = normalizePdfOptions(userEmailOrOptions, legacyScopeLabel);
  const report = buildReport(chronoEntries, settings, opts);
  const doc = drawPdfReport(report, opts, false) || drawPdfReport(report, opts, true);
  doc.save(getReportFilename(report.name, 'pdf'));
}

/**
 * Gera XML estruturado padronizado (<bancoHoras versao="1.0">) compatível com sistemas RH/ERP.
 */
export function generateStructuredXml(rows, remainingMap = new Map(), settings = {}, options = {}) {
  const todayIso = getLocalDateISO();
  const generatedAt = options.generatedAt || new Date().toISOString();
  const scopeLabel = options.scopeLabel || 'Extrato completo';
  const globalRows = Array.isArray(options.globalChrono) ? options.globalChrono : rows;
  const recorteSummary = computeExportSummary(rows);
  const globalSummary = computeExportSummary(globalRows);
  const analytics = computeAnalyticsSummary(globalRows, remainingMap, settings.dailyMinutes, todayIso);
  const integrityAttr = options.integrityCode ? ` codigoVerificacao="${escapeXml(options.integrityCode)}"` : '';

  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<bancoHoras versao="1.0" aplicacao="SaldoHoras" geradoEm="${escapeXml(generatedAt)}"${integrityAttr}>`,
    '  <metadados>',
    `    <escopo>${escapeXml(scopeLabel)}</escopo>`,
    `    <registrosRecorte>${rows.length}</registrosRecorte>`,
    `    <registrosTotaisConta>${globalRows.length}</registrosTotaisConta>`,
    '  </metadados>',
    '  <colaborador>',
    `    <nome>${escapeXml(getOwnerName(settings) || options.userEmail || 'Colaborador')}</nome>`,
    `    <email>${escapeXml(options.userEmail || '')}</email>`,
    `    <uf>${escapeXml(settings.stateUf || 'SP')}</uf>`,
    `    <regraAtiva>${escapeXml(getActiveRuleSummary(settings))}</regraAtiva>`,
    `    <jornadaDiariaHHMM>${escapeXml(formatHHMM(settings.dailyMinutes || 480))}</jornadaDiariaHHMM>`,
    `    <jornadaDiariaMinutos>${Math.round(Number(settings.dailyMinutes) || 480)}</jornadaDiariaMinutos>`,
    `    <multiplicadorHoraExtra>${Number(settings.overtimeMultiplier) || 1.5}</multiplicadorHoraExtra>`,
    `    <multiplicadorFeriado>${Number(settings.holidayMultiplier) || 1.4}</multiplicadorFeriado>`,
    `    <validadePadraoDias>${Number(settings.expiryDays) || 180}</validadePadraoDias>`,
    '  </colaborador>',
    '  <resumoConta>',
    `    <saldoRealizadoHHMM>${escapeXml(formatHHMM(globalSummary.realizedMinutes, true))}</saldoRealizadoHHMM>`,
    `    <saldoRealizadoMinutos>${globalSummary.realizedMinutes}</saldoRealizadoMinutos>`,
    `    <saldoProjetadoHHMM>${escapeXml(formatHHMM(globalSummary.projectedMinutes, true))}</saldoProjetadoHHMM>`,
    `    <saldoProjetadoMinutos>${globalSummary.projectedMinutes}</saldoProjetadoMinutos>`,
    `    <totalCreditosRecorteHHMM>${escapeXml(formatHHMM(recorteSummary.creditsMinutes, true))}</totalCreditosRecorteHHMM>`,
    `    <totalDebitosRecorteHHMM>${escapeXml(formatHHMM(-recorteSummary.debitsMinutes, false))}</totalDebitosRecorteHHMM>`,
    `    <bonusMultiplicadoresRecorteHHMM>${escapeXml(formatHHMM(recorteSummary.bonusMinutes, true))}</bonusMultiplicadoresRecorteHHMM>`,
    '  </resumoConta>',
    '  <vencimentosFifo>'
  ];

  analytics.openBuckets.forEach((b) => {
    lines.push(
      `    <creditoAberto id="${escapeXml(b.id || b.date)}" dataOrigem="${escapeXml(b.date)}" vencimento="${escapeXml(b.expiry || '')}" totalHHMM="${escapeXml(formatHHMM(b.totalMinutes))}" compensadoHHMM="${escapeXml(formatHHMM(b.usedMinutes))}" restanteHHMM="${escapeXml(formatHHMM(b.remainingMinutes))}" situacao="${escapeXml(getExpiryFileLabel(b))}">` +
      `${escapeXml(b.title)}</creditoAberto>`
    );
  });
  lines.push('  </vencimentosFifo>');
  lines.push('  <lancamentos>');

  rows.forEach((i) => {
    const isCredit = i.type === 'credit';
    const rem = remainingMap.get(i.id) ?? i.minutes;
    lines.push('    <lancamento>');
    lines.push(`      <id>${escapeXml(i.id || '')}</id>`);
    lines.push(`      <data>${escapeXml(i.date || '')}</data>`);
    lines.push(`      <titulo>${escapeXml(i.title || '')}</titulo>`);
    lines.push(`      <categoria>${escapeXml(i.category || 'manual')}</categoria>`);
    lines.push(`      <categoriaNome>${escapeXml(ENTRY_CATEGORIES[i.category]?.label || 'Manual')}</categoriaNome>`);
    lines.push(`      <tipo>${escapeXml(i.type || 'credit')}</tipo>`);
    lines.push(`      <status>${escapeXml(i.status || 'realized')}</status>`);
    lines.push(`      <trabalhadoHHMM>${escapeXml(formatHHMM(i.workedMinutes ?? i.minutes, false))}</trabalhadoHHMM>`);
    lines.push(`      <trabalhadoMinutos>${Math.round(Number(i.workedMinutes ?? i.minutes) || 0)}</trabalhadoMinutos>`);
    lines.push(`      <multiplicador>${Number(i.multiplier) || 1}</multiplicador>`);
    lines.push(`      <saldoAplicadoHHMM>${escapeXml(formatHHMM(i.deltaMinutes, true))}</saldoAplicadoHHMM>`);
    lines.push(`      <saldoAplicadoMinutos>${Number(i.deltaMinutes) || 0}</saldoAplicadoMinutos>`);
    lines.push(`      <saldoAcumuladoHHMM>${escapeXml(formatHHMM(i.runningMinutes, true))}</saldoAcumuladoHHMM>`);
    lines.push(`      <vencimento>${escapeXml(isCredit ? (i.expiry || '') : '')}</vencimento>`);
    lines.push(`      <restanteFifoHHMM>${escapeXml(isCredit ? formatHHMM(rem) : '00:00')}</restanteFifoHHMM>`);
    lines.push(`      <observacoes>${escapeXml(i.notes || '')}</observacoes>`);
    lines.push('    </lancamento>');
  });

  lines.push('  </lancamentos>');
  lines.push('</bancoHoras>');
  return lines.join('\n') + '\n';
}

export function exportStructuredXML(rows, remainingMap, settings, options = {}) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error('Nada anotado nesse período para baixar');
  }
  const xml = generateStructuredXml(rows, remainingMap, settings, options);
  triggerDownload(xml, 'application/xml;charset=utf-8;', `saldohoras-extrato-${getLocalDateISO()}.xml`);
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32Bytes(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosDateTime(dateObj = new Date()) {
  const year = Math.max(1980, dateObj.getFullYear());
  const dosTime = ((dateObj.getHours() & 0x1f) << 11) |
    ((dateObj.getMinutes() & 0x3f) << 5) |
    ((dateObj.getSeconds() >> 1) & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) |
    (((dateObj.getMonth() + 1) & 0x0f) << 5) |
    (dateObj.getDate() & 0x1f);
  return { dosTime, dosDate };
}

/**
 * Monta um arquivo ZIP padrão (STORE com CRC-32 e flag UTF-8) em Uint8Array.
 */
function buildZipArchive(files, now = new Date()) {
  const encoder = new TextEncoder();
  const { dosTime, dosDate } = toDosDateTime(now);
  const localChunks = [];
  const centralChunks = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.name);
    const dataBytes = typeof file.content === 'string' ? encoder.encode(file.content) : file.content;
    const crc = crc32Bytes(dataBytes);

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);

    localChunks.push(local, dataBytes);
    centralChunks.push(central);
    offset += local.length + dataBytes.length;
  }

  const centralSize = centralChunks.reduce((acc, c) => acc + c.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalSize = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalSize);
  let ptr = 0;
  for (const chunk of [...localChunks, ...centralChunks, eocd]) {
    out.set(chunk, ptr);
    ptr += chunk.length;
  }
  return out;
}

function xlsxColLetter(indexZero) {
  let n = indexZero + 1;
  let col = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    col = String.fromCharCode(65 + rem) + col;
    n = Math.floor((n - 1) / 26);
  }
  return col;
}

/* ---------- Planilha ---------- */

// Cada estilo é escrito uma vez; o número dele é a posição na lista
const XLSX_FONTS = {
  normal: [10.5, false, '0F172A'],
  bold: [10.5, true, '0F172A'],
  head: [10.5, true, 'FFFFFF'],
  credit: [10.5, true, '047857'],
  debit: [10.5, true, 'BE123C'],
  title: [16, true, '0F172A'],
  soft: [10.5, false, '475569'],
  balance: [12, true, '0F172A'],
  balanceValue: [22, true, '0F172A']
};
const XLSX_FORMATS = { general: 0, date: 164, time: 165, decimal: 166 };
const XLSX_FILLS = { none: 0, head: 2, total: 3 };
const XLSX_STYLES = {
  text: { wrap: true },
  // Texto que começa com = + - @ continua texto mesmo se a pessoa editar a célula
  quoted: { wrap: true, quote: true },
  textRight: { align: 'right' },
  textBold: { font: 'bold', wrap: true },
  date: { format: 'date' },
  time: { format: 'time', align: 'right' },
  timeBold: { font: 'bold', format: 'time', align: 'right' },
  timeCredit: { font: 'credit', format: 'time', align: 'right' },
  timeDebit: { font: 'debit', format: 'time', align: 'right' },
  decimal: { format: 'decimal', align: 'right' },
  head: { font: 'head', fill: 'head', wrap: true },
  headRight: { font: 'head', fill: 'head', align: 'right', wrap: true },
  total: { font: 'bold', fill: 'total', border: 2 },
  totalRight: { font: 'bold', fill: 'total', border: 2, align: 'right' },
  totalTime: { font: 'bold', fill: 'total', border: 2, format: 'time', align: 'right' },
  totalDecimal: { font: 'bold', fill: 'total', border: 2, format: 'decimal', align: 'right' },
  title: { font: 'title', border: 0 },
  soft: { font: 'soft', border: 0 },
  balance: { font: 'balance', fill: 'total', wrap: true },
  balanceValue: { font: 'balanceValue', fill: 'total', align: 'right' },
  balanceDecimal: { font: 'balance', fill: 'total', format: 'decimal', align: 'right' }
};
const XLSX_STYLE_IDS = Object.fromEntries(Object.keys(XLSX_STYLES).map((key, i) => [key, i]));

const xlsxText = (value, style = 'text') => {
  const text = String(value ?? '').slice(0, 32000); // uma célula aceita até 32.767 letras
  return { value: text, style: style === 'text' && /^\s*[=+\-@]/.test(text) ? 'quoted' : style };
};
const xlsxNumber = (value, style, formula = '') => ({ value, style, formula, isNumber: true });
/** Hora de verdade, que soma. O Excel não mostra hora negativa: saldo negativo vai como texto e em decimal. */
const xlsxTime = (minutes, style = 'time', formula = '') => xlsxNumber(minutes / 1440, style, formula);
const xlsxDate = (iso) => {
  if (!iso) return xlsxText('');
  if (!isValidISODate(iso)) return xlsxText(iso);
  const [y, m, d] = iso.split('-').map(Number);
  return xlsxNumber(Math.round(Date.UTC(y, m - 1, d) / 86400000) + 25569, 'date');
};
const xlsxHead = (labels) => labels.map((label) => (label.startsWith('>') ? xlsxText(label.slice(1), 'headRight') : xlsxText(label, 'head')));

function xlsxCellXml(ref, { value, style, formula, isNumber }) {
  const open = `<c r="${ref}" s="${XLSX_STYLE_IDS[style]}"`;
  if (isNumber) return `${open}>${formula ? `<f>${formula}</f>` : ''}<v>${Number.isFinite(value) ? value : 0}</v></c>`;
  if (!value) return `${open}/>`;
  return `${open} t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
}

/** Linhas que o texto ocupa na largura da coluna: nem todo leitor de planilha acerta a altura sozinho. */
function countWrappedLines(text, width) {
  return text.split(/\r?\n/).reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / Math.max(1, width - 2))), 0);
}

function buildXlsxWorksheetXml(rows, widths, { heading, filterRef = '', isTable = false, isFirst = false, merges = [] }) {
  const sheetRows = rows.map((row, rIdx) => {
    const n = rIdx + 1;
    const isMerged = merges.includes(`B${n}:D${n}`);
    const lines = row.map(({ value, style, isNumber }, cIdx) => {
      if (isNumber || !XLSX_STYLES[style].wrap) return 1;
      return countWrappedLines(value, isMerged && cIdx === 1 ? widths[1] + widths[2] + widths[3] : widths[cIdx]);
    });
    let height = Math.min(400, Math.max(1, ...lines) * 15 + 6);
    if (isTable && rIdx === 0) height = 32;
    if (row.some(({ style }) => style === 'title')) height = 28;
    if (row.some(({ style }) => style === 'balanceValue')) height = 38;
    return `<row r="${n}" ht="${height}" customHeight="1">${row.map((cell, cIdx) => xlsxCellXml(`${xlsxColLetter(cIdx)}${n}`, cell)).join('')}</row>`;
  }).join('');
  // No cabeçalho impresso, & é comando: dobrado, volta a ser só um "&"
  const printHeading = escapeXml(heading.slice(0, 120).replace(/&/g, '&&'));

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
  <sheetViews><sheetView ${isFirst ? 'showGridLines="0" tabSelected="1" ' : ''}workbookViewId="0">${isTable ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' : ''}</sheetView></sheetViews>
  <sheetFormatPr defaultRowHeight="20"/>
  <cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>
  <sheetData>${sheetRows}</sheetData>
  ${filterRef ? `<autoFilter ref="${filterRef}"/>` : ''}
  ${merges.length ? `<mergeCells count="${merges.length}">${merges.map((ref) => `<mergeCell ref="${ref}"/>`).join('')}</mergeCells>` : ''}
  <pageMargins left="0.4" right="0.4" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>
  <pageSetup paperSize="9" orientation="${isTable ? 'landscape' : 'portrait'}" fitToWidth="1" fitToHeight="0"/>
  <headerFooter><oddHeader>&amp;L${printHeading}</oddHeader><oddFooter>&amp;LAnotação pessoal, feita no SaldoHoras&amp;RPágina &amp;P de &amp;N</oddFooter></headerFooter>
</worksheet>`;
}

function buildXlsxStylesXml() {
  const fontKeys = Object.keys(XLSX_FONTS);
  const fonts = Object.values(XLSX_FONTS).map(([size, bold, color]) => `<font>${bold ? '<b/>' : ''}<sz val="${size}"/><color rgb="FF${color}"/><name val="Calibri"/></font>`);
  const border = (color) => `<border>${[['left', 'CBD5E1'], ['right', 'CBD5E1'], ['top', color], ['bottom', color]].map(([side, c]) => `<${side} style="thin"><color rgb="FF${c}"/></${side}>`).join('')}<diagonal/></border>`;
  const xfs = Object.values(XLSX_STYLES).map(({ font = 'normal', format = 'general', fill = 'none', border: edge = 1, align = 'left', wrap = false, quote = false }) => (
    `<xf numFmtId="${XLSX_FORMATS[format]}" fontId="${fontKeys.indexOf(font)}" fillId="${XLSX_FILLS[fill]}" borderId="${edge}" xfId="0"${quote ? ' quotePrefix="1"' : ''} applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">` +
    `<alignment horizontal="${align}" vertical="center"${edge ? ' indent="1"' : ''}${wrap ? ' wrapText="1"' : ''}/></xf>`
  ));
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="3"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="[hh]:mm"/><numFmt numFmtId="166" formatCode="0.00"/></numFmts>
  <fonts count="${fonts.length}">${fonts.join('')}</fonts>
  <fills count="4">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF4F46E5"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFEEF2FF"/></patternFill></fill>
  </fills>
  <borders count="3"><border><left/><right/><top/><bottom/><diagonal/></border>${border('CBD5E1')}${border('475569')}</borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs>
  <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
}

/** Aba "Resumo": o saldo é a primeira coisa que aparece. */
function buildXlsxSummaryRows(report, scopeLabel) {
  const { analytics, balance, closedOn, lines } = report;
  const line = (label, minutes, value, detail) => [xlsxText(label, 'textBold'), xlsxText(value, 'textRight'), xlsxNumber(minutes / 60, 'decimal'), xlsxText(detail)];
  const info = (label, value) => [xlsxText(label, 'textBold'), xlsxText(value), xlsxText(''), xlsxText('')];
  const rows = [
    [xlsxText(report.heading, 'title')],
    [xlsxText(`Feito em ${formatDateBR(getLocalDateISO())}. Anotação pessoal, feita no SaldoHoras.`, 'soft')],
    [],
    xlsxHead(['Resumo', '>Horas e minutos', '>Em decimal', 'Detalhe']),
    [xlsxText(balance.label, 'balance'), xlsxText(balance.value, 'balanceValue'), xlsxNumber(balance.minutes / 60, 'balanceDecimal'), xlsxText(balance.days, 'balance')],
    ...lines.map((l) => line(l.label, l.minutes, l.value, l.detail))
  ];
  if (!closedOn && analytics.expiredMinutes > 0) {
    rows.push(line('Horas que já venceram', analytics.expiredMinutes, formatHHMM(analytics.expiredMinutes), 'Continuam no saldo'));
  }
  if (!closedOn && analytics.expiringSoonMinutes > 0) {
    rows.push(line('Vencem nos próximos 60 dias', analytics.expiringSoonMinutes, formatHHMM(analytics.expiringSoonMinutes), 'Veja a aba Horas a vencer'));
  }
  rows.push([], info('O que entra', scopeLabel), info('Horas por dia', report.dailyText), info('Regra', report.ruleText));
  if (report.filterText) rows.push(info('Sobre a lista', report.filterText));
  return rows;
}

function buildXlsxEntryRows(report) {
  const { listed, rows } = report;
  const sum = (column) => `SUBTOTAL(109,${column}2:${column}${rows.length + 1})`;
  return [
    xlsxHead(['Data', 'Descrição', 'Tipo', 'Situação', '>Horas', '>1 hora vale', '>Entrou', '>Saiu', '>Entra ou sai (decimal)', '>Saldo no dia', 'Vence em', 'Observações']),
    ...rows.map((i) => {
      const isCredit = i.type === 'credit';
      const decimal = i.minutes / 60;
      return [
        xlsxDate(i.date),
        xlsxText(getReportTitle(i)),
        xlsxText(getEntryTypeDisplayLabel(i)),
        xlsxText(i.status === 'realized' ? 'Já aconteceu' : 'Marcada'),
        isCredit ? xlsxTime(i.workedMinutes ?? i.minutes) : xlsxText(''),
        xlsxText(getHourWorthLabel(i), 'textRight'),
        isCredit ? xlsxTime(i.minutes, 'timeCredit') : xlsxText(''),
        isCredit ? xlsxText('') : xlsxTime(i.minutes, 'timeDebit'),
        xlsxNumber(isCredit ? decimal : -decimal, 'decimal'),
        xlsxText(formatHHMM(i.runningMinutes, true), 'textRight'),
        xlsxDate(isCredit ? i.expiry : ''),
        xlsxText(isWriteOffEntry(i) ? getReportNote(i) : i.notes)
      ];
    }),
    [
      xlsxText('Total', 'total'),
      xlsxText(countLabel(rows.length), 'total'),
      xlsxText('', 'total'),
      xlsxText('', 'total'),
      xlsxTime(listed.workedMinutesTotal, 'totalTime', sum('E')),
      xlsxText('', 'total'),
      xlsxTime(listed.creditsMinutes, 'totalTime', sum('G')),
      xlsxTime(listed.debitsMinutes, 'totalTime', sum('H')),
      xlsxNumber(listed.projectedMinutes / 60, 'totalDecimal', sum('I')),
      xlsxText(formatHHMM(report.lastRunningMinutes, true), 'totalRight'),
      xlsxText('', 'total'),
      xlsxText('', 'total')
    ]
  ];
}

function getExpirySituation({ badge, expiry }, closedOn) {
  if (!expiry || !isValidISODate(expiry)) return 'Sem prazo';
  if (badge.isExpired) return closedOn ? 'Já tinha vencido' : 'Já venceu, continua no saldo';
  if (badge.daysRemaining > 60) return 'Dentro do prazo';
  if (badge.daysRemaining === 0) return closedOn ? 'Vencia nesse dia' : 'Vence hoje';
  if (badge.daysRemaining === 1) return closedOn ? 'Faltava 1 dia' : 'Vence amanhã';
  return closedOn ? `Faltavam ${badge.daysRemaining} dias` : `Vence em ${badge.daysRemaining} dias`;
}

function buildXlsxOpenRows(report) {
  const { analytics, closedOn } = report;
  const buckets = analytics.openBuckets;
  const head = xlsxHead(['Data', 'Descrição', '>Ganhas', '>Já usadas', '>Restam', 'Vence em', closedOn ? `Situação em ${formatDateBR(closedOn)}` : 'Situação']);
  if (!buckets.length) return [head, ['', 'Nenhuma hora disponível', '', '', '', '', ''].map((v) => xlsxText(v))];
  const sum = (column) => `SUBTOTAL(109,${column}2:${column}${buckets.length + 1})`;
  return [
    head,
    ...buckets.map((b) => [
      xlsxDate(b.date),
      xlsxText(getReportTitle(b)),
      xlsxTime(b.totalMinutes),
      xlsxTime(b.usedMinutes),
      xlsxTime(b.remainingMinutes, 'timeBold'),
      xlsxDate(b.expiry),
      xlsxText(getExpirySituation(b, closedOn), b.badge.isAlert ? 'textBold' : 'text')
    ]),
    [
      xlsxText('Total', 'total'),
      xlsxText(countLabel(buckets.length), 'total'),
      xlsxTime(report.openInitialMinutes, 'totalTime', sum('C')),
      xlsxTime(report.openUsedMinutes, 'totalTime', sum('D')),
      xlsxTime(analytics.openRemainingMinutes, 'totalTime', sum('E')),
      xlsxText('', 'total'),
      xlsxText('', 'total')
    ],
    [],
    [xlsxText(''), xlsxText(report.openText, 'soft')].map((cell) => ({ ...cell, style: 'soft' }))
  ];
}

/**
 * Gera planilha Excel OOXML real (.xlsx) com 3 abas ("Resumo", "Extrato" e "Horas a vencer").
 * Datas e horas são valores de verdade, e os totais acompanham o filtro.
 */
export function generateExcelXlsxBytes(rows, remainingMap = new Map(), settings = {}, options = {}) {
  const report = buildReport(rows, settings, { ...options, remainingMap });
  const { heading } = report;
  const openCount = report.analytics.openBuckets.length;
  const summaryRows = buildXlsxSummaryRows(report, options.scopeLabel || 'Tudo');
  const infoStart = summaryRows.map((row) => row.length).lastIndexOf(0) + 2;
  const merges = summaryRows.slice(infoStart - 1).map((_, i) => `B${infoStart + i}:D${infoStart + i}`);
  const entriesRef = `A1:L${rows.length + 1}`;
  const openRef = openCount ? `A1:G${openCount + 1}` : '';
  const absolute = (ref) => ref.replace(/([A-Z]+)(\d+)/g, (_, column, row) => `$${column}$${row}`);

  const sheets = [
    { name: 'Resumo', xml: buildXlsxWorksheetXml(summaryRows, [36, 18, 14, 40], { heading, isFirst: true, merges }) },
    { name: 'Extrato', xml: buildXlsxWorksheetXml(buildXlsxEntryRows(report), [13, 34, 21, 15, 10, 13, 10, 10, 15, 14, 13, 34], { heading, isTable: true, filterRef: entriesRef }) },
    { name: 'Horas a vencer', xml: buildXlsxWorksheetXml(buildXlsxOpenRows(report), [13, 44, 12, 13, 12, 13, 32], { heading, isTable: true, filterRef: openRef }) }
  ];
  const names = [
    `<definedName name="_xlnm._FilterDatabase" localSheetId="1" hidden="1">Extrato!${absolute(entriesRef)}</definedName>`,
    openRef ? `<definedName name="_xlnm._FilterDatabase" localSheetId="2" hidden="1">'Horas a vencer'!${absolute(openRef)}</definedName>` : '',
    '<definedName name="_xlnm.Print_Titles" localSheetId="1">Extrato!$1:$1</definedName>',
    '<definedName name="_xlnm.Print_Titles" localSheetId="2">\'Horas a vencer\'!$1:$1</definedName>'
  ].join('');

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  ${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;

  const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <bookViews><workbookView activeTab="0"/></bookViews>
  <sheets>${sheets.map(({ name }, i) => `<sheet name="${name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>
  <definedNames>${names}</definedNames>
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}
  <Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  return buildZipArchive([
    { name: '[Content_Types].xml', content: contentTypesXml },
    { name: '_rels/.rels', content: relsXml },
    { name: 'xl/workbook.xml', content: workbookXml },
    { name: 'xl/_rels/workbook.xml.rels', content: workbookRelsXml },
    { name: 'xl/styles.xml', content: buildXlsxStylesXml() },
    ...sheets.map(({ xml }, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, content: xml }))
  ]);
}

export function exportExcelXLSX(rows, remainingMap, settings, options = {}) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error('Nada anotado nesse período para baixar');
  }
  const bytes = generateExcelXlsxBytes(rows, remainingMap, settings, options);
  triggerDownload(
    bytes,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    getReportFilename(getOwnerName(settings) || options.userEmail || '', 'xlsx')
  );
}

export const exportExcelXML = exportExcelXLSX;

/**
 * Monta visão limpa para impressão nativa / fallback offline de PDF (@media print).
 * O total é a última linha da lista: em <tfoot>, o navegador o repetiria em todas as folhas.
 */
export function renderPrintReportSheet(containerEl, rows, settings, options = {}) {
  if (!containerEl) return;
  const opts = normalizePdfOptions(options);
  const report = buildReport(rows, settings, opts);
  const { analytics, balance, listed } = report;
  const buckets = opts.includeFifo ? analytics.openBuckets : [];
  const soft = 'color:#475569;';
  const cell = (html, style = '', tag = 'td') => `<${tag} style="padding:5px 4px;text-align:left;vertical-align:top;${style}">${html}</${tag}>`;
  const time = (text, style = '') => cell(escapeHtml(text), `text-align:right;white-space:nowrap;${style}`);
  const line = (cells, border = '1px solid #cbd5e1') => `<tr style="break-inside:avoid;border-bottom:${border};">${cells.join('')}</tr>`;
  const table = (head, firstRight, lastRight, bodyHtml, totalCells) => `
      <table style="width:100%;border-collapse:collapse;font-size:12px;">
        <thead>${line(head.map((label, i) => cell(label, `font-weight:700;vertical-align:bottom;${i >= firstRight && i <= lastRight ? 'text-align:right;' : ''}${label === 'Já usadas' ? 'white-space:nowrap;' : ''}${label === 'Vence em' ? 'padding-left:16px;' : ''}`, 'th')), '2px solid #0f172a')}</thead>
        <tbody>
          ${bodyHtml}
          <tr style="break-inside:avoid;break-before:avoid;border-top:2px solid #0f172a;font-weight:700;">${totalCells.join('')}</tr>
        </tbody>
      </table>`;

  const entriesHtml = table(
    ['Data', 'Descrição', 'Tipo', 'Horas', '1 hora vale', 'Entra ou sai', 'Saldo no dia'], 3, 6,
    report.rows.map((i) => {
      const note = getReportNote(i);
      return line([
        cell(escapeHtml(formatDateBR(i.date)), 'white-space:nowrap;'),
        cell(`${escapeHtml(getReportTitle(i))}${note ? `<div style="font-size:11px;${soft}">${escapeHtml(note)}</div>` : ''}`, 'overflow-wrap:anywhere;'),
        cell(escapeHtml(getReportType(i)), `white-space:nowrap;${i.status === 'planned' ? 'font-weight:700;' : ''}`),
        time(i.type === 'credit' ? formatHHMM(i.workedMinutes ?? i.minutes) : ''),
        time(getHourWorthLabel(i)),
        time(formatHHMM(i.deltaMinutes, true), 'font-weight:700;'),
        time(formatHHMM(i.runningMinutes, true))
      ]);
    }).join(''),
    [
      `<td colspan="3" style="padding:5px 4px;">Total de ${countLabel(rows.length)}</td>`,
      time(formatHHMM(listed.workedMinutesTotal)),
      time(''),
      time(formatHHMM(listed.projectedMinutes, true)),
      time(formatHHMM(report.lastRunningMinutes, true))
    ]
  );

  const openHtml = buckets.length ? `
      <h2 style="font-size:15px;font-weight:700;margin:22px 0 2px;break-after:avoid;">${OPEN_HOURS_TITLE}</h2>
      <p style="font-size:12px;margin:0 0 4px;break-after:avoid;${soft}">${escapeHtml(report.openText)}</p>
      ${table(
        ['Data', 'Descrição', 'Ganhas', 'Já usadas', 'Restam', 'Vence em'], 2, 4,
        buckets.map((b) => line([
          cell(escapeHtml(formatDateBR(b.date)), 'white-space:nowrap;'),
          cell(escapeHtml(getReportTitle(b)), 'overflow-wrap:anywhere;'),
          time(formatHHMM(b.totalMinutes)),
          time(formatHHMM(b.usedMinutes)),
          time(formatHHMM(b.remainingMinutes), 'font-weight:700;'),
          cell(escapeHtml(formatFifoExpiryClean(b)), `white-space:nowrap;padding-left:16px;${b.badge.isAlert ? 'font-weight:700;' : ''}`)
        ])).join(''),
        [
          `<td colspan="2" style="padding:5px 4px;">Total de ${countLabel(buckets.length)}</td>`,
          time(formatHHMM(report.openInitialMinutes)),
          time(formatHHMM(report.openUsedMinutes)),
          time(formatHHMM(analytics.openRemainingMinutes)),
          cell('')
        ]
      )}` : '';

  const signaturesHtml = opts.includeSignatures ? `
      <div style="display:flex;gap:40px;margin-top:56px;break-inside:avoid;break-before:avoid;">
        ${report.signatures.map((label) => `<div style="flex:1;border-top:1px solid #475569;padding-top:6px;text-align:center;font-size:12px;">${escapeHtml(label)}</div>`).join('')}
      </div>` : '';

  containerEl.innerHTML = `
    <style>@media print { @page { size: A4 ${opts.orientation}; margin: 10mm; } html:root, html:root body { min-height: 0 !important; background: #fff !important; color-scheme: light !important; transition: none !important; } }</style>
    <div style="font-family:Inter,Arial,sans-serif;color:#0f172a;background:#fff;font-variant-numeric:tabular-nums;">
      <div style="border-top:4px solid #4f46e5;padding-top:12px;">
        <h1 style="font-size:23px;font-weight:700;margin:0;overflow-wrap:anywhere;">${escapeHtml(report.heading)}</h1>
        <p style="font-size:12.5px;margin:4px 0 0;${soft}">${escapeHtml(report.scopeLine)} &nbsp;|&nbsp; Feito em ${escapeHtml(formatDateBR(getLocalDateISO()))}</p>
        <p style="font-size:12.5px;margin:2px 0 0;${soft}">Horas por dia: ${escapeHtml(report.dailyText)} &nbsp;|&nbsp; Regra: ${escapeHtml(report.ruleText)}</p>
      </div>
      <div style="display:flex;gap:24px;align-items:stretch;margin:12px 0;break-inside:avoid;">
        <div style="flex:none;border:2px solid #4f46e5;border-radius:8px;padding:10px 16px;">
          <div style="font-size:13px;font-weight:700;${soft}">${escapeHtml(balance.label)}</div>
          <div style="font-size:38px;line-height:1.25;font-weight:700;">${escapeHtml(balance.value)}</div>
          <div style="font-size:14px;">${escapeHtml(balance.days)}</div>
        </div>
        <div style="flex:1;display:flex;flex-direction:column;justify-content:space-around;">
          ${report.lines.map((l, i) => `
          <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:3px 0;${i ? 'border-top:1px solid #cbd5e1;' : ''}">
            <div style="font-size:13px;">${escapeHtml(l.label)}<div style="font-size:11.5px;${soft}">${escapeHtml(l.detail)}</div></div>
            <div style="font-size:17px;font-weight:700;">${escapeHtml(l.value)}</div>
          </div>`).join('')}
        </div>
      </div>
      ${report.deadlineText ? `<p style="font-size:13px;font-weight:700;margin:0 0 6px;">${escapeHtml(report.deadlineText)}</p>` : ''}
      ${report.filterText ? `<p style="font-size:12px;margin:0 0 6px;${soft}">${escapeHtml(report.filterText)}</p>` : ''}
      ${entriesHtml}
      ${openHtml}
      ${signaturesHtml}
      <p style="font-size:11px;margin:20px 0 0;${soft}">${escapeHtml(report.footerText)}</p>
    </div>
  `;
}

let backupCyclesProvider = () => [];

/** O app informa de onde vêm os ciclos arquivados: todos os botões de backup os incluem. */
export function setBackupCyclesProvider(provider) {
  backupCyclesProvider = provider;
}

export function exportJSONBackup(settings, entries, integrityCode = '') {
  const payload = {
    app: 'SaldoHoras',
    version: 2,
    exportedAt: new Date().toISOString(),
    ...(integrityCode ? { integrityCode } : {}),
    settings,
    entries,
    archivedCycles: backupCyclesProvider()
  };
  triggerDownload(JSON.stringify(payload, null, 2), 'application/json', `saldohoras-backup-${getLocalDateISO()}.json`);
}

function escapeIcsText(str) {
  return String(str ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

function toIcsUtcStamp(dateObj = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${dateObj.getUTCFullYear()}${pad(dateObj.getUTCMonth() + 1)}${pad(dateObj.getUTCDate())}` +
    `T${pad(dateObj.getUTCHours())}${pad(dateObj.getUTCMinutes())}${pad(dateObj.getUTCSeconds())}Z`
  );
}

/**
 * Gera conteúdo RFC 5545 (.ics) compatível com Google Calendar, Outlook e Apple Calendar.
 */
export function generateIcsContent(events = [], nowDate = new Date()) {
  const dtStamp = toIcsUtcStamp(nowDate);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//SaldoHoras//Banco de Horas & Folgas//PT-BR',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH'
  ];

  events.forEach((ev, idx) => {
    if (!ev || !isValidISODate(ev.date)) return;
    const endDate = addDaysToISO(ev.date, 1);
    const startCompact = ev.date.replace(/-/g, '');
    const endCompact = endDate.replace(/-/g, '');
    const uid = String(ev.uid || `saldohoras-${startCompact}-${idx}`).replace(/[^a-zA-Z0-9._@-]/g, '');

    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${uid}@saldohoras.app`);
    lines.push(`DTSTAMP:${dtStamp}`);
    lines.push(`DTSTART;VALUE=DATE:${startCompact}`);
    lines.push(`DTEND;VALUE=DATE:${endCompact}`);
    lines.push(`SUMMARY:${escapeIcsText(ev.summary || 'SaldoHoras')}`);
    if (ev.description) {
      lines.push(`DESCRIPTION:${escapeIcsText(ev.description)}`);
    }
    if (Number(ev.alarmDaysBefore) > 0) {
      lines.push('BEGIN:VALARM');
      lines.push('ACTION:DISPLAY');
      lines.push(`DESCRIPTION:${escapeIcsText(ev.summary || 'Lembrete SaldoHoras')}`);
      lines.push(`TRIGGER:-P${Math.round(Number(ev.alarmDaysBefore))}D`);
      lines.push('END:VALARM');
    }
    lines.push('END:VEVENT');
  });

  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

export function downloadIcsEvents(events, filename = `saldohoras-agenda-${getLocalDateISO()}.ics`) {
  const valid = (events || []).filter((e) => e && isValidISODate(e.date));
  if (!valid.length) {
    throw new Error('Não há folga marcada nem prazo para pôr na agenda');
  }
  const ics = generateIcsContent(valid);
  triggerDownload(ics, 'text/calendar;charset=utf-8', filename);
}

/**
 * Converte lançamentos previstos e vencimentos FIFO em aberto para eventos de agenda (.ics).
 */
export function buildCalendarEventsFromEntries(chronoEntries, remainingMap = new Map(), settings = {}) {
  const events = [];
  const dailyMins = Number(settings?.dailyMinutes) || 480;

  for (const item of chronoEntries || []) {
    const cleanTitle = formatCleanEntryTitle(item) || 'Anotação';
    if (item.status === 'planned' && isValidISODate(item.date)) {
      if (item.type === 'debit') {
        const isGenericDebit = /^folga(\s+compensat[oó]ria|\s+solicitada|\s+agendada)?$/i.test(cleanTitle);
        const titlePrefix = isGenericDebit
          ? 'Folga (banco de horas)'
          : `Folga: ${cleanTitle} (banco de horas)`;
        events.push({
          uid: `planned-${item.id || item.date}`,
          date: item.date,
          summary: `${titlePrefix} (${formatHHMM(-item.minutes)})`,
          description: `Folga marcada, ${formatDaysFromMinutes(item.minutes, dailyMins)}. ${item.notes || ''}`.trim(),
          alarmDaysBefore: 1
        });
      } else {
        events.push({
          uid: `planned-${item.id || item.date}`,
          date: item.date,
          summary: `${cleanTitle} (banco de horas) (+${formatHHMM(item.minutes)})`,
          description: `Horas marcadas, ${formatDaysFromMinutes(item.minutes, dailyMins)}. ${item.notes || ''}`.trim(),
          alarmDaysBefore: 1
        });
      }
    }
    if (item.type === 'credit' && isValidISODate(item.expiry) && item.expiry >= getLocalDateISO()) {
      const rem = remainingMap.get(item.id) ?? item.minutes;
      if (rem > 0) {
        events.push({
          uid: `expiry-${item.id || item.expiry}`,
          date: item.expiry,
          summary: `Vencem ${formatHHMM(rem)} do banco de horas (${cleanTitle})`,
          description: `São ${formatHHMM(rem)} ganhas em ${formatDateBR(item.date)}. Depois do prazo elas continuam no seu saldo: confirme com a empresa se ainda pode usar.`,
          alarmDaysBefore: 15
        });
      }
    }
  }

  return events;
}
