import {
  buildCalendarEventsFromEntries,
  computeExportSummary,
  computeIntegrityDigest,
  downloadIcsEvents,
  exportCSV,
  exportExcelXLSX,
  exportJSONBackup,
  exportPDF,
  exportStructuredXML,
  renderPrintReportSheet
} from './export.js';
import { formatDateBR } from './config.js';
import { formatHHMM } from './time.js';
import { closeAnimatedModal, openAnimatedModal, renderLucideIcons } from './ui-motion.js';
import { ensureJsPdf } from './vendor-loader.js';

const SCOPE_TEXT = {
  all: { name: 'Tudo', hint: 'Tudo o que você anotou.' },
  realized: { name: 'Só o que já aconteceu', hint: 'Sem o que está marcado para depois.' },
  screen: { name: 'Só o que está na lista', hint: 'A busca que você fez no Início.' },
  custom: { name: 'Por período', hint: '' }
};
const AGAIN = 'Tente de novo.';

export function createExportModalManager(ctx) {
  const modal = document.getElementById('exportModal');
  const customBox = document.getElementById('exportCustomDatesBox');
  const dateFromEl = document.getElementById('exportDateFrom');
  const dateToEl = document.getElementById('exportDateTo');
  const customRealizedOnlyEl = document.getElementById('exportCustomRealizedOnly');
  const screenScopeLabelEl = document.getElementById('exportScopeScreenLabel');

  function getActiveScope() {
    return document.querySelector('input[name="exportScope"]:checked')?.value || 'all';
  }

  function syncScopeOptionsVisibility(hasActiveFilters) {
    if (screenScopeLabelEl) {
      screenScopeLabelEl.classList.toggle('hidden', !hasActiveFilters);
    }
    if (!hasActiveFilters && getActiveScope() === 'screen') {
      const allRadio = document.querySelector('input[name="exportScope"][value="all"]');
      if (allRadio) allRadio.checked = true;
    }
  }

  function resolveScopedData() {
    const { chrono, remainingMap, filtered, hasActiveFilters } = ctx.getExportContext();
    const scope = getActiveScope();
    let rows = chrono;
    let scopeLabel = `Tudo (${countNotes(chrono.length)})`;
    // Sem os previstos, o acumulado precisa ser refeito
    let running = 0;
    const realizedOnly = chrono
      .filter((e) => e.status === 'realized')
      .map((e) => ({ ...e, runningMinutes: (running += e.deltaMinutes) }));

    if (scope === 'screen') {
      rows = filtered;
      scopeLabel = hasActiveFilters
        ? `Só o que está na lista (${rows.length} de ${countNotes(chrono.length)})`
        : `Tudo (${countNotes(rows.length)})`;
    } else if (scope === 'realized') {
      rows = realizedOnly;
      scopeLabel = `Só o que já aconteceu (${rows.length} de ${countNotes(chrono.length)})`;
    } else if (scope === 'custom') {
      const from = dateFromEl?.value || '';
      const to = dateToEl?.value || '';
      const onlyRealized = Boolean(customRealizedOnlyEl?.checked);
      rows = (onlyRealized ? realizedOnly : chrono).filter((e) => {
        if (from && e.date < from) return false;
        if (to && e.date > to) return false;
        return true;
      });
      const rangeNote = from && to ? `De ${formatDateBR(from)} até ${formatDateBR(to)}` : from ? `De ${formatDateBR(from)} em diante` : to ? `Até ${formatDateBR(to)}` : 'Todo o período';
      scopeLabel = `${rangeNote}${onlyRealized ? ', só o que já aconteceu' : ''} (${rows.length} de ${chrono.length})`;
    }

    return { chrono, remainingMap, rows, scopeLabel, hasActiveFilters };
  }

  // Quando há algo marcado para depois, o número não é o saldo de hoje e o nome diz isso
  function balanceName(sum, base) {
    if (sum.projectedMinutes === sum.realizedMinutes) return base;
    return base === 'Saldo' ? 'Contando o que está marcado' : `${base}, contando o que está marcado`;
  }

  const countNotes = (n) => (n === 1 ? '1 anotação' : `${n} anotações`);

  function refreshExportPreview() {
    const scope = getActiveScope();
    customBox?.classList.toggle('hidden', scope !== 'custom');

    const { chrono, rows, hasActiveFilters } = resolveScopedData();
    syncScopeOptionsVisibility(hasActiveFilters);
    const chosen = SCOPE_TEXT[getActiveScope()];
    document.getElementById('exportScopeSummary').textContent = chosen.name;
    document.getElementById('exportScopeHint').textContent = chosen.hint;

    const recSum = computeExportSummary(rows);
    const globSum = computeExportSummary(chrono);
    const balancesDiffer = recSum.projectedMinutes !== globSum.projectedMinutes;

    const countEl = document.getElementById('exportPreviewCount');
    const balancesRowEl = document.getElementById('exportPreviewBalancesRow');
    const recSaldoEl = document.getElementById('exportPreviewRecorteSaldo');
    const globSaldoEl = document.getElementById('exportPreviewGlobalSaldo');

    if (countEl) {
      const kindsEl = document.getElementById('exportPreviewKinds');
      const balanceEl = document.getElementById('exportPreviewBalance');
      if (!rows.length) countEl.textContent = 'Nada para pôr no relatório';
      else countEl.textContent = rows.length === chrono.length ? countNotes(rows.length) : `${rows.length} de ${countNotes(chrono.length)}`;
      kindsEl.textContent = rows.length ? `Horas ganhas: ${countNotes(recSum.creditsCount)}. Folgas: ${countNotes(recSum.debitsCount)}.` : '';
      balanceEl.classList.toggle('hidden', balancesDiffer || !rows.length);
      balanceEl.firstElementChild.textContent = balanceName(recSum, 'Saldo');
      balanceEl.lastElementChild.textContent = formatHHMM(recSum.projectedMinutes, true);
    }

    balancesRowEl?.classList.toggle('hidden', !balancesDiffer);
    if (recSaldoEl) recSaldoEl.textContent = formatHHMM(recSum.projectedMinutes, true);
    if (globSaldoEl) globSaldoEl.textContent = formatHHMM(globSum.projectedMinutes, true);
    if (recSaldoEl) recSaldoEl.previousElementSibling.textContent = balanceName(recSum, 'Saldo do que você escolheu');
    if (globSaldoEl) globSaldoEl.previousElementSibling.textContent = balanceName(globSum, 'Seu saldo');
  }

  function openExportModal() {
    const { hasActiveFilters } = ctx.getExportContext();
    syncScopeOptionsVisibility(hasActiveFilters);
    const preferredScope = hasActiveFilters ? 'screen' : 'all';
    const radio = document.querySelector(`input[name="exportScope"][value="${preferredScope}"]`);
    if (radio) radio.checked = true;

    refreshExportPreview();
    openAnimatedModal(modal);
    renderLucideIcons(modal);
  }

  function closeExportModal() {
    closeAnimatedModal(modal);
  }

  ctx.registerExternalModal('exportModal', closeExportModal);

  document.getElementById('closeExportModalBtn')?.addEventListener('click', closeExportModal);

  document.querySelectorAll('input[name="exportScope"]').forEach((el) => {
    el.addEventListener('change', refreshExportPreview);
  });
  [dateFromEl, dateToEl, customRealizedOnlyEl].forEach((el) => {
    el?.addEventListener('input', refreshExportPreview);
    el?.addEventListener('change', refreshExportPreview);
  });

  async function buildExportOptions({ chrono, remainingMap, rows, scopeLabel }) {
    const settings = ctx.getSettings();
    const userEmail = ctx.getUserEmail();
    const integrityCode = await computeIntegrityDigest(rows, settings, scopeLabel);
    return {
      userEmail,
      scopeLabel,
      globalChrono: chrono,
      remainingMap,
      includeFifo: Boolean(document.getElementById('exportOptIncludeFifo')?.checked),
      includeSignatures: Boolean(document.getElementById('exportOptIncludeSignatures')?.checked),
      orientation: document.getElementById('exportOptOrientation')?.value || 'landscape',
      integrityCode
    };
  }

  function triggerNativePrint(rows, opts) {
    const sheet = document.getElementById('printReportSheet');
    if (!sheet) return;
    renderPrintReportSheet(sheet, rows, ctx.getSettings(), opts);
    closeExportModal();
    setTimeout(() => window.print(), 80);
  }

  document.getElementById('modalDownloadPdfBtn')?.addEventListener('click', async () => {
    const data = resolveScopedData();
    if (!data.rows.length) {
      ctx.showToast('Nada anotado para pôr no PDF');
      return;
    }
    const opts = await buildExportOptions(data);
    try {
      await ensureJsPdf();
      exportPDF(data.rows, ctx.getSettings(), opts);
      ctx.showToast('PDF baixado');
    } catch (err) {
      if (err?.code === 'JSPDF_UNAVAILABLE' || String(err?.message || '').includes('Falha ao carregar')) {
        ctx.showToast('O PDF não abriu sem internet. Abrindo a impressão...');
        triggerNativePrint(data.rows, opts);
      } else {
        ctx.showToast(`Não deu para fazer o PDF. ${AGAIN}`);
      }
    }
  });

  document.getElementById('modalPrintReportBtn')?.addEventListener('click', async () => {
    const data = resolveScopedData();
    if (!data.rows.length) {
      ctx.showToast('Nada anotado para imprimir');
      return;
    }
    const opts = await buildExportOptions(data);
    triggerNativePrint(data.rows, opts);
  });

  // Sem nada para baixar, avisa e para
  function warnIfEmpty(rows) {
    if (!rows.length) ctx.showToast('Não há nada anotado para baixar');
    return !rows.length;
  }

  document.getElementById('modalDownloadStructuredXmlBtn')?.addEventListener('click', async () => {
    const data = resolveScopedData();
    if (warnIfEmpty(data.rows)) return;
    const opts = await buildExportOptions(data);
    try {
      exportStructuredXML(data.rows, data.remainingMap, ctx.getSettings(), opts);
      ctx.showToast('XML baixado');
    } catch {
      ctx.showToast(`Não deu para fazer o XML. ${AGAIN}`);
    }
  });

  document.getElementById('modalDownloadExcelXmlBtn')?.addEventListener('click', async () => {
    const data = resolveScopedData();
    if (warnIfEmpty(data.rows)) return;
    const opts = await buildExportOptions(data);
    try {
      exportExcelXLSX(data.rows, data.remainingMap, ctx.getSettings(), opts);
      ctx.showToast('Excel baixado');
    } catch {
      ctx.showToast(`Não deu para fazer o Excel. ${AGAIN}`);
    }
  });

  document.getElementById('modalDownloadCsvBtn')?.addEventListener('click', () => {
    const data = resolveScopedData();
    if (warnIfEmpty(data.rows)) return;
    try {
      exportCSV(data.rows, { includeSummary: true });
      ctx.showToast('CSV baixado');
    } catch {
      ctx.showToast(`Não deu para fazer o CSV. ${AGAIN}`);
    }
  });

  document.getElementById('modalDownloadIcsBtn')?.addEventListener('click', () => {
    const data = resolveScopedData();
    try {
      const events = buildCalendarEventsFromEntries(data.rows, data.remainingMap, ctx.getSettings());
      downloadIcsEvents(events);
      ctx.showToast(events.length === 1 ? '1 data pronta para a agenda' : `${events.length} datas prontas para a agenda`);
    } catch {
      ctx.showToast('Não há folga marcada nem prazo para pôr na agenda');
    }
  });

  document.getElementById('modalDownloadJsonBtn')?.addEventListener('click', async () => {
    const { chrono } = ctx.getExportContext();
    const code = await computeIntegrityDigest(chrono, ctx.getSettings(), 'Cópia de segurança completa');
    exportJSONBackup(ctx.getSettings(), ctx.getEntries(), code);
    ctx.showToast('Cópia salva neste aparelho');
  });

  document.getElementById('exportModalImportJsonInput')?.addEventListener('change', (e) => {
    ctx.onImportJsonEvent(e);
  });

  return {
    openExportModal,
    closeExportModal,
    refreshExportPreview,
    triggerNativePrint
  };
}
