import {
  BRAZIL_UFS,
  ENTRY_CATEGORIES,
  STORAGE_KEYS,
  addDaysToISO,
  escapeHtml,
  formatDateBR,
  generateUUID,
  getLeaveStage,
  getLocalDateISO,
  getWeekdayShortBR,
  isValidISODate,
  isWeekendISO
} from './config.js';
import { fetchHolidaysForYear, getHolidayBridgeOpportunity, getHolidayNameForDate, getRecentUnloggedHolidays, isHolidayAlreadyInEntries } from './holidays.js';
import { clearPendingRulePreset, loadPendingRulePreset } from './pwa.js';
import { getLastManualCredit, loadPunchMemory, savePunchMemory } from './quick-entry.js';
import { SECTOR_CATALOG, UNION_CATALOG, findSectorByCode, findUnionByCode } from './rules-catalog.js';
import { applyMultiplierToMinutes, computePunchBalance, formatHHMM, formatMultiplier, isInitialBalanceEntry, maskPrivacyHours, parseDurationToMinutes } from './time.js';
import {
  clearAllInlineErrors,
  clearInlineFieldError,
  closeAnimatedModal,
  isLayerOpen,
  openAnimatedModal,
  renderLucideIcons,
  setAccordionOpen,
  syncSlidingTabs,
  triggerInlineFieldError
} from './ui-motion.js';

/**
 * Executa operação assíncrona travando apenas o botão acionado.
 */
export async function runWithButtonLoading(btn, loadingHtml, fn) {
  if (!btn || btn.dataset.busy === '1') return;
  btn.dataset.busy = '1';
  btn.disabled = true;
  const originalHtml = btn.innerHTML;
  if (loadingHtml) btn.innerHTML = loadingHtml;
  try {
    return await fn();
  } finally {
    btn.disabled = false;
    btn.dataset.busy = '0';
    btn.innerHTML = originalHtml;
    renderLucideIcons(btn);
  }
}

export function createModalManager(ctx) {
  let confirmResolver = null;
  let lastFocusedEl = null;
  let confirmLastFocusedEl = null;

  let holidayYear = new Date().getFullYear();
  let holidayFilter = 'all'; // 'all' | 'upcoming' | 'available'
  let currentHolidayList = [];
  const selectedHolidayDates = new Set();
  const externalModals = [];
  let entryDateMode = 'single'; // 'single' | 'multi'
  const multiDaySelected = new Set();
  let calViewYear = new Date().getFullYear();
  let calViewMonth = new Date().getMonth();
  let calHolidayDates = new Set();

  function captureLastFocus() {
    lastFocusedEl = document.activeElement;
  }

  function focusDesktopOnly(el) {
    if (typeof window !== 'undefined' && window.innerWidth >= 768) {
      el?.focus();
    }
  }

  function restoreLastFocus() {
    if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) {
      document.activeElement.blur();
    }
    if (lastFocusedEl && lastFocusedEl !== document.body && typeof lastFocusedEl.focus === 'function') {
      lastFocusedEl.focus();
    }
    lastFocusedEl = null;
  }

  function getOpenModalElement() {
    const ids = ['confirmModal', 'writeOffModal', 'initialSetupModal', 'shortcutsModal', 'entryIntentModal', 'entryModal', 'holidaysModal', 'settingsModal', ...externalModals.map((m) => m.id)];
    // A que foi aberta por último é a que está por cima
    return ids.map((id) => document.getElementById(id)).filter((el) => isLayerOpen(el))
      .sort((a, b) => Number(b.dataset.shOpenSeq || 0) - Number(a.dataset.shOpenSeq || 0))[0] || null;
  }

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const modal = getOpenModalElement();
    if (!modal) return;

    const focusables = Array.from(
      modal.querySelectorAll(
        'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
      )
    ).filter((el) => el.offsetParent !== null);
    if (!focusables.length) return;

    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && (document.activeElement === first || !focusables.includes(document.activeElement))) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (document.activeElement === last || !modal.contains(document.activeElement))) {
      e.preventDefault();
      first.focus();
    }
  });

  // ==================== MODAL PRÓPRIO DE CONFIRMAÇÃO ====================
  function confirmDialog({
    title = 'Confirmar ação',
    message = 'Deseja continuar?',
    confirmText = 'Confirmar',
    cancelText = 'Cancelar',
    variant = 'danger'
  } = {}) {
    return new Promise((resolve) => {
      confirmLastFocusedEl = document.activeElement;
      confirmResolver = resolve;

      const modal = document.getElementById('confirmModal');
      const okBtn = document.getElementById('confirmOkBtn');
      const cancelBtn = document.getElementById('confirmCancelBtn');
      const iconBox = document.getElementById('confirmIconBox');

      document.getElementById('confirmTitle').textContent = title;
      document.getElementById('confirmMessage').textContent = message;
      okBtn.textContent = confirmText;
      cancelBtn.textContent = cancelText;

      if (variant === 'danger') {
        okBtn.className = 'sh-touch-h44 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold transition focus:outline-none focus:ring-2 focus:ring-rose-500';
        iconBox.className = 'w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0';
      } else if (variant === 'warning') {
        okBtn.className = 'sh-touch-h44 px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold transition focus:outline-none focus:ring-2 focus:ring-amber-500';
        iconBox.className = 'w-10 h-10 rounded-xl bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0';
      } else {
        okBtn.className = 'sh-touch-h44 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition focus:outline-none focus:ring-2 focus:ring-indigo-500';
        iconBox.className = 'w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0';
      }

      openAnimatedModal(modal);
      renderLucideIcons(modal);
      cancelBtn.focus();
    });
  }

  function resolveConfirm(result) {
    const modal = document.getElementById('confirmModal');
    closeAnimatedModal(modal);
    if (confirmLastFocusedEl && confirmLastFocusedEl !== document.body && typeof confirmLastFocusedEl.focus === 'function') {
      confirmLastFocusedEl.focus();
    }
    confirmLastFocusedEl = null;
    if (confirmResolver) {
      const fn = confirmResolver;
      confirmResolver = null;
      fn(result);
    }
  }

  document.getElementById('confirmCancelBtn').addEventListener('click', () => resolveConfirm(false));
  document.getElementById('confirmOkBtn').addEventListener('click', () => resolveConfirm(true));
  document.getElementById('confirmModal').addEventListener('click', (e) => {
    if (e.target.id === 'confirmModal') resolveConfirm(false);
  });

  // ==================== MODAL DE ATALHOS DE TECLADO ====================
  function openShortcutsModal() {
    lastFocusedEl = document.activeElement;
    const modal = document.getElementById('shortcutsModal');
    if (!modal) return;
    openAnimatedModal(modal);
    document.body.classList.add('overflow-hidden');
    renderLucideIcons(modal);
    document.getElementById('confirmShortcutsModalBtn')?.focus();
  }

  function closeShortcutsModal() {
    const modal = document.getElementById('shortcutsModal');
    if (!modal) return;
    closeAnimatedModal(modal);
    document.body.classList.remove('overflow-hidden');
    restoreLastFocus();
  }

  document.getElementById('openShortcutsBtn')?.addEventListener('click', openShortcutsModal);
  document.getElementById('closeShortcutsModalBtn')?.addEventListener('click', closeShortcutsModal);
  document.getElementById('confirmShortcutsModalBtn')?.addEventListener('click', closeShortcutsModal);
  document.getElementById('shortcutsModal')?.addEventListener('click', (e) => {
    if (e.target.id === 'shortcutsModal') closeShortcutsModal();
  });

  // ==================== MENU RÁPIDO DE INTENÇÃO + MODAL DE LANÇAMENTO (HH:MM) ====================
  let entryModalContext = { source: 'intent', isEditing: false };

  function getActiveEntryType() {
    return document.getElementById('entryTypeValue')?.value === 'debit' ? 'debit' : 'credit';
  }

  function setActiveEntryType(typeVal) {
    const type = typeVal === 'debit' ? 'debit' : 'credit';
    const hiddenEl = document.getElementById('entryTypeValue');
    if (hiddenEl) hiddenEl.value = type;
    const editTypeSel = document.getElementById('entryEditTypeSelect');
    if (editTypeSel) editTypeSel.value = type;
    return type;
  }

  function resolveEntryModalTitle(type, isEditing, source) {
    if (isEditing) return 'Editar lançamento';
    if (source === 'holiday') return 'Lançar feriado';
    if (source === 'simulator' || source === 'bridge' || source === 'expiring') return 'Agendar folga';
    return type === 'debit' ? 'Registrar folga' : 'Registrar horas ganhas';
  }

  function openEntryIntentModal() {
    lastFocusedEl = document.activeElement;
    const modal = document.getElementById('entryIntentModal');
    if (!modal) {
      openEntryModal(null, false, { source: 'intent' });
      return;
    }
    openAnimatedModal(modal);
    renderLucideIcons(modal);
    focusDesktopOnly(document.getElementById('intentCreditBtn'));
  }

  function closeEntryIntentModal({ restoreFocus = true } = {}) {
    const modal = document.getElementById('entryIntentModal');
    if (!isLayerOpen(modal)) return;
    closeAnimatedModal(modal);
    if (restoreFocus) restoreLastFocus();
  }

  document.getElementById('closeEntryIntentBtn')?.addEventListener('click', () => closeEntryIntentModal({ restoreFocus: true }));
  document.getElementById('entryIntentModal')?.addEventListener('click', (e) => {
    if (e.target.id === 'entryIntentModal') closeEntryIntentModal({ restoreFocus: true });
  });
  document.getElementById('intentCreditBtn')?.addEventListener('click', () => {
    closeEntryIntentModal({ restoreFocus: false });
    openEntryModal({ type: 'credit' }, false, { source: 'intent' });
  });
  document.getElementById('intentDebitBtn')?.addEventListener('click', () => {
    closeEntryIntentModal({ restoreFocus: false });
    openEntryModal({ type: 'debit', category: 'time_off' }, false, { source: 'intent' });
  });

  function syncCategoryOptionsForType(type, preferredCategory = null) {
    const catSel = document.getElementById('entryCategory');
    const options = Object.entries(ENTRY_CATEGORIES)
      .filter(([, meta]) => meta.type === 'both' || meta.type === type)
      .map(([key, meta]) => `<option value="${key}">${escapeHtml(meta.label)}</option>`);
    catSel.innerHTML = options.join('');

    if (preferredCategory && Array.from(catSel.options).some((o) => o.value === preferredCategory)) {
      catSel.value = preferredCategory;
    } else {
      catSel.value = type === 'credit' ? 'overtime' : 'time_off';
    }
  }

  function syncFocusedFormModeUI(type, { isEditing = false, source = 'intent', date = '' } = {}) {
    const isCredit = type === 'credit';
    const isHolidayLocked = !isEditing && source === 'holiday';

    document.getElementById('entryModalTitle').textContent = resolveEntryModalTitle(type, isEditing, source);

    const backBtn = document.getElementById('backToEntryIntentBtn');
    const showBack = !isEditing && source === 'intent';
    if (backBtn) {
      backBtn.classList.toggle('hidden', !showBack);
      backBtn.classList.toggle('inline-flex', showBack);
    }

    const ctxBadge = document.getElementById('entryContextBadge');
    const ctxText = document.getElementById('entryContextBadgeText');
    if (ctxBadge && ctxText) {
      ctxBadge.classList.toggle('hidden', !isHolidayLocked);
      ctxBadge.classList.toggle('flex', isHolidayLocked);
      if (isHolidayLocked) {
        const dStr = date || document.getElementById('entryDate')?.value || getLocalDateISO();
        ctxText.textContent = `${formatDateBR(dStr)} • ${ENTRY_CATEGORIES.holiday.label}`;
      }
    }

    const dateCatGrid = document.getElementById('entryDateCatGrid');
    const dateShortcutsRow = document.getElementById('entryDateShortcutsRow');
    const dateWrapper = document.getElementById('entryDateWrapper');
    const catWrapper = document.getElementById('entryCategoryWrapper');
    if (dateCatGrid) dateCatGrid.classList.toggle('hidden', isHolidayLocked);
    if (dateShortcutsRow) dateShortcutsRow.classList.toggle('hidden', isHolidayLocked);

    // No modo Folga novo/agendado, mantém apenas categoria padrão time_off ocultando o select; em Edição/Crédito exibe
    const showCategoryField = !isHolidayLocked && (isCredit || isEditing);
    if (catWrapper) catWrapper.classList.toggle('hidden', !showCategoryField);
    if (dateWrapper) dateWrapper.classList.toggle('sm:col-span-2', !showCategoryField);

    syncRepeatLastButton(isCredit && !isEditing && source === 'intent');
    document.getElementById('expiryFieldWrapper').classList.toggle('hidden', !isCredit);
    document.getElementById('entryEditTypeWrapper')?.classList.toggle('hidden', !isEditing);

    const advToggleLabel = document.getElementById('entryAdvancedToggleLabel');
    if (advToggleLabel) {
      advToggleLabel.textContent = isCredit
        ? 'Mais opções (bônus, status, prazo e notas)'
        : (isEditing ? 'Mais opções (tipo, status e notas)' : 'Mais opções (status e observações)');
    }

    const modeToggle = document.getElementById('entryDateModeToggle');
    const allowMulti = !isCredit && !isEditing;
    modeToggle?.classList.toggle('hidden', !allowMulti);
    if (!allowMulti) {
      setEntryDateMode('single', { animate: false });
    } else if (entryDateMode === 'multi') {
      requestAnimationFrame(() => {
        const multiBtn = document.getElementById('entryMultiDayBtn');
        if (modeToggle && multiBtn) syncSlidingTabs(modeToggle, multiBtn, { animate: false });
      });
    } else {
      requestAnimationFrame(() => {
        const singleBtn = document.getElementById('entrySingleDayBtn');
        if (modeToggle && singleBtn) syncSlidingTabs(modeToggle, singleBtn, { animate: false });
      });
    }
  }

  function syncRepeatLastButton(isAllowed) {
    const last = isAllowed ? getLastManualCredit(ctx.getEntries()) : null;
    document.getElementById('repeatLastBtn').className = last ? 'sh-fa-repeat' : 'hidden';
    if (!last) return;
    const duration = formatHHMM(last.workedMinutes);
    document.getElementById('repeatLastText').textContent =
      `${ctx.isPrivacyMode() ? maskPrivacyHours(duration) : duration}, ${last.title}`;
  }

  // Preenche como o último crédito, com a data de hoje; quem salva é a pessoa
  document.getElementById('repeatLastBtn').addEventListener('click', () => {
    const last = getLastManualCredit(ctx.getEntries());
    if (!last) return;
    const catSel = document.getElementById('entryCategory');
    catSel.value = last.category;
    catSel.dispatchEvent(new Event('change'));
    clearInlineFieldError('entryDurationWrap');
    setDurationParts(last.workedMinutes);
    document.getElementById('entryTitle').value = last.title;
    applyEntryDateShortcut(getLocalDateISO());
    ctx.showToast('Preenchido como o último. Confira e salve.');
  });

  async function ensureCalendarMonthHolidays() {
    const year = calViewYear;
    try {
      const uf = ctx.getSettings().stateUf || localStorage.getItem(STORAGE_KEYS.HOLIDAY_UF) || 'SP';
      const res = await fetchHolidaysForYear(year, uf, false);
      if (year !== calViewYear) return; // já está em outro ano: vale a busca mais nova
      calHolidayDates = new Set((res?.items || []).map((h) => h.date));
    } catch {
      calHolidayDates = new Set();
    }
    if (entryDateMode === 'multi') {
      renderMultiDayCalendar();
    }
  }

  function renderMultiDayCalendar() {
    const grid = document.getElementById('multiDayCalendarGrid');
    const label = document.getElementById('calMonthLabel');
    const chipsContainer = document.getElementById('multiDayChipsContainer');
    if (!grid || !label || !chipsContainer) return;

    const refDate = new Date(calViewYear, calViewMonth, 1);
    label.textContent = refDate.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });

    const firstWeekday = refDate.getDay();
    const daysInMonth = new Date(calViewYear, calViewMonth + 1, 0).getDate();
    const cells = [];

    for (let i = 0; i < firstWeekday; i += 1) {
      cells.push('<span aria-hidden="true"></span>');
    }

    const mmStr = String(calViewMonth + 1).padStart(2, '0');
    for (let day = 1; day <= daysInMonth; day += 1) {
      const ddStr = String(day).padStart(2, '0');
      const iso = `${calViewYear}-${mmStr}-${ddStr}`;
      const dow = new Date(calViewYear, calViewMonth, day).getDay();
      const isWeekend = dow === 0 || dow === 6;
      const isSelected = multiDaySelected.has(iso);
      const isHoliday = calHolidayDates.has(iso);

      const btnCls = isSelected
        ? 'min-h-[40px] w-full rounded-xl bg-rose-600 text-white font-bold text-xs flex flex-col items-center justify-center gap-0.5 transition'
        : isWeekend
          ? 'min-h-[40px] w-full rounded-xl bg-white/80 dark:bg-slate-900/70 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-slate-500 dark:text-slate-400 font-medium text-xs flex flex-col items-center justify-center gap-0.5 transition'
          : 'min-h-[40px] w-full rounded-xl bg-white dark:bg-slate-900 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-slate-800 dark:text-slate-100 font-semibold text-xs flex flex-col items-center justify-center gap-0.5 border border-slate-200/70 dark:border-slate-700/70 transition';

      const dotHtml = isHoliday
        ? `<span aria-hidden="true" class="w-1.5 h-1.5 rounded-full ${isSelected ? 'bg-white' : 'bg-amber-500'}"></span>`
        : '<span aria-hidden="true" class="w-1.5 h-1.5"></span>';

      cells.push(`
        <button type="button" data-cal-iso="${iso}" aria-pressed="${isSelected}" aria-label="${formatDateBR(iso)}" class="${btnCls}">
          <span>${day}</span>
          ${dotHtml}
        </button>
      `);
    }
    grid.innerHTML = cells.join('');

    const sortedDates = [...multiDaySelected].sort();
    chipsContainer.innerHTML = sortedDates.map((iso) => {
      const shortLabel = `${getWeekdayShortBR(iso)} ${formatDateBR(iso).slice(0, 5)}`;
      return `
        <button type="button" data-remove-cal-iso="${iso}" aria-label="Remover ${shortLabel}" class="inline-flex items-center gap-1 min-h-[32px] px-2.5 py-1 rounded-full bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-semibold hover:bg-rose-100 dark:hover:bg-rose-950/60 transition">
          <span>${escapeHtml(shortLabel)}</span>
          <span aria-hidden="true" class="font-bold">×</span>
        </button>
      `;
    }).join('');
  }

  function setEntryDateMode(mode, { animate = true } = {}) {
    const nextMode = (mode === 'multi' && !entryModalContext.isEditing && getActiveEntryType() === 'debit')
      ? 'multi'
      : 'single';
    entryDateMode = nextMode;
    const isMulti = nextMode === 'multi';

    document.getElementById('entryDateFieldWrap')?.classList.toggle('hidden', isMulti);
    document.getElementById('entryMultiDayBox')?.classList.toggle('hidden', !isMulti);
    const dateInput = document.getElementById('entryDate');
    if (dateInput) dateInput.required = !isMulti;

    const toggleBar = document.getElementById('entryDateModeToggle');
    const singleBtn = document.getElementById('entrySingleDayBtn');
    const multiBtn = document.getElementById('entryMultiDayBtn');
    if (singleBtn && multiBtn) {
      singleBtn.setAttribute('aria-selected', String(!isMulti));
      multiBtn.setAttribute('aria-selected', String(isMulti));
      singleBtn.className = !isMulti
        ? 't-tab min-h-[38px] py-1.5 rounded-lg text-slate-900 dark:text-white font-semibold text-center'
        : 't-tab min-h-[38px] py-1.5 rounded-lg text-slate-600 dark:text-slate-300 font-medium text-center';
      multiBtn.className = isMulti
        ? 't-tab min-h-[38px] py-1.5 rounded-lg text-slate-900 dark:text-white font-semibold text-center'
        : 't-tab min-h-[38px] py-1.5 rounded-lg text-slate-600 dark:text-slate-300 font-medium text-center';
      if (toggleBar && !toggleBar.classList.contains('hidden')) {
        requestAnimationFrame(() => syncSlidingTabs(toggleBar, isMulti ? multiBtn : singleBtn, { animate }));
      }
    }

    if (isMulti) {
      renderMultiDayCalendar();
      void ensureCalendarMonthHolidays();
    }
    updateEntryComputedPreview();
  }

  function getActiveMultiplierForForm() {
    const type = getActiveEntryType();
    if (type !== 'credit') return 1.0;

    const settings = ctx.getSettings();
    const preset = document.getElementById('entryRulePreset').value;
    if (preset === 'union_holiday') return Number(settings.holidayMultiplier) || 1.0;
    if (preset === 'union_overtime') return Number(settings.overtimeMultiplier) || 1.0;
    if (preset === 'custom') {
      const val = parseFloat(document.getElementById('entryCustomMultiplier').value);
      return Number.isFinite(val) && val > 0 ? val : 1.0;
    }
    return parseFloat(preset) || 1.0;
  }

  const CHIP_ACTIVE_CLS = 'duration-chip min-h-[44px] px-1 rounded-xl border border-indigo-500 bg-indigo-50 text-indigo-700 dark:border-indigo-400 dark:bg-indigo-950/60 dark:text-indigo-200 ring-1 ring-indigo-500/40 text-xs font-semibold whitespace-nowrap flex items-center justify-center transition';
  const CHIP_INACTIVE_CLS = 'duration-chip min-h-[44px] px-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap flex items-center justify-center transition';
  const DATE_SHORTCUT_ACTIVE_CLS = 'px-2.5 py-1 rounded-lg border border-indigo-500 bg-indigo-50 text-indigo-700 dark:border-indigo-400 dark:bg-indigo-950/60 dark:text-indigo-200 text-xs font-semibold transition';
  const DATE_SHORTCUT_INACTIVE_CLS = 'px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition';

  function setDurationParts(totalMinutes) {
    const safeMins = Math.max(0, Math.round(Number(totalMinutes) || 0));
    const hh = Math.min(999, Math.floor(safeMins / 60));
    const mm = safeMins % 60;
    document.getElementById('entryHoursPart').value = String(hh).padStart(2, '0');
    document.getElementById('entryMinutesPart').value = String(mm).padStart(2, '0');
  }

  function syncEntryTitlePlaceholder(typeVal = null) {
    const titleInput = document.getElementById('entryTitle');
    if (!titleInput) return;
    const type = typeVal || getActiveEntryType();
    titleInput.placeholder = type === 'debit'
      ? 'Ex.: Consulta médica ou emenda de feriado'
      : 'Ex.: Plantão de feriado ou hora extra';
  }

  /** Horas e minutos digitados; minutos acima de 59 viram horas. */
  function readEntryDuration() {
    const hours = Math.min(999, Math.max(0, parseInt(document.getElementById('entryHoursPart').value, 10) || 0));
    const minutes = Math.min(999, Math.max(0, parseInt(document.getElementById('entryMinutesPart').value, 10) || 0));
    return Math.min(999 * 60 + 59, hours * 60 + minutes);
  }

  /** Avisa antes de salvar folga em dia que já tem folga ou que deixa o saldo negativo. */
  async function confirmLeaveWarnings(dates, minutesPerDay, existingItem = null) {
    const others = ctx.getEntries().filter((e) => e.id !== existingItem?.id);
    const repeated = dates.filter((d) => d !== existingItem?.date
      && others.some((e) => e.type === 'debit' && e.category === 'time_off' && e.date === d));
    const sum = (list) => list.reduce((acc, e) => acc + (e.type === 'debit' ? -1 : 1) * (Number(e.minutes) || 0), 0);
    const before = sum(existingItem ? [...others, existingItem] : others);
    const after = sum(others) - minutesPerDay * dates.length;
    const notes = [];
    if (repeated.length) {
      const shown = repeated.slice(0, 3).map((d) => formatDateBR(d)).join(', ');
      notes.push(`Você já tem folga em ${shown}${repeated.length > 3 ? ` e mais ${repeated.length - 3}` : ''}.`);
    }
    if (after < 0 && before >= 0) {
      notes.push(ctx.isPrivacyMode?.() ? 'Seu saldo previsto vai ficar negativo.' : `Seu saldo previsto vai ficar em ${formatHHMM(after, true)}.`);
    }
    if (!notes.length) return true;
    return confirmDialog({
      title: repeated.length ? 'Já tem folga nesse dia' : 'Essa folga passa do seu saldo',
      message: `${notes.join(' ')} Quer salvar mesmo assim?`,
      confirmText: 'Salvar mesmo assim',
      cancelText: 'Voltar e revisar',
      variant: 'warning'
    });
  }

  function syncEntryDateShortcutsUI() {
    const val = document.getElementById('entryDate')?.value || '';
    const today = getLocalDateISO();
    const yesterday = addDaysToISO(today, -1);
    const todayBtn = document.getElementById('entryDateTodayBtn');
    const yesterdayBtn = document.getElementById('entryDateYesterdayBtn');
    if (todayBtn) {
      const isToday = val === today;
      todayBtn.className = isToday ? DATE_SHORTCUT_ACTIVE_CLS : DATE_SHORTCUT_INACTIVE_CLS;
      todayBtn.setAttribute('aria-pressed', String(isToday));
    }
    if (yesterdayBtn) {
      const isYesterday = val === yesterday;
      yesterdayBtn.className = isYesterday ? DATE_SHORTCUT_ACTIVE_CLS : DATE_SHORTCUT_INACTIVE_CLS;
      yesterdayBtn.setAttribute('aria-pressed', String(isYesterday));
    }
  }

  function syncDurationQuickChipsSelection(baseMins) {
    const dailyMins = Number(ctx.getSettings().dailyMinutes) || 480;
    const halfMins = Math.round(dailyMins / 2);
    const fullBtn = document.getElementById('fillJourneyBtn');
    const halfBtn = document.getElementById('fillHalfJourneyBtn');
    const matchedFull = baseMins === dailyMins;
    const matchedHalf = !matchedFull && baseMins === halfMins;

    document.querySelectorAll('#durationQuickChips [data-quick-mins]').forEach((btn) => {
      const target = Number(btn.dataset.quickMins);
      const isMatch = !matchedFull && !matchedHalf && baseMins === target;
      btn.className = isMatch ? CHIP_ACTIVE_CLS : CHIP_INACTIVE_CLS;
      btn.setAttribute('aria-pressed', String(isMatch));
    });

    if (halfBtn) {
      halfBtn.className = matchedHalf
        ? CHIP_ACTIVE_CLS.replace('text-xs', 'text-xs')
        : CHIP_INACTIVE_CLS.replace('text-xs', 'text-xs');
      halfBtn.setAttribute('aria-pressed', String(matchedHalf));
    }
    if (fullBtn) {
      fullBtn.className = matchedFull ? CHIP_ACTIVE_CLS : CHIP_INACTIVE_CLS;
      fullBtn.setAttribute('aria-pressed', String(matchedFull));
    }
  }

  function updateEntryComputedPreview() {
    // Vários dias: cada um vira previsto ou realizado pela própria data
    const statusNow = document.getElementById('entryStatus').value;
    const hasPlannedDay = entryDateMode === 'multi'
      ? [...multiDaySelected].some((iso) => iso > getLocalDateISO()) || (multiDaySelected.size > 0 && statusNow === 'planned')
      : statusNow === 'planned';
    document.getElementById('entryLeaveStageWrapper')?.classList.toggle('hidden', getActiveEntryType() !== 'debit' || !hasPlannedDay);
    const type = getActiveEntryType();
    const multWrapper = document.getElementById('multiplierWrapper');
    const customBox = document.getElementById('customMultiplierBox');
    const preset = document.getElementById('entryRulePreset').value;
    const isEditing = Boolean(document.getElementById('entryId')?.value);

    multWrapper.classList.toggle('hidden', type !== 'credit');
    customBox.classList.toggle('hidden', type !== 'credit' || preset !== 'custom');
    customBox.classList.toggle('flex', type === 'credit' && preset === 'custom');

    const baseMins = readEntryDuration();
    syncDurationQuickChipsSelection(baseMins);
    syncEntryDateShortcutsUI();
    if (!document.getElementById('punchCalcPanel').classList.contains('hidden')) updatePunchCalcPreview();

    const liveSummary = document.getElementById('entryLiveRuleSummary');
    const liveSub = document.getElementById('entryLiveRuleSub');
    const submitBtn = document.getElementById('entrySubmitBtn');
    const statusVal = document.getElementById('entryStatus')?.value || 'realized';

    if (type === 'credit') {
      const mult = getActiveMultiplierForForm();
      const creditedMins = getEntryMinutes(type, baseMins, mult);
      const formattedCredited = formatHHMM(creditedMins, true);
      document.getElementById('entryComputedPreview').textContent =
        `Trabalhado ${formatHHMM(baseMins)} × ${formatMultiplier(mult)} = ${formattedCredited}`;

      if (liveSummary) {
        liveSummary.innerHTML = `Vai entrar <strong class="font-mono font-bold text-emerald-700 dark:text-emerald-400">${escapeHtml(formattedCredited)}</strong> no banco`;
      }
      if (liveSub) {
        const expVal = document.getElementById('entryExpiry')?.value;
        const subParts = [];
        if (mult !== 1) subParts.push(`Regra ${formatMultiplier(mult)}`);
        if (expVal) subParts.push(`Vence em ${formatDateBR(expVal)}`);
        if (statusVal === 'planned') subParts.push('Previsto');
        liveSub.textContent = subParts.join(' • ');
        liveSub.classList.toggle('hidden', subParts.length === 0);
      }
      if (submitBtn && submitBtn.dataset.busy !== '1') {
        submitBtn.disabled = false;
        submitBtn.textContent = baseMins === 0
          ? 'Escolha a duração'
          : (isEditing ? `Atualizar ${formattedCredited}` : `Salvar ${formattedCredited}`);
      }
    } else if (entryDateMode === 'multi' && !isEditing) {
      const count = multiDaySelected.size;
      const totalDebit = count * baseMins;
      const formattedTotal = formatHHMM(-totalDebit, true);
      const multiSummary = document.getElementById('multiDaySummaryText');
      if (multiSummary) {
        multiSummary.textContent = count === 0
          ? 'Selecione ao menos 1 dia no calendário.'
          : `${count} ${count === 1 ? 'dia selecionado' : 'dias selecionados'} • Vai descontar ${formattedTotal} do banco`;
      }
      if (liveSummary) {
        liveSummary.innerHTML = count === 0
          ? 'Selecione os dias da folga acima'
          : `${count} dias • Vai descontar <strong class="font-mono font-bold text-rose-600 dark:text-rose-400">${escapeHtml(formattedTotal)}</strong> do banco`;
      }
      if (liveSub) {
        liveSub.textContent = count > 0 ? `${formatHHMM(baseMins)} por dia` : '';
        liveSub.classList.toggle('hidden', count === 0);
      }
      if (submitBtn && submitBtn.dataset.busy !== '1') {
        submitBtn.disabled = count === 0;
        submitBtn.textContent = count === 0
          ? 'Selecione ao menos 1 dia'
          : `Registrar ${count} ${count === 1 ? 'folga' : 'folgas'} (${formattedTotal})`;
      }
    } else {
      const formattedDebit = formatHHMM(-getEntryMinutes(type, baseMins, 1.0), true);
      if (liveSummary) {
        liveSummary.innerHTML = `Vai descontar <strong class="font-mono font-bold text-rose-600 dark:text-rose-400">${escapeHtml(formattedDebit)}</strong> do banco`;
      }
      if (liveSub) {
        const subText = statusVal === 'planned' ? 'Folga prevista: só desconta do seu saldo quando for realizada' : '';
        liveSub.textContent = subText;
        liveSub.classList.toggle('hidden', !subText);
      }
      if (submitBtn && submitBtn.dataset.busy !== '1') {
        submitBtn.disabled = false;
        submitBtn.textContent = isEditing
          ? `Atualizar folga (${formattedDebit})`
          : `Registrar folga (${formattedDebit})`;
      }
    }
  }

  function setEntryAdvancedOpen(isOpen) {
    const advBox = document.getElementById('entryAdvancedBox');
    const toggleBtn = document.getElementById('toggleEntryAdvancedBtn');
    const chevron = document.getElementById('entryAdvancedChevron');
    advBox?.classList.toggle('is-open', Boolean(isOpen));
    toggleBtn?.setAttribute('aria-expanded', String(Boolean(isOpen)));
    chevron?.classList.toggle('rotate-180', Boolean(isOpen));
  }

  // Se o servidor gravou mas respondeu com erro, salvar de novo repete o número e não conta as horas em dobro
  const draftIds = new Map();
  function draftId(key) {
    if (!draftIds.has(key)) draftIds.set(key, generateUUID());
    return draftIds.get(key);
  }

  let lastEntryDate = '';
  let holidayFilledMins = 0;

  let openedEntry = null; // horas do lançamento em edição e o que o formulário mostrava ao abrir

  /** Horas que entram no banco. Na edição, só refaz a conta se a duração, a regra ou o tipo mudaram. */
  function getEntryMinutes(type, workedMinutes, multiplier) {
    if (openedEntry && openedEntry.type === type && openedEntry.workedMinutes === workedMinutes && openedEntry.multiplier === multiplier) {
      return openedEntry.minutes;
    }
    return type === 'credit' ? applyMultiplierToMinutes(workedMinutes, multiplier) : workedMinutes;
  }

  function openEntryModal(data = null, isEditing = false, context = {}) {
    // Vindo do menu "o que registrar", o foco volta depois para quem abriu o menu
    if (!document.getElementById('entryIntentModal')?.contains(document.activeElement)) {
      lastFocusedEl = document.activeElement;
    }
    const modal = document.getElementById('entryModal');
    clearAllInlineErrors(modal);
    draftIds.clear();
    const settings = ctx.getSettings();
    const source = isEditing ? 'edit' : (context?.source || (data?.category === 'holiday' ? 'holiday' : 'intent'));
    const typeVal = setActiveEntryType(data?.type || 'credit');
    entryModalContext = { source, isEditing };

    document.getElementById('entryForm').reset();
    document.getElementById('entryId').value = isEditing && data?.id ? data.id : '';
    document.getElementById('entryId').dataset.version = (isEditing && data?.updatedAt) || '';
    setActiveEntryType(typeVal);

    const today = getLocalDateISO();
    const targetDate = data?.date || today;
    multiDaySelected.clear();
    calViewYear = Number(targetDate.slice(0, 4)) || new Date().getFullYear();
    calViewMonth = (Number(targetDate.slice(5, 7)) || (new Date().getMonth() + 1)) - 1;
    setEntryDateMode('single', { animate: false });
    document.getElementById('entryDate').value = targetDate;
    document.getElementById('entryTitle').value = data?.title || '';
    document.getElementById('entryStatus').value = data?.status || (targetDate > today ? 'planned' : 'realized');
    lastEntryDate = targetDate;
    document.getElementById('entryNotes').value = data?.notes || '';
    document.getElementById('entryLeaveStage').value = getLeaveStage(data);

    syncEntryTitlePlaceholder(typeVal);
    syncCategoryOptionsForType(typeVal, data?.category || null);
    syncFocusedFormModeUI(typeVal, { isEditing, source, date: targetDate });

    // Hora extra nova abre em 00:00; folga e feriado continuam sugerindo 1 dia
    const startsEmpty = typeVal === 'credit' && document.getElementById('entryCategory').value !== 'holiday';
    const totalMins = isEditing
      ? (Number(data?.workedMinutes) || Number(data?.minutes) || settings.dailyMinutes)
      : (Number(data?.minutes) || (startsEmpty ? 0 : Number(settings.dailyMinutes) || 480));

    holidayFilledMins = 0;
    setDurationParts(totalMins);

    const presetSel = document.getElementById('entryRulePreset');
    if (isEditing && data?.multiplier) {
      const mult = Number(data.multiplier);
      // Compara como número: o valor "2.0" da lista não é igual ao texto "2"
      const fixedOption = Array.from(presetSel.options).find((opt) => Number.parseFloat(opt.value) === mult);
      if (data.category === 'holiday' && mult === Number(settings.holidayMultiplier)) {
        presetSel.value = 'union_holiday';
      } else if (data.category === 'overtime' && mult === Number(settings.overtimeMultiplier)) {
        presetSel.value = 'union_overtime';
      } else if (fixedOption) {
        presetSel.value = fixedOption.value;
      } else {
        presetSel.value = 'custom';
        document.getElementById('entryCustomMultiplier').value = mult;
      }
    } else {
      const cat = document.getElementById('entryCategory').value;
      if (cat === 'holiday') presetSel.value = 'union_holiday';
      else if (cat === 'overtime') presetSel.value = 'union_overtime';
      else presetSel.value = '1.0';
    }

    if (typeVal === 'credit') {
      document.getElementById('entryExpiry').value =
        data?.expiry || (isEditing ? '' : addDaysToISO(document.getElementById('entryDate').value, settings.expiryDays));
    } else {
      document.getElementById('entryExpiry').value = '';
    }

    openedEntry = isEditing && data?.minutes > 0
      ? { type: typeVal, minutes: data.minutes, workedMinutes: totalMins, multiplier: getActiveMultiplierForForm() }
      : null;
    resetPunchCalc(typeVal);
    updateEntryComputedPreview();
    const shouldOpenAdv = Boolean(
      isEditing && (
        data?.notes
        || data?.status === 'planned'
        || presetSel.value === 'custom'
      )
    );
    setEntryAdvancedOpen(shouldOpenAdv);
    document.getElementById('punchCalcPanel')?.classList.add('hidden');
    openAnimatedModal(modal);
    renderLucideIcons(modal);
    focusDesktopOnly(document.getElementById('entryTitle'));
  }

  function closeEntryModal({ restoreFocus = true } = {}) {
    const modal = document.getElementById('entryModal');
    clearAllInlineErrors(modal);
    closeAnimatedModal(modal);
    if (restoreFocus) restoreLastFocus();
  }

  document.getElementById('closeEntryModalBtn').addEventListener('click', () => closeEntryModal({ restoreFocus: true }));
  document.getElementById('backToEntryIntentBtn')?.addEventListener('click', () => {
    closeEntryModal({ restoreFocus: false });
    openEntryIntentModal();
  });
  document.getElementById('entryModal').addEventListener('click', (e) => {
    if (e.target.id === 'entryModal') closeEntryModal({ restoreFocus: true });
  });

  function applyEntryTypeSwitch(nextType) {
    const type = setActiveEntryType(nextType);
    const settings = ctx.getSettings();
    syncEntryTitlePlaceholder(type);
    syncCategoryOptionsForType(type);
    syncFocusedFormModeUI(type, entryModalContext);
    if (type === 'credit') {
      if (!document.getElementById('entryExpiry').value) {
        const baseDate = document.getElementById('entryDate').value || getLocalDateISO();
        document.getElementById('entryExpiry').value = addDaysToISO(baseDate, settings.expiryDays);
      }
      document.getElementById('entryRulePreset').value =
        document.getElementById('entryCategory').value === 'holiday' ? 'union_holiday' : 'union_overtime';
    }
    updateEntryComputedPreview();
  }

  document.getElementById('entryEditTypeSelect')?.addEventListener('change', (e) => {
    applyEntryTypeSwitch(e.target.value);
  });

  document.getElementById('entryCategory').addEventListener('change', (e) => {
    const cat = e.target.value;
    const type = getActiveEntryType();
    if (type !== 'credit') return;
    const presetSel = document.getElementById('entryRulePreset');
    if (cat === 'holiday') presetSel.value = 'union_holiday';
    else if (cat === 'overtime') presetSel.value = 'union_overtime';
    else presetSel.value = '1.0';
    if (!document.getElementById('entryId').value) syncHolidayDuration(cat === 'holiday');
    updateEntryComputedPreview();
  });

  // Ao trocar para "Feriado" sem duração escolhida, sugere 1 dia; ao voltar, desfaz a sugestão
  function syncHolidayDuration(isHoliday) {
    const hh = parseInt(document.getElementById('entryHoursPart').value, 10) || 0;
    const mm = parseInt(document.getElementById('entryMinutesPart').value, 10) || 0;
    const current = hh * 60 + mm;
    if (isHoliday && current === 0) {
      holidayFilledMins = Number(ctx.getSettings().dailyMinutes) || 480;
      setDurationParts(holidayFilledMins);
    } else if (!isHoliday && holidayFilledMins && current === holidayFilledMins) {
      holidayFilledMins = 0;
      setDurationParts(0);
    }
  }

  function applyEntryDateShortcut(targetISO) {
    const dateInput = document.getElementById('entryDate');
    if (!dateInput) return;
    dateInput.value = targetISO;
    const type = getActiveEntryType();
    const isNew = !document.getElementById('entryId').value;
    const settings = ctx.getSettings();
    if (type === 'credit' && targetISO) {
      const expiryInput = document.getElementById('entryExpiry');
      // Na edição, só acompanha a data se o vencimento ainda era o calculado por ela
      if (isNew || (lastEntryDate && expiryInput.value === addDaysToISO(lastEntryDate, settings.expiryDays))) {
        expiryInput.value = addDaysToISO(targetISO, settings.expiryDays);
      }
    }
    if (isNew && targetISO) {
      // O que tem data futura ainda não aconteceu; a pessoa pode mudar em "Mais opções"
      document.getElementById('entryStatus').value = targetISO > getLocalDateISO() ? 'planned' : 'realized';
    }
    lastEntryDate = targetISO;
    updateEntryComputedPreview();
  }

  document.getElementById('entryDateTodayBtn')?.addEventListener('click', () => {
    applyEntryDateShortcut(getLocalDateISO());
  });

  document.getElementById('entryDateYesterdayBtn')?.addEventListener('click', () => {
    applyEntryDateShortcut(addDaysToISO(getLocalDateISO(), -1));
  });

  document.getElementById('entryDate').addEventListener('change', () => {
    applyEntryDateShortcut(document.getElementById('entryDate').value);
  });

  document.getElementById('fillJourneyBtn').addEventListener('click', () => {
    const dMins = Number(ctx.getSettings().dailyMinutes) || 480;
    setDurationParts(dMins);
    updateEntryComputedPreview();
  });

  document.getElementById('fillHalfJourneyBtn')?.addEventListener('click', () => {
    const halfMins = Math.round((Number(ctx.getSettings().dailyMinutes) || 480) / 2);
    setDurationParts(halfMins);
    updateEntryComputedPreview();
  });

  document.querySelectorAll('[data-quick-mins]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mins = Number(btn.dataset.quickMins) || 60;
      setDurationParts(mins);
      updateEntryComputedPreview();
    });
  });

  ['entryHoursPart', 'entryMinutesPart'].forEach((id) => {
    const input = document.getElementById(id);
    input.addEventListener('focus', () => input.select());
    input.addEventListener('input', () => {
      const clean = input.value.replace(/\D/g, '');
      if (input.value !== clean) input.value = clean;
      updateEntryComputedPreview();
    });
    input.addEventListener('blur', () => {
      const val = parseInt(input.value, 10) || 0;
      if (id === 'entryHoursPart') {
        input.value = String(Math.min(999, val)).padStart(2, '0');
      } else {
        // "1h 90min" vira 02:30
        const hoursInput = document.getElementById('entryHoursPart');
        const total = readEntryDuration();
        hoursInput.value = String(Math.floor(total / 60)).padStart(2, '0');
        input.value = String(total % 60).padStart(2, '0');
      }
      updateEntryComputedPreview();
    });
  });
  document.getElementById('entryRulePreset').addEventListener('change', updateEntryComputedPreview);
  document.getElementById('entryCustomMultiplier').addEventListener('input', updateEntryComputedPreview);
  document.getElementById('entryStatus')?.addEventListener('change', updateEntryComputedPreview);
  document.getElementById('entryExpiry')?.addEventListener('change', updateEntryComputedPreview);
  document.getElementById('toggleEntryAdvancedBtn')?.addEventListener('click', () => {
    const isOpen = document.getElementById('entryAdvancedBox')?.classList.contains('is-open');
    setEntryAdvancedOpen(!isOpen);
  });

  let selectedPunchBreakMode = '60'; // '0' | '60' | 'custom'
  let punchMemory = null; // último ponto aplicado nesta conta, neste aparelho
  let punchScopeChosen = false; // a pessoa já respondeu neste formulário

  /** Formulário aberto: parte do último ponto (só em horas ganhas). A saída fica vazia para não valer a de outro dia. */
  function resetPunchCalc(type) {
    punchMemory = type === 'credit' ? loadPunchMemory(ctx.getAccountKey()) : null;
    punchScopeChosen = false;
    selectedPunchBreakMode = punchMemory?.breakMode || '60';
    if (!punchMemory) return;
    document.getElementById('punchIn').value = punchMemory.entryTime;
    document.getElementById('punchOut').value = '';
    if (punchMemory.breakText) document.getElementById('punchCustomBreakInput').value = punchMemory.breakText;
  }

  const isHolidayCredit = () => getActiveEntryType() === 'credit' && document.getElementById('entryCategory').value === 'holiday';

  /** Dia comum de trabalho: em fim de semana e feriado a resposta dos outros dias não serve. */
  function isRegularWorkday() {
    const date = document.getElementById('entryDate').value;
    return Boolean(date) && !isWeekendISO(date) && !getHolidayNameForDate(date, ctx.getSettings().stateUf || 'SP');
  }

  function syncPunchScope() {
    const isCredit = getActiveEntryType() === 'credit';
    document.getElementById('punchScopeBox').classList.toggle('hidden', isHolidayCredit());
    document.getElementById('punchOnlyExtraLabel').textContent = isCredit ? 'Só a hora extra' : 'Só o tempo fora';
    if (punchScopeChosen) return;
    const known = isCredit && isRegularWorkday() ? punchMemory?.wholeDay : null;
    document.getElementById('punchCompareJourney').checked = known === true;
    document.getElementById('punchOnlyExtra').checked = known === false;
  }

  /** true: desconta a jornada; false: conta tudo (feriado sempre conta tudo); null: falta responder. */
  function getPunchWholeDay() {
    if (isHolidayCredit() || document.getElementById('punchOnlyExtra').checked) return false;
    return document.getElementById('punchCompareJourney').checked ? true : null;
  }

  function rememberPunch(wholeDay) {
    if (getActiveEntryType() !== 'credit') return;
    savePunchMemory(ctx.getAccountKey(), {
      entryTime: document.getElementById('punchIn').value,
      breakMode: selectedPunchBreakMode,
      breakText: document.getElementById('punchCustomBreakInput').value.trim(),
      wholeDay: !isHolidayCredit() && isRegularWorkday() ? wholeDay : punchMemory?.wholeDay ?? null
    });
  }

  function getSelectedPunchBreakMinutes() {
    if (selectedPunchBreakMode === '0') return 0;
    if (selectedPunchBreakMode === '60') return 60;
    const raw = document.getElementById('punchCustomBreakInput')?.value?.trim() || '';
    if (!raw) return 0;
    // Número inteiro a partir de 5 é minuto ("30"); abaixo disso continua valendo como horas ("1")
    if (/^\d+$/.test(raw) && Number(raw) >= 5) return Number(raw) <= 720 ? Number(raw) : null;
    return parseDurationToMinutes(raw, { min: 0, max: 720 });
  }

  function syncPunchBreakChipsUI() {
    const customBox = document.getElementById('punchCustomBreakBox');
    customBox?.classList.toggle('hidden', selectedPunchBreakMode !== 'custom');

    document.querySelectorAll('[data-punch-break]').forEach((btn) => {
      const isSelected = btn.dataset.punchBreak === selectedPunchBreakMode;
      btn.className = isSelected
        ? 'sh-touch-h44 px-2 py-1.5 rounded-xl border border-indigo-500 bg-indigo-600 text-white text-xs font-semibold whitespace-nowrap transition'
        : 'sh-touch-h44 px-2 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap transition';
    });
  }

  function getPunchCalcResult() {
    const dailyMinutes = Number(ctx.getSettings().dailyMinutes) || 480;
    const compareWithJourney = getPunchWholeDay() === true;
    const breakMinutes = getSelectedPunchBreakMinutes();
    if (breakMinutes === null) return null; // intervalo ilegível não pode virar "sem intervalo"
    return computePunchBalance({
      entryTime: document.getElementById('punchIn')?.value || '',
      exitTime: document.getElementById('punchOut')?.value || '',
      breakMinutes,
      dailyMinutes,
      compareWithJourney
    });
  }

  function updatePunchCalcPreview() {
    syncPunchScope();
    const hint = document.getElementById('punchJourneyHint');
    if (hint) hint.textContent = formatHHMM(Number(ctx.getSettings().dailyMinutes) || 480);

    const preview = document.getElementById('punchCalcPreview');
    const nextDayBadge = document.getElementById('punchNextDayBadge');
    const entryVal = document.getElementById('punchIn')?.value || '--:--';
    const exitVal = document.getElementById('punchOut')?.value || '--:--';
    const res = getPunchCalcResult();

    nextDayBadge?.classList.toggle('hidden', !res?.crossesMidnight);

    if (!preview) return;
    if (!res) {
      preview.textContent = exitVal === '--:--' ? 'Informe a saída.' : 'Confira a entrada, a saída e o intervalo (ex.: 30 ou 01:00).';
      return;
    }

    const dayNote = res.crossesMidnight ? ' (dia seguinte)' : '';
    const breakNote = res.breakMinutes > 0
      ? ` − ${formatHHMM(res.breakMinutes)} intervalo`
      : ' (sem intervalo)';
    const baseFormula = `${entryVal} às ${exitVal}${dayNote}${breakNote} = ${formatHHMM(res.workedMinutes)}`;

    if (isHolidayCredit()) {
      preview.textContent = `${baseFormula} • feriado conta o tempo todo`;
    } else if (getPunchWholeDay()) {
      if (res.diffMinutes === 0) {
        preview.textContent = `${baseFormula} • Igual à jornada (00:00)`;
      } else {
        const diff = formatHHMM(Math.abs(res.diffMinutes));
        const tag = res.suggestedType === 'credit' ? `passou ${diff} da jornada` : `faltou ${diff} para a jornada`;
        preview.textContent = `${baseFormula} • ${tag}`;
      }
    } else {
      preview.textContent = baseFormula;
    }
  }

  document.getElementById('togglePunchCalcBtn')?.addEventListener('click', () => {
    const panel = document.getElementById('punchCalcPanel');
    const toggleBtn = document.getElementById('togglePunchCalcBtn');
    if (!panel) return;
    const willOpen = panel.classList.contains('hidden');
    panel.classList.toggle('hidden', !willOpen);
    toggleBtn?.setAttribute('aria-expanded', String(willOpen));
    if (willOpen) {
      document.getElementById('punchScopeError').textContent = '';
      syncPunchBreakChipsUI();
      updatePunchCalcPreview();
    }
  });

  document.querySelectorAll('[data-punch-break]').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedPunchBreakMode = btn.dataset.punchBreak || '60';
      syncPunchBreakChipsUI();
      updatePunchCalcPreview();
      if (selectedPunchBreakMode === 'custom') {
        document.getElementById('punchCustomBreakInput')?.focus();
      }
    });
  });

  document.getElementById('punchNowBtn').addEventListener('click', () => {
    const now = new Date();
    document.getElementById('punchOut').value = formatHHMM(now.getHours() * 60 + now.getMinutes());
    updatePunchCalcPreview();
  });

  document.getElementById('punchScopeBox').addEventListener('change', () => {
    punchScopeChosen = true;
    document.getElementById('punchScopeError').textContent = '';
    updatePunchCalcPreview();
  });

  ['punchIn', 'punchOut', 'punchCustomBreakInput'].forEach((id) => {
    document.getElementById(id)?.addEventListener('input', updatePunchCalcPreview);
    document.getElementById(id)?.addEventListener('change', updatePunchCalcPreview);
  });

  document.getElementById('applyPunchCalcBtn')?.addEventListener('click', () => {
    const res = getPunchCalcResult();
    if (!res) {
      ctx.showToast('Informe horários válidos no bate-ponto.');
      return;
    }
    const compareWithJourney = getPunchWholeDay();
    if (compareWithJourney === null) {
      document.getElementById('punchScopeError').textContent = 'Escolha uma das duas opções.';
      document.getElementById('punchCompareJourney').focus();
      return;
    }
    rememberPunch(compareWithJourney);
    const appliedMins = compareWithJourney ? res.durationMinutes : res.workedMinutes;
    if (appliedMins <= 0) {
      ctx.showToast('Diferença igual a 00:00 em relação à jornada.');
      return;
    }

    // Só troca o formulário quando o ponto muda o tipo; senão a categoria e a regra escolhidas ficam
    if (compareWithJourney && res.suggestedType !== getActiveEntryType()) {
      applyEntryTypeSwitch(res.suggestedType);
    }

    clearInlineFieldError('entryDurationWrap', 'entryHoursPart');
    setDurationParts(appliedMins);
    updateEntryComputedPreview();
    document.getElementById('punchCalcPanel')?.classList.add('hidden');
    document.getElementById('togglePunchCalcBtn')?.setAttribute('aria-expanded', 'false');
    ctx.showToast(`Duração preenchida: ${formatHHMM(appliedMins)}`);
  });

  document.getElementById('entrySingleDayBtn')?.addEventListener('click', () => setEntryDateMode('single'));
  document.getElementById('entryMultiDayBtn')?.addEventListener('click', () => setEntryDateMode('multi'));
  document.getElementById('calPrevMonthBtn')?.addEventListener('click', () => {
    const prevYear = calViewYear;
    calViewMonth -= 1;
    if (calViewMonth < 0) {
      calViewMonth = 11;
      calViewYear -= 1;
    }
    renderMultiDayCalendar();
    if (calViewYear !== prevYear) void ensureCalendarMonthHolidays();
  });
  document.getElementById('calNextMonthBtn')?.addEventListener('click', () => {
    const prevYear = calViewYear;
    calViewMonth += 1;
    if (calViewMonth > 11) {
      calViewMonth = 0;
      calViewYear += 1;
    }
    renderMultiDayCalendar();
    if (calViewYear !== prevYear) void ensureCalendarMonthHolidays();
  });
  document.getElementById('multiDayCalendarGrid')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cal-iso]');
    if (!btn) return;
    const iso = btn.dataset.calIso;
    if (!iso) return;
    if (multiDaySelected.has(iso)) multiDaySelected.delete(iso);
    else multiDaySelected.add(iso);
    renderMultiDayCalendar();
    updateEntryComputedPreview();
  });
  document.getElementById('multiDayChipsContainer')?.addEventListener('click', (e) => {
    const chipBtn = e.target.closest('[data-remove-cal-iso]');
    if (!chipBtn) return;
    const iso = chipBtn.dataset.removeCalIso;
    if (!iso) return;
    multiDaySelected.delete(iso);
    renderMultiDayCalendar();
    updateEntryComputedPreview();
  });

  /** Andamento escolhido no formulário; sem escolha, o campo só existe se o lançamento já o tinha. */
  function withLeaveStage(entry, existing = null) {
    const stage = getLeaveStage({ ...entry, leaveStage: document.getElementById('entryLeaveStage').value });
    if (stage || existing?.leaveStage !== undefined) entry.leaveStage = stage;
    return entry;
  }

  // Ano digitado com dois números vira 0026: o lançamento sumiria da ordem, dos prazos e da cópia
  const hasWrongYear = (iso) => !isValidISODate(iso) || iso < '2000-01-01' || iso > '2099-12-31';

  document.getElementById('entryForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const modal = document.getElementById('entryModal');
    clearAllInlineErrors(modal);
    const btn = document.getElementById('entrySubmitBtn');
    const workedMinutes = readEntryDuration();

    if (workedMinutes <= 0) {
      triggerInlineFieldError('entryDurationWrap', 'entryHoursPart', 'Informe uma duração maior que 00:00 (ou use os atalhos abaixo).');
      return;
    }

    const existingId = document.getElementById('entryId').value;
    const existingItem = existingId ? ctx.getEntries().find((x) => x.id === existingId) : null;
    const id = existingId || draftId('lancamento');
    const type = getActiveEntryType();
    const category = document.getElementById('entryCategory').value || (type === 'debit' ? 'time_off' : 'manual');
    const multiplier = type === 'credit' ? getActiveMultiplierForForm() : 1.0;
    const finalMinutes = getEntryMinutes(type, workedMinutes, multiplier);

    const rawTitle = document.getElementById('entryTitle').value.trim();
    const holidayName = category === 'holiday'
      ? getHolidayNameForDate(document.getElementById('entryDate').value, ctx.getSettings().stateUf || 'SP')
      : '';
    const entryTitle = rawTitle || holidayName || ENTRY_CATEGORIES[category]?.label || (type === 'debit' ? 'Folga' : 'Hora extra');

    if (type === 'debit' && !existingId && entryDateMode === 'multi') {
      const chosenDates = [...multiDaySelected].sort();
      if (!chosenDates.length) {
        ctx.showToast('Selecione ao menos 1 dia no calendário.');
        return;
      }
      const status = document.getElementById('entryStatus').value;
      const notes = document.getElementById('entryNotes').value.trim();
      const nowIso = new Date().toISOString();
      if (!(await confirmLeaveWarnings(chosenDates, finalMinutes))) return;
      const batchEntries = chosenDates.map((dateIso) => ({
        id: draftId(`dia:${dateIso}`),
        type: 'debit',
        date: dateIso,
        minutes: finalMinutes,
        workedMinutes,
        multiplier: 1.0,
        category,
        title: entryTitle,
        status: dateIso > getLocalDateISO() ? 'planned' : status,
        expiry: '',
        notes,
        createdAt: nowIso
      })).map((entry) => withLeaveStage(entry));

      await runWithButtonLoading(btn, 'Salvando...', async () => {
        const ok = await ctx.addEntriesBatch(batchEntries);
        if (ok) {
          ctx.showToast(`${batchEntries.length} ${batchEntries.length === 1 ? 'folga registrada' : 'folgas registradas'}`);
          closeEntryModal();
        }
      });
      return;
    }

    const entryDate = document.getElementById('entryDate').value;
    if (!entryDate) {
      triggerInlineFieldError('entryDateFieldWrap', 'entryDate', 'Informe a data do lançamento.');
      return;
    }
    if (hasWrongYear(entryDate)) {
      triggerInlineFieldError('entryDateFieldWrap', 'entryDate', 'Confira o ano da data. Use 4 números, como 2026.');
      return;
    }
    const entryExpiry = type === 'credit' ? document.getElementById('entryExpiry').value : '';
    if (entryExpiry && hasWrongYear(entryExpiry)) {
      setEntryAdvancedOpen(true);
      document.getElementById('entryExpiry').focus();
      ctx.showToast('Confira o ano em "Vence em". Use 4 números, como 2026.');
      return;
    }

    // Detecção de duplicidade: outro registro com a mesma data e mesmo título
    const existingSame = ctx.getEntries().find(
      (x) => x.id !== id && x.date === entryDate && x.title.trim().toLowerCase() === entryTitle.toLowerCase()
    );
    if (existingSame) {
      const proceed = await confirmDialog({
        title: 'Este lançamento já existe?',
        message: `Já existe um lançamento registrado em ${formatDateBR(entryDate)} com o título "${entryTitle}" (${formatHHMM(existingSame.minutes)}). Deseja salvar mesmo assim?`,
        confirmText: 'Salvar mesmo assim',
        cancelText: 'Voltar e revisar',
        variant: 'warning'
      });
      if (!proceed) return;
    } else if (type === 'debit' && category === 'time_off'
      && !(await confirmLeaveWarnings([entryDate], finalMinutes, existingItem))) {
      return;
    }

    const seenVersion = existingId ? document.getElementById('entryId').dataset.version : '';
    const entryObj = {
      ...(seenVersion ? { updatedAt: seenVersion } : {}),
      id,
      type,
      date: entryDate,
      minutes: finalMinutes,
      workedMinutes,
      multiplier,
      category,
      title: entryTitle,
      status: document.getElementById('entryStatus').value,
      expiry: entryExpiry,
      notes: document.getElementById('entryNotes').value.trim(),
      createdAt: existingItem?.createdAt || new Date().toISOString()
    };
    withLeaveStage(entryObj, existingItem);

    await runWithButtonLoading(btn, 'Salvando...', async () => {
      const ok = await ctx.saveEntry(entryObj);
      if (ok) closeEntryModal();
    });
  });

  // ==================== MODAL DE PARÂMETROS & SINDICATO/RAMO ====================
  function populateSettingsSelects() {
    const group = (label, options) => `<optgroup label="${label}">${options}</optgroup>`;
    document.getElementById('settingRule').innerHTML = [
      group('Sindicato ou acordo', UNION_CATALOG.filter((u) => u.code !== 'outro')
        .map((u) => `<option value="union:${u.code}">${escapeHtml(u.name)}</option>`).join('')),
      group('Pela área de trabalho', SECTOR_CATALOG
        .map((s) => `<option value="sector:${s.code}">${escapeHtml(s.label)}</option>`).join('')),
      group('Outra regra', '<option value="custom">Vou preencher eu mesmo</option>')
    ].join('');

    const ufOptions = BRAZIL_UFS.map(
      (u) => `<option value="${u.code}">${u.code} — ${escapeHtml(u.name)}</option>`
    ).join('');
    document.getElementById('settingStateUf').innerHTML = ufOptions;
    document.getElementById('holidayUfSelect').innerHTML = `<option value="NONE">Só nacionais</option>${ufOptions}`;
  }

  function setSettingsAdvancedOpen(isOpen) {
    setAccordionOpen('settingsAdvancedAcc', Boolean(isOpen));
  }

  function updateSettingsRuleSummaryCard() {
    const parsedDaily = parseDurationToMinutes(document.getElementById('settingDailyHHMM')?.value || '', { min: 60, max: 1440 });
    const dailyMins = parsedDaily || Number(ctx.getSettings().dailyMinutes) || 480;
    const otMult = parseFloat(document.getElementById('settingOvertimeMult')?.value) || 1.0;
    const holMult = parseFloat(document.getElementById('settingHolidayMult')?.value) || 1.0;
    const expDays = parseInt(document.getElementById('settingExpiryDays')?.value, 10) || 180;

    const otOneHour = applyMultiplierToMinutes(60, otMult);
    const holOneDay = applyMultiplierToMinutes(dailyMins, holMult);

    const elJourney = document.getElementById('ruleSummaryJourney');
    const elExpiry = document.getElementById('ruleSummaryExpiry');
    const elOvertime = document.getElementById('ruleSummaryOvertime');
    const elHoliday = document.getElementById('ruleSummaryHoliday');
    const otHint = document.getElementById('overtimeMultHint');
    const holHint = document.getElementById('holidayMultHint');

    if (elJourney) elJourney.textContent = `${formatHHMM(dailyMins)}/dia`;
    if (elExpiry) elExpiry.textContent = `${expDays} dias`;
    if (elOvertime) elOvertime.textContent = `1h → ${formatHHMM(otOneHour, true)}`;
    if (elHoliday) elHoliday.textContent = `${formatHHMM(dailyMins)} → ${formatHHMM(holOneDay, true)}`;
    if (otHint) otHint.textContent = `1h extra = ${formatHHMM(otOneHour, true)} no banco (${formatMultiplier(otMult)})`;
    if (holHint) holHint.textContent = `${formatHHMM(dailyMins)} trabalhadas = ${formatHHMM(holOneDay, true)} (${formatMultiplier(holMult)})`;
  }

  function getSelectedRule() {
    const [mode, code = ''] = document.getElementById('settingRule').value.split(':');
    const preset = mode === 'union' ? findUnionByCode(code) : (mode === 'sector' ? findSectorByCode(code) : null);
    return { mode, code, preset };
  }

  function updateRuleHint() {
    const { preset } = getSelectedRule();
    document.getElementById('unionRuleHint').textContent = preset
      ? preset.note || preset.desc
      : 'Preencha abaixo a sua jornada, quanto vale cada hora e o prazo para usar.';
  }

  function applyRulePreset() {
    const { preset } = getSelectedRule();
    if (preset) {
      document.getElementById('settingDailyHHMM').value = formatHHMM(preset.dailyMinutes);
      document.getElementById('settingOvertimeMult').value = preset.overtimeMultiplier;
      document.getElementById('settingHolidayMult').value = preset.holidayMultiplier;
      document.getElementById('settingExpiryDays').value = preset.expiryDays;
      if (preset.stateUf) document.getElementById('settingStateUf').value = preset.stateUf;
    }
    setSettingsAdvancedOpen(!preset);
    updateRuleHint();
    updateSettingsRuleSummaryCard();
  }

  function openSettingsModal() {
    lastFocusedEl = document.activeElement;
    const modal = document.getElementById('settingsModal');
    clearAllInlineErrors(modal);
    populateSettingsSelects();
    const settings = ctx.getSettings();

    const savedRule = settings.unionMode === 'union' ? `union:${settings.unionCode}` : (settings.unionMode === 'custom' ? 'custom' : `sector:${settings.companySector}`);
    const ruleSel = document.getElementById('settingRule');
    ruleSel.value = savedRule;
    // Regra que não está mais na lista: os números salvos continuam valendo
    if (!ruleSel.value) ruleSel.value = 'custom';
    setSettingsAdvancedOpen(ruleSel.value === 'custom');
    document.getElementById('settingStateUf').value = settings.stateUf || 'SP';
    document.getElementById('settingDailyHHMM').value = formatHHMM(settings.dailyMinutes || 480);
    document.getElementById('settingOvertimeMult').value = settings.overtimeMultiplier ?? 1.5;
    document.getElementById('settingHolidayMult').value = settings.holidayMultiplier ?? 1.4;
    document.getElementById('settingExpiryDays').value = settings.expiryDays || 180;

    updateRuleHint();
    updateSettingsRuleSummaryCard();
    openAnimatedModal(modal);
    renderLucideIcons(modal);
    focusDesktopOnly(ruleSel);
  }

  function closeSettingsModal() {
    const modal = document.getElementById('settingsModal');
    clearAllInlineErrors(modal);
    closeAnimatedModal(modal);
    restoreLastFocus();
  }

  document.getElementById('closeSettingsModalBtn').addEventListener('click', closeSettingsModal);
  document.getElementById('settingsModal').addEventListener('click', (e) => {
    if (e.target.id === 'settingsModal') closeSettingsModal();
  });

  document.getElementById('settingRule').addEventListener('change', applyRulePreset);
  document.getElementById('toggleSettingsAdvancedBtn')?.addEventListener('click', () => {
    const isCurrentlyOpen = document.getElementById('settingsAdvancedAcc')?.getAttribute('data-open') === 'true';
    setSettingsAdvancedOpen(!isCurrentlyOpen);
  });
  ['settingDailyHHMM', 'settingOvertimeMult', 'settingHolidayMult', 'settingExpiryDays'].forEach((id) => {
    document.getElementById(id)?.addEventListener('input', updateSettingsRuleSummaryCard);
  });

  document.getElementById('settingsForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const modal = document.getElementById('settingsModal');
    clearAllInlineErrors(modal);

    const parsedMins = parseDurationToMinutes(document.getElementById('settingDailyHHMM').value, { min: 60, max: 1440 });
    if (parsedMins === null) {
      setSettingsAdvancedOpen(true);
      triggerInlineFieldError('settingDailyWrap', 'settingDailyHHMM', 'Jornada inválida. Use HH:MM entre 01:00 e 24:00 (ex.: 08:00).');
      return;
    }

    const expiryDays = parseInt(document.getElementById('settingExpiryDays').value, 10);
    if (!Number.isFinite(expiryDays) || expiryDays < 15 || expiryDays > 730) {
      setSettingsAdvancedOpen(true);
      triggerInlineFieldError('settingExpiryWrap', 'settingExpiryDays', 'Informe um prazo entre 15 e 730 dias.');
      return;
    }

    const btn = document.getElementById('settingsSubmitBtn');
    const { mode, code, preset } = getSelectedRule();
    const current = ctx.getSettings();
    const nextSettings = {
      ...current,
      unionMode: mode,
      unionCode: mode === 'union' ? code : (preset?.unionCode || current.unionCode),
      companySector: mode === 'sector' ? code : (preset?.sector || current.companySector),
      stateUf: document.getElementById('settingStateUf').value || 'SP',
      dailyMinutes: parsedMins,
      overtimeMultiplier: parseFloat(document.getElementById('settingOvertimeMult').value) || 1.0,
      holidayMultiplier: parseFloat(document.getElementById('settingHolidayMult').value) || 1.0,
      expiryDays
    };

    await runWithButtonLoading(btn, 'Salvando...', async () => {
      const ok = await ctx.saveSettings(nextSettings);
      if (ok) {
        try {
          localStorage.setItem(STORAGE_KEYS.HOLIDAY_UF, nextSettings.stateUf);
        } catch { /* ignore */ }
        closeSettingsModal();
      }
    });
  });

  // ==================== MODAL DE FERIADOS DINÂMICOS ====================
  function getActiveHolidayUf() {
    return ctx.getSettings().stateUf || localStorage.getItem(STORAGE_KEYS.HOLIDAY_UF) || 'SP';
  }

  function updateHolidayFilterPillsUI() {
    document.querySelectorAll('.holiday-view-pill').forEach((btn) => {
      const active = btn.dataset.holidayFilter === holidayFilter;
      btn.className = active
        ? 'holiday-view-pill sh-touch-h44 px-3 py-1 rounded-full text-xs font-semibold bg-indigo-600 text-white transition'
        : 'holiday-view-pill sh-touch-h44 px-3 py-1 rounded-full text-xs font-medium bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700 transition';
    });
  }

  function syncHolidaysBatchFooterUI() {
    const count = selectedHolidayDates.size;
    const batchSection = document.getElementById('holidayBatchSection');
    const clearBtn = document.getElementById('clearSelectionHolidaysBtn');
    const labelEl = document.getElementById('importSelectedHolidaysLabel');
    if (batchSection) batchSection.classList.toggle('hidden', count === 0);
    if (clearBtn) clearBtn.classList.toggle('hidden', count === 0);
    if (labelEl) labelEl.textContent = `Adicionar selecionados (${count})`;
  }

  function formatHolidayMetaSubtitle(ufCode, year) {
    if (!ufCode || ufCode === 'NONE') return `Feriados nacionais • ${year}`;
    const ufObj = BRAZIL_UFS.find((u) => u.code === ufCode);
    return `${ufObj ? ufObj.name : ufCode} • ${year}`;
  }

  function buildHolidayEntry(holiday, workedMinutes) {
    const settings = ctx.getSettings();
    const multiplier = Number(settings.holidayMultiplier) || 1.0;
    return {
      id: draftId(`feriado:${holiday.date}`),
      type: 'credit',
      category: 'holiday',
      date: holiday.date,
      title: holiday.name,
      minutes: applyMultiplierToMinutes(workedMinutes, multiplier),
      workedMinutes,
      multiplier,
      status: holiday.date <= getLocalDateISO() ? 'realized' : 'planned',
      expiry: addDaysToISO(holiday.date, settings.expiryDays),
      notes: `Feriado ${holiday.scope}`,
      createdAt: new Date().toISOString()
    };
  }

  function announceHolidays(added, text) {
    ctx.showToast(text, {
      actionLabel: 'Desfazer',
      duration: 8000,
      onAction: () => ctx.undoNewEntries(added.map((entry) => entry.id))
    });
  }

  let recentHolidays = [];

  function renderRecentHolidays() {
    const box = document.getElementById('recentHolidaysBox');
    if (!box) return;
    const today = getLocalDateISO();
    const uf = document.getElementById('holidayUfSelect').value || getActiveHolidayUf();
    // No fim de dezembro a tela já abre no ano seguinte
    const yearsAhead = holidayYear - Number(today.slice(0, 4));
    recentHolidays = yearsAhead === 0 || yearsAhead === 1 ? getRecentUnloggedHolidays(ctx.getEntries(), today, uf) : [];
    box.classList.toggle('hidden', !recentHolidays.length);
    if (!recentHolidays.length) {
      box.innerHTML = '';
      return;
    }
    const journey = Number(ctx.getSettings().dailyMinutes) || 480;
    const credited = applyMultiplierToMinutes(journey, Number(ctx.getSettings().holidayMultiplier) || 1.0);
    box.innerHTML = `
      <h3>Trabalhou em algum destes?</h3>
      <ul>${recentHolidays.map((h) => `
        <li>
          <span><strong>${escapeHtml(h.name)}</strong> ${getWeekdayShortBR(h.date)}, ${formatDateBR(h.date).slice(0, 5)}</span>
          <button type="button" data-recent-holiday="${h.date}" aria-label="Lançar ${escapeHtml(h.name)} como trabalhado">Trabalhei</button>
        </li>`).join('')}
      </ul>
      <p>Lança 1 dia (${formatHHMM(journey)}) e soma ${ctx.isPrivacyMode?.() ? '••:••' : formatHHMM(credited, true)}. Fez outro horário? Use + Lançar na lista.</p>`;
  }

  document.getElementById('recentHolidaysBox')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-recent-holiday]');
    const holiday = btn && recentHolidays.find((h) => h.date === btn.dataset.recentHoliday);
    if (!holiday) return;
    const entry = buildHolidayEntry(holiday, Number(ctx.getSettings().dailyMinutes) || 480);
    await runWithButtonLoading(btn, 'Salvando...', async () => {
      if (!(await ctx.addEntriesBatch([entry]))) return;
      draftIds.clear();
      renderHolidaysModalList();
      announceHolidays([entry], `${holiday.name} lançado`);
    });
  });

  function renderHolidaysModalList() {
    renderRecentHolidays();
    const container = document.getElementById('holidaysListContainer');
    const bridgesBanner = document.getElementById('holidayBridgesBanner');
    const entries = ctx.getEntries();
    const settings = ctx.getSettings();
    const uf = document.getElementById('holidayUfSelect').value || getActiveHolidayUf();
    document.getElementById('holidayYearDisplay').textContent = String(holidayYear);
    document.getElementById('currentYearHolidayBtn').classList.toggle('hidden', holidayYear === Number(getLocalDateISO().slice(0, 4)));

    const bridgeSuggestions = currentHolidayList
      .filter((h) => !h.isPast)
      .map((h) => getHolidayBridgeOpportunity(h, entries))
      .filter((b) => b && !b.alreadyScheduled);

    if (bridgesBanner) {
      if (bridgeSuggestions.length > 0) {
        const previewBtns = bridgeSuggestions.slice(0, 3).map((b) => `
          <button type="button" data-bridge-holiday-date="${b.holidayDate}" data-bridge-date="${b.bridgeDate}" data-bridge-holiday-name="${escapeHtml(b.holidayName)}" class="schedule-bridge-btn px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 hover:bg-amber-100/70 dark:hover:bg-amber-900/50 text-xs font-semibold text-amber-900 dark:text-amber-200 transition">
            ${escapeHtml(b.bridgeLabel)} (${formatDateBR(b.bridgeDate).slice(0, 5)}) — ${escapeHtml(b.holidayName)}
          </button>
        `).join('');
        bridgesBanner.innerHTML = `
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <span class="font-bold flex items-center gap-1.5">
              <span>${bridgeSuggestions.length === 1 ? 'Dá para emendar' : 'Próximas pontes'} (${formatHHMM(settings.dailyMinutes || 480)} de folga${bridgeSuggestions.length === 1 ? '' : ' cada'})</span>
            </span>
          </div>
          <div class="flex flex-wrap gap-1.5">${previewBtns}</div>
        `;
        bridgesBanner.classList.remove('hidden');
      } else {
        bridgesBanner.classList.add('hidden');
        bridgesBanner.innerHTML = '';
      }
    }

    const visibleItems = currentHolidayList.filter((h) => {
      if (holidayFilter === 'upcoming') return !h.isPast;
      if (holidayFilter === 'available') return !isHolidayAlreadyInEntries(entries, h.date, h.name);
      return true;
    });

    if (!visibleItems.length) {
      container.innerHTML = `<div class="p-8 text-center text-xs text-slate-500 dark:text-slate-400">Nenhum feriado encontrado para o filtro selecionado em ${holidayYear} (${escapeHtml(uf)}).</div>`;
      syncHolidaysBatchFooterUI();
      return;
    }

    container.innerHTML = visibleItems.map((h) => {
      const already = isHolidayAlreadyInEntries(entries, h.date, h.name);
      const checked = !already && selectedHolidayDates.has(h.date);
      const weekend = isWeekendISO(h.date);
      const weekday = getWeekdayShortBR(h.date);
      const bridge = getHolidayBridgeOpportunity(h, entries);

      let timingBadge = '';
      if (h.isToday) {
        timingBadge = '<span class="px-1.5 py-0.5 rounded text-[11px] font-bold bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">Hoje</span>';
      } else if (!h.isPast && h.daysDiff <= 45) {
        timingBadge = `<span class="px-1.5 py-0.5 rounded text-[11px] font-semibold bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300">Em ${h.daysDiff}d</span>`;
      }

      const scopeTag = h.scope && h.scope !== 'Nacional'
        ? `<span class="px-1.5 py-0.5 rounded text-[11px] font-semibold bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">${escapeHtml(h.scope)}</span>`
        : '';

      const bridgeTag = bridge
        ? (bridge.alreadyScheduled
          ? `<span class="px-1.5 py-0.5 rounded text-[11px] font-medium bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">Ponte agendada</span>`
          : `<button type="button" data-bridge-holiday-date="${h.date}" data-bridge-date="${bridge.bridgeDate}" data-bridge-holiday-name="${escapeHtml(h.name)}" class="schedule-bridge-btn px-1.5 py-0.5 rounded text-[11px] font-semibold bg-amber-100 text-amber-800 hover:bg-amber-200 dark:bg-amber-950 dark:text-amber-300 transition">Ponte (${formatDateBR(bridge.bridgeDate).slice(0, 5)})</button>`)
        : '';

      return `
        <div class="p-3 sm:p-3.5 flex items-center justify-between gap-2.5 sm:gap-3 hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition min-w-0">
          <div class="min-w-0 flex-1 space-y-1">
            <label class="flex items-start gap-2.5 min-w-0 ${already ? 'cursor-default' : 'cursor-pointer'}">
              <input
                type="checkbox"
                data-holiday-date="${h.date}"
                aria-label="Selecionar ${escapeHtml(h.name)}"
                ${already ? 'disabled' : ''}
                ${checked ? 'checked' : ''}
                class="holiday-checkbox mt-0.5 w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 disabled:opacity-40 cursor-pointer shrink-0"
              />
              <span class="min-w-0 flex-1 block">
                <span class="block text-xs sm:text-sm font-bold text-slate-900 dark:text-white leading-snug break-words">${escapeHtml(h.name)}</span>
                <span class="mt-0.5 flex items-center gap-1.5 flex-wrap font-mono text-xs font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
                  <span>${formatDateBR(h.date)} (${weekday})</span>
                  ${scopeTag}
                  ${weekend ? '<span class="font-sans text-[11px] font-medium text-amber-700 dark:text-amber-400">• Fim de semana</span>' : ''}
                  ${timingBadge}
                </span>
              </span>
            </label>
            ${bridgeTag ? `<div class="pl-6">${bridgeTag}</div>` : ''}
          </div>

          <div class="shrink-0 flex items-center">
            ${already
          ? '<span class="px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 whitespace-nowrap">Já no extrato</span>'
          : `<button type="button" data-quick-holiday-date="${h.date}" class="quick-add-holiday-btn min-h-[38px] px-2.5 py-1.5 rounded-lg border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 text-xs font-semibold whitespace-nowrap transition">+ Lançar</button>`
        }
          </div>
        </div>
      `;
    }).join('');

    syncHolidaysBatchFooterUI();
    renderLucideIcons(container);
  }

  function getHolidayBatchWorkedMinutes() {
    const settings = ctx.getSettings();
    const raw = document.getElementById('holidayBatchHHMM')?.value || '';
    const parsed = parseDurationToMinutes(raw);
    return parsed && parsed > 0 ? parsed : (Number(settings.dailyMinutes) || 480);
  }

  function updateHolidaysRulePreview() {
    const s = ctx.getSettings();
    const hMult = Number(s.holidayMultiplier) || 1.4;
    const workedM = getHolidayBatchWorkedMinutes();
    const creditedM = applyMultiplierToMinutes(workedM, hMult);
    document.getElementById('holidaysRulePreview').textContent =
      `${formatHHMM(workedM)} × ${formatMultiplier(hMult)} = ${formatHHMM(creditedM, true)} por feriado`;
  }

  async function refreshHolidaysView(forceRefresh = false) {
    const ufSelect = document.getElementById('holidayUfSelect');
    const uf = ufSelect.value || getActiveHolidayUf();
    updateHolidaysRulePreview();

    document.getElementById('holidaysMetaText').textContent = `Carregando ${holidayYear}...`;
    const year = holidayYear;
    const result = await fetchHolidaysForYear(year, uf, forceRefresh);
    // Trocou o ano ou o estado enquanto a internet respondia: vale a busca mais nova
    if (year !== holidayYear || uf !== (ufSelect.value || getActiveHolidayUf())) return;
    currentHolidayList = result.items;
    document.getElementById('holidaysMetaText').textContent = formatHolidayMetaSubtitle(result.stateUf, result.year);
    renderHolidaysModalList();
  }

  async function openHolidaysModal() {
    lastFocusedEl = document.activeElement;
    const modal = document.getElementById('holidaysModal');
    clearAllInlineErrors(modal);
    populateSettingsSelects();
    holidayYear = new Date().getFullYear();
    holidayFilter = 'upcoming';
    selectedHolidayDates.clear();
    updateHolidayFilterPillsUI();
    syncHolidaysBatchFooterUI();

    const batchInput = document.getElementById('holidayBatchHHMM');
    if (batchInput) {
      batchInput.value = formatHHMM(Number(ctx.getSettings().dailyMinutes) || 480);
    }

    const uf = getActiveHolidayUf();
    document.getElementById('holidayUfSelect').value = uf;
    openAnimatedModal(modal);
    renderLucideIcons(modal);
    focusDesktopOnly(document.getElementById('holidayUfSelect'));
    await refreshHolidaysView(false);
    // No fim de dezembro não sobra feriado no ano: já mostra o seguinte
    if (holidayFilter === 'upcoming' && currentHolidayList.length && currentHolidayList.every((h) => h.isPast)
      && holidayYear === new Date().getFullYear()) {
      holidayYear += 1;
      await refreshHolidaysView(false);
    }
  }

  function closeHolidaysModal() {
    const modal = document.getElementById('holidaysModal');
    if (!modal || !isLayerOpen(modal)) return;
    closeAnimatedModal(modal);
    restoreLastFocus();
  }

  document.getElementById('closeHolidaysModalBtn').addEventListener('click', closeHolidaysModal);
  document.getElementById('holidaysModal').addEventListener('click', (e) => {
    const bridgeBtn = e.target.closest('.schedule-bridge-btn');
    if (bridgeBtn) {
      const bridgeDate = bridgeBtn.dataset.bridgeDate;
      const holidayDate = bridgeBtn.dataset.bridgeHolidayDate;
      const holidayName = bridgeBtn.dataset.bridgeHolidayName || 'Feriado';
      const settings = ctx.getSettings();
      closeHolidaysModal();
      openEntryModal({
        type: 'debit',
        category: 'time_off',
        date: bridgeDate,
        minutes: settings.dailyMinutes || 480,
        title: `Folga ponte: ${holidayName}`,
        status: bridgeDate <= getLocalDateISO() ? 'realized' : 'planned',
        notes: `Emenda do feriado de ${formatDateBR(holidayDate)}`
      }, false, { source: 'bridge' });
      return;
    }
    if (e.target.id === 'holidaysModal') closeHolidaysModal();
  });

  document.getElementById('prevHolidayYearBtn').addEventListener('click', async () => {
    holidayYear -= 1;
    selectedHolidayDates.clear();
    await refreshHolidaysView(false);
    // Ano sem nada pela frente não deve aparecer vazio
    if (holidayFilter === 'upcoming' && currentHolidayList.length && currentHolidayList.every((h) => h.isPast)) {
      holidayFilter = 'all';
      updateHolidayFilterPillsUI();
      renderHolidaysModalList();
    }
  });

  document.getElementById('nextHolidayYearBtn').addEventListener('click', async () => {
    holidayYear += 1;
    selectedHolidayDates.clear();
    await refreshHolidaysView(false);
  });

  document.getElementById('currentYearHolidayBtn').addEventListener('click', async () => {
    holidayYear = new Date().getFullYear();
    selectedHolidayDates.clear();
    await refreshHolidaysView(false);
  });

  document.getElementById('holidayUfSelect').addEventListener('change', async (e) => {
    const newUf = e.target.value;
    try {
      localStorage.setItem(STORAGE_KEYS.HOLIDAY_UF, newUf);
    } catch { /* ignore */ }
    selectedHolidayDates.clear();
    await refreshHolidaysView(false);
    // Se for UF brasileira válida, atualiza settings na nuvem silenciosamente sem apagar dados
    if (newUf !== 'NONE' && ctx.getSettings().stateUf !== newUf) {
      await ctx.saveSettings({ ...ctx.getSettings(), stateUf: newUf }, { silentToast: true });
    }
  });

  document.getElementById('refreshHolidaysBtn').addEventListener('click', async () => {
    await refreshHolidaysView(true);
    ctx.showToast(`Calendário ${holidayYear} sincronizado`);
  });

  document.querySelectorAll('.holiday-view-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      holidayFilter = btn.dataset.holidayFilter;
      updateHolidayFilterPillsUI();
      renderHolidaysModalList();
    });
  });

  document.getElementById('selectAllHolidaysBtn').addEventListener('click', () => {
    const entries = ctx.getEntries();
    selectedHolidayDates.clear();
    currentHolidayList.forEach((h) => {
      if (!isHolidayAlreadyInEntries(entries, h.date, h.name)) {
        if (holidayFilter === 'upcoming' && h.isPast) return;
        // Fim de semana e facultativo só entram se a pessoa marcar
        if (isWeekendISO(h.date) || String(h.scope).startsWith('Facultativo')) return;
        selectedHolidayDates.add(h.date);
      }
    });
    renderHolidaysModalList();
  });

  document.getElementById('clearSelectionHolidaysBtn').addEventListener('click', () => {
    selectedHolidayDates.clear();
    renderHolidaysModalList();
  });

  document.getElementById('holidaysListContainer').addEventListener('change', (e) => {
    const cb = e.target.closest('.holiday-checkbox');
    if (!cb) return;
    if (cb.checked) selectedHolidayDates.add(cb.dataset.holidayDate);
    else selectedHolidayDates.delete(cb.dataset.holidayDate);
    syncHolidaysBatchFooterUI();
  });

  document.getElementById('holidayBatchHHMM')?.addEventListener('input', updateHolidaysRulePreview);
  document.getElementById('holidayBatchHHMM')?.addEventListener('blur', (e) => {
    const parsed = parseDurationToMinutes(e.target.value);
    if (parsed && parsed > 0) {
      e.target.value = formatHHMM(parsed);
      updateHolidaysRulePreview();
    }
  });
  document.querySelectorAll('[data-holiday-quick-duration]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = btn.dataset.holidayQuickDuration === 'journey'
        ? formatHHMM(Number(ctx.getSettings().dailyMinutes) || 480)
        : btn.dataset.holidayQuickDuration;
      const input = document.getElementById('holidayBatchHHMM');
      if (input) {
        input.value = val;
        updateHolidaysRulePreview();
      }
    });
  });

  document.getElementById('holidaysListContainer').addEventListener('click', (e) => {
    const btn = e.target.closest('.quick-add-holiday-btn');
    if (!btn) return;
    const h = currentHolidayList.find((item) => item.date === btn.dataset.quickHolidayDate);
    if (!h) return;
    const settings = ctx.getSettings();
    const workedMins = getHolidayBatchWorkedMinutes();
    closeHolidaysModal();
    openEntryModal({
      type: 'credit',
      category: 'holiday',
      date: h.date,
      title: h.name,
      minutes: workedMins,
      status: h.date <= getLocalDateISO() ? 'realized' : 'planned',
      expiry: addDaysToISO(h.date, settings.expiryDays),
      notes: `Feriado ${h.scope}`
    }, false, { source: 'holiday' });
  });

  document.getElementById('importSelectedHolidaysBtn').addEventListener('click', async () => {
    const entries = ctx.getEntries();
    const settings = ctx.getSettings();
    const chosen = currentHolidayList.filter(
      (h) => selectedHolidayDates.has(h.date) && !isHolidayAlreadyInEntries(entries, h.date, h.name)
    );
    if (!chosen.length) {
      ctx.showToast('Selecione ao menos um feriado disponível');
      return;
    }

    const batchInput = document.getElementById('holidayBatchHHMM');
    clearInlineFieldError('holidayBatchHoursWrap', 'holidayBatchHHMM');
    const rawBatch = batchInput?.value?.trim() || '';
    const parsedBatch = rawBatch ? parseDurationToMinutes(rawBatch) : (Number(settings.dailyMinutes) || 480);
    if (!parsedBatch || parsedBatch <= 0) {
      triggerInlineFieldError('holidayBatchHoursWrap', 'holidayBatchHHMM', 'Informe uma duração válida em HH:MM (ex.: 08:00 ou 04:00).');
      return;
    }

    const btn = document.getElementById('importSelectedHolidaysBtn');
    const newEntries = chosen.map((h) => buildHolidayEntry(h, parsedBatch));

    if (newEntries.length > 1) {
      const proceed = await confirmDialog({
        title: `Lançar ${newEntries.length} feriados como trabalhados?`,
        message: `Entram ${formatHHMM(newEntries.reduce((sum, entry) => sum + entry.minutes, 0), true)} no banco de horas. Os que ainda não chegaram ficam como previstos.`,
        confirmText: 'Lançar',
        cancelText: 'Voltar',
        variant: 'primary'
      });
      if (!proceed) return;
    }

    await runWithButtonLoading(btn, 'Adicionando...', async () => {
      const ok = await ctx.addEntriesBatch(newEntries);
      if (ok) {
        draftIds.clear();
        selectedHolidayDates.clear();
        renderHolidaysModalList();
        announceHolidays(newEntries, `${newEntries.length} ${newEntries.length === 1 ? 'feriado lançado' : 'feriados lançados'}`);
      }
    });
    syncHolidaysBatchFooterUI();
  });

  // ==================== ONBOARDING / SALDO INICIAL ====================
  let initBalanceMode = 'zero'; // 'zero' | 'custom'
  let initBalanceSign = 'credit'; // 'credit' | 'debit'
  // Quem não sabe a regra começa pela conta mais simples, sem bônus que talvez não tenha
  const UNKNOWN_RULE = { unionMode: 'custom', dailyMinutes: 480, overtimeMultiplier: 1.0, holidayMultiplier: 1.0, expiryDays: 180 };

  function updateInitRuleHint() {
    const u = findUnionByCode(document.getElementById('initUnionSelect')?.value);
    document.getElementById('initUnionHint').textContent = u
      ? u.note
      : 'Começa simples: jornada de 08:00, cada hora vale 1 hora e o prazo é de 180 dias. Você muda quando quiser em Regra e jornada.';
  }
  document.getElementById('initUnionSelect')?.addEventListener('change', updateInitRuleHint);

  function syncInitialSetupUI() {
    const step1 = document.getElementById('initStep1Box');
    const titleEl = document.getElementById('initialSetupTitle');
    const subtitleEl = document.getElementById('initialSetupSubtitle');
    const customBox = document.getElementById('initCustomBalanceBox');

    const isStep1Visible = step1 && !step1.classList.contains('hidden');
    if (titleEl && subtitleEl) {
      if (isStep1Visible) {
        const ruleOnly = step1.dataset.ruleOnly === '1';
        titleEl.textContent = 'Configuração rápida';
        subtitleEl.textContent = ruleOnly ? 'Qual regra vale para você?' : 'Passo 1 de 2 • Qual regra vale para você?';
        document.getElementById('initNextToStep2Btn').textContent = ruleOnly ? 'Usar esta regra' : 'Continuar ›';
      } else if (step1?.dataset.adjustOnly === '1') {
        titleEl.textContent = 'Definir saldo inicial';
        subtitleEl.textContent = 'Informe horas acumuladas anteriores ao app';
      } else {
        titleEl.textContent = 'Saldo anterior';
        subtitleEl.textContent = 'Passo 2 de 2 • Você já tem horas no banco?';
      }
    }

    const zeroCard = document.getElementById('initModeZeroBtn');
    const customCard = document.getElementById('initModeCustomBtn');
    const activeCardCls = 'w-full min-h-[56px] p-3.5 rounded-xl border-2 border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/40 text-left transition';
    const inactiveCardCls = 'w-full min-h-[56px] p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/70 text-left transition';
    if (zeroCard) zeroCard.className = initBalanceMode === 'zero' ? activeCardCls : inactiveCardCls;
    if (customCard) customCard.className = initBalanceMode === 'custom' ? activeCardCls : inactiveCardCls;
    customBox?.classList.toggle('hidden', initBalanceMode !== 'custom');

    const posBtn = document.getElementById('initSignCreditBtn');
    const negBtn = document.getElementById('initSignDebitBtn');
    if (posBtn && negBtn) {
      posBtn.className = initBalanceSign === 'credit'
        ? 'min-h-[42px] px-3 py-2 rounded-xl border border-emerald-500 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 text-xs font-bold transition'
        : 'min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 text-xs font-semibold transition';
      negBtn.className = initBalanceSign === 'debit'
        ? 'min-h-[42px] px-3 py-2 rounded-xl border border-rose-500 bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 text-xs font-bold transition'
        : 'min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 text-xs font-semibold transition';
    }
  }

  function openInitialSetupModal({ startStep = 1, adjustOnly = false, ruleOnly = false } = {}) {
    lastFocusedEl = document.activeElement;
    const modal = document.getElementById('initialSetupModal');
    if (!modal) return;

    populateSettingsSelects();
    const s = ctx.getSettings();
    const pendingPreset = !adjustOnly && startStep === 1 ? loadPendingRulePreset() : null;
    const chosenRule = findUnionByCode(pendingPreset?.unionCode || (s.unionMode === 'union' ? s.unionCode : ''))?.code || '';

    const unionSel = document.getElementById('initUnionSelect');
    if (unionSel) {
      unionSel.innerHTML = '<option value="">Não sei ainda</option>'
        + UNION_CATALOG.filter((u) => u.code !== 'outro').map((u) => `<option value="${u.code}">${escapeHtml(u.name)}</option>`).join('');
      unionSel.value = chosenRule;
      updateInitRuleHint();
    }

    const presetBadge = document.getElementById('initPresetAppliedBadge');
    if (presetBadge) {
      if (pendingPreset?.label) {
        presetBadge.textContent = `Sugestão do simulador aplicada: ${pendingPreset.label}. Você pode confirmar ou trocar abaixo.`;
        presetBadge.classList.remove('hidden');
      } else {
        presetBadge.classList.add('hidden');
        presetBadge.textContent = '';
      }
    }

    const existingInitial = ctx.getEntries().find((e) => isInitialBalanceEntry(e));
    if (existingInitial) {
      initBalanceMode = 'custom';
      initBalanceSign = existingInitial.type === 'debit' ? 'debit' : 'credit';
      const total = Math.max(0, Math.round(Number(existingInitial.minutes) || 0));
      document.getElementById('initHoursPart').value = String(Math.floor(total / 60)).padStart(2, '0');
      document.getElementById('initMinutesPart').value = String(total % 60).padStart(2, '0');
    } else {
      initBalanceMode = 'zero';
      initBalanceSign = 'credit';
      document.getElementById('initHoursPart').value = '00';
      document.getElementById('initMinutesPart').value = '00';
    }

    const step1 = document.getElementById('initStep1Box');
    const step2 = document.getElementById('initStep2Box');
    if (step1 && step2) {
      step1.dataset.adjustOnly = adjustOnly ? '1' : '0';
      step1.dataset.ruleOnly = ruleOnly ? '1' : '0';
      step1.classList.toggle('hidden', startStep === 2);
      step2.classList.toggle('hidden', startStep !== 2);
      document.getElementById('initBackToStep1Btn')?.classList.toggle('hidden', adjustOnly);
    }

    clearAllInlineErrors(modal);
    syncInitialSetupUI();
    openAnimatedModal(modal);
    renderLucideIcons(modal);
    focusDesktopOnly(startStep === 1 ? unionSel : document.getElementById('initModeZeroBtn'));
  }

  function closeInitialSetupModal(markDone = true) {
    const modal = document.getElementById('initialSetupModal');
    if (!modal || !isLayerOpen(modal)) return;
    closeAnimatedModal(modal);
    if (markDone) {
      clearPendingRulePreset();
      ctx.onOnboardingCompleted?.();
    }
    restoreLastFocus();
  }

  document.getElementById('closeInitialSetupBtn')?.addEventListener('click', () => closeInitialSetupModal(true));
  document.getElementById('initialSetupModal')?.addEventListener('click', (e) => {
    if (e.target.id === 'initialSetupModal') closeInitialSetupModal(true);
  });

  document.getElementById('initNextToStep2Btn')?.addEventListener('click', async () => {
    const u = findUnionByCode(document.getElementById('initUnionSelect')?.value);
    const current = ctx.getSettings();
    await ctx.saveSettings({
      ...current,
      ...(u ? {
        unionMode: 'union',
        unionCode: u.code,
        companySector: u.sector || current.companySector,
        dailyMinutes: u.dailyMinutes,
        overtimeMultiplier: u.overtimeMultiplier,
        holidayMultiplier: u.holidayMultiplier,
        expiryDays: u.expiryDays,
        stateUf: u.stateUf || current.stateUf
      } : UNKNOWN_RULE)
    }, { silentToast: true });
    clearPendingRulePreset();
    if (document.getElementById('initStep1Box')?.dataset.ruleOnly === '1') {
      closeInitialSetupModal(true);
      return;
    }
    document.getElementById('initStep1Box')?.classList.add('hidden');
    document.getElementById('initStep2Box')?.classList.remove('hidden');
    syncInitialSetupUI();
  });

  document.getElementById('initBackToStep1Btn')?.addEventListener('click', () => {
    document.getElementById('initStep2Box')?.classList.add('hidden');
    document.getElementById('initStep1Box')?.classList.remove('hidden');
    syncInitialSetupUI();
  });

  document.getElementById('initModeZeroBtn')?.addEventListener('click', () => {
    initBalanceMode = 'zero';
    clearInlineFieldError('initCustomHoursWrap', 'initHoursPart');
    syncInitialSetupUI();
  });
  document.getElementById('initModeCustomBtn')?.addEventListener('click', () => {
    initBalanceMode = 'custom';
    syncInitialSetupUI();
    document.getElementById('initHoursPart')?.focus();
  });
  document.getElementById('initSignCreditBtn')?.addEventListener('click', () => {
    initBalanceSign = 'credit';
    syncInitialSetupUI();
  });
  document.getElementById('initSignDebitBtn')?.addEventListener('click', () => {
    initBalanceSign = 'debit';
    syncInitialSetupUI();
  });

  ['initHoursPart', 'initMinutesPart'].forEach((id) => {
    const input = document.getElementById(id);
    if (!input) return;
    input.addEventListener('focus', () => input.select());
    input.addEventListener('input', () => {
      const clean = input.value.replace(/\D/g, '');
      if (input.value !== clean) input.value = clean;
      clearInlineFieldError('initCustomHoursWrap', 'initHoursPart');
    });
    input.addEventListener('blur', () => {
      const v = parseInt(input.value, 10) || 0;
      const clamped = id === 'initHoursPart' ? Math.min(999, Math.max(0, v)) : Math.min(59, Math.max(0, v));
      input.value = String(clamped).padStart(2, '0');
    });
  });

  document.getElementById('saveInitialSetupBtn')?.addEventListener('click', async () => {
    const btn = document.getElementById('saveInitialSetupBtn');
    const existingInitial = ctx.getEntries().find((e) => isInitialBalanceEntry(e));

    if (initBalanceMode === 'zero') {
      if (existingInitial && typeof ctx.removeEntryQuiet === 'function') {
        await runWithButtonLoading(btn, 'Salvando...', async () => {
          const ok = await ctx.removeEntryQuiet(existingInitial.id);
          if (ok) {
            ctx.showToast('Saldo inicial zerado');
            closeInitialSetupModal(true);
          }
        });
      } else {
        ctx.showToast('Configuração inicial concluída');
        closeInitialSetupModal(true);
      }
      return;
    }

    const hh = Math.max(0, parseInt(document.getElementById('initHoursPart')?.value, 10) || 0);
    const mm = Math.min(59, Math.max(0, parseInt(document.getElementById('initMinutesPart')?.value, 10) || 0));
    const totalMins = hh * 60 + mm;
    if (totalMins <= 0) {
      triggerInlineFieldError('initCustomHoursWrap', 'initHoursPart', 'Informe um saldo inicial maior que 00:00.');
      return;
    }
    clearInlineFieldError('initCustomHoursWrap', 'initHoursPart');

    const s = ctx.getSettings();
    const todayIso = getLocalDateISO();
    const entryObj = {
      id: existingInitial?.id || draftId('saldo-inicial'),
      type: initBalanceSign,
      date: existingInitial?.date || todayIso,
      minutes: totalMins,
      workedMinutes: totalMins,
      multiplier: 1.0,
      category: 'adjustment',
      title: 'Saldo inicial informado',
      status: 'realized',
      expiry: initBalanceSign === 'credit' ? (existingInitial?.expiry || addDaysToISO(todayIso, s.expiryDays)) : '',
      notes: '',
      createdAt: existingInitial?.createdAt || new Date().toISOString()
    };

    await runWithButtonLoading(btn, 'Salvando...', async () => {
      const ok = await ctx.saveEntry(entryObj);
      if (ok) {
        draftIds.clear();
        closeInitialSetupModal(true);
      }
    });
  });

  // ==================== MODAL: ENCERRAMENTO / BAIXA DE CRÉDITO EXPIRADO ====================
  let writeOffTarget = null;
  let writeOffReason = null; // 'expired' | 'settled'; a pessoa escolhe

  function syncWriteOffReasonUI() {
    const expBtn = document.getElementById('writeOffReasonExpiredBtn');
    const setBtn = document.getElementById('writeOffReasonSettledBtn');
    const activeCls = 'w-full min-h-[56px] p-3.5 rounded-xl border-2 border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/40 text-left transition';
    const inactiveCls = 'w-full min-h-[56px] p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/70 text-left transition';
    if (expBtn) expBtn.className = writeOffReason === 'expired' ? activeCls : inactiveCls;
    if (setBtn) setBtn.className = writeOffReason === 'settled' ? activeCls : inactiveCls;
    expBtn?.setAttribute('aria-pressed', String(writeOffReason === 'expired'));
    setBtn?.setAttribute('aria-pressed', String(writeOffReason === 'settled'));
    const okBtn = document.getElementById('confirmWriteOffBtn');
    if (okBtn) {
      okBtn.disabled = !writeOffReason;
      okBtn.textContent = writeOffReason
        ? `Tirar ${formatHHMM(writeOffTarget?.remainingMinutes || 0)} do saldo`
        : 'Escolha o motivo';
    }
  }

  function openWriteOffModal(entryItem, remainingMinutes) {
    if (!entryItem || entryItem.type !== 'credit') return;
    const remMins = Math.max(0, Math.round(Number(remainingMinutes) || 0));
    if (remMins <= 0) {
      ctx.showToast('Este crédito já foi totalmente compensado.');
      return;
    }

    lastFocusedEl = document.activeElement;
    writeOffTarget = { entry: entryItem, remainingMinutes: remMins };
    writeOffReason = null;

    const summaryEl = document.getElementById('writeOffSummaryText');
    if (summaryEl) {
      summaryEl.textContent =
        `Crédito "${entryItem.title}" (${formatDateBR(entryItem.date)}) com saldo restante de ${formatHHMM(remMins)}. Escolha como deseja encerrar:`;
    }
    syncWriteOffReasonUI();
    const modal = document.getElementById('writeOffModal');
    openAnimatedModal(modal);
    renderLucideIcons(modal);
    focusDesktopOnly(document.getElementById('writeOffReasonExpiredBtn'));
  }

  function closeWriteOffModal() {
    const modal = document.getElementById('writeOffModal');
    if (!modal || !isLayerOpen(modal)) return;
    closeAnimatedModal(modal);
    writeOffTarget = null;
    restoreLastFocus();
  }

  document.getElementById('closeWriteOffModalBtn')?.addEventListener('click', closeWriteOffModal);
  document.getElementById('cancelWriteOffModalBtn')?.addEventListener('click', closeWriteOffModal);
  document.getElementById('writeOffModal')?.addEventListener('click', (e) => {
    if (e.target.id === 'writeOffModal') closeWriteOffModal();
  });
  document.getElementById('writeOffReasonExpiredBtn')?.addEventListener('click', () => {
    writeOffReason = 'expired';
    syncWriteOffReasonUI();
  });
  document.getElementById('writeOffReasonSettledBtn')?.addEventListener('click', () => {
    writeOffReason = 'settled';
    syncWriteOffReasonUI();
  });

  document.getElementById('confirmWriteOffBtn')?.addEventListener('click', async () => {
    if (!writeOffTarget || !writeOffReason) return;
    const btn = document.getElementById('confirmWriteOffBtn');
    const { entry, remainingMinutes } = writeOffTarget;
    const cleanTitle = String(entry.title || '').replace(/\s*\((?:Plantão\/Feriado|Feriado)\)\s*$/i, '').trim() || entry.title;
    const isExpiredReason = writeOffReason === 'expired';
    const writeOffDate = getLocalDateISO() >= entry.date ? getLocalDateISO() : entry.date;

    const writeOffEntry = {
      id: draftId(`baixa:${entry.id}`),
      type: 'debit',
      date: writeOffDate,
      minutes: remainingMinutes,
      workedMinutes: remainingMinutes,
      multiplier: 1.0,
      category: 'adjustment',
      title: isExpiredReason
        ? `Baixa por vencimento — ${cleanTitle}`
        : `Fechamento de ciclo — ${cleanTitle}`,
      status: 'realized',
      expiry: '',
      notes: isExpiredReason
        ? `Expirou sem uso (ref. ${formatDateBR(entry.date)})`
        : `Pago no fechamento (ref. ${formatDateBR(entry.date)})`,
      createdAt: new Date().toISOString()
    };

    await runWithButtonLoading(btn, 'Aplicando baixa...', async () => {
      const ok = await ctx.saveEntry(writeOffEntry);
      if (ok) {
        draftIds.clear();
        closeWriteOffModal();
        ctx.showToast(`Baixa de ${formatHHMM(remainingMinutes)} registrada`, {
          actionLabel: 'Desfazer',
          duration: 8000,
          onAction: () => ctx.undoNewEntries([writeOffEntry.id])
        });
      }
    });
  });

  return {
    confirmDialog,
    resolveConfirm,
    openShortcutsModal,
    closeShortcutsModal,
    openEntryIntentModal,
    closeEntryIntentModal,
    openEntryModal,
    closeEntryModal,
    openSettingsModal,
    closeSettingsModal,
    openHolidaysModal,
    closeHolidaysModal,
    openInitialSetupModal,
    closeInitialSetupModal,
    openWriteOffModal,
    closeWriteOffModal,
    captureLastFocus,
    restoreLastFocus,
    hasOpenModal: () => Boolean(getOpenModalElement()),
    registerExternalModal(id, closeFn) {
      if (id && typeof closeFn === 'function') {
        externalModals.push({ id, closeFn });
      }
    },
    closeAllModals() {
      const ids = ['confirmModal', 'writeOffModal', 'initialSetupModal', 'shortcutsModal', 'entryIntentModal', 'entryModal', 'holidaysModal', 'settingsModal'];
      ids.forEach((id) => {
        const el = document.getElementById(id);
        if (el && isLayerOpen(el)) {
          closeAnimatedModal(el);
        }
      });
      externalModals.forEach((ext) => {
        const el = document.getElementById(ext.id);
        if (el && isLayerOpen(el)) {
          ext.closeFn();
        }
      });
      if (confirmResolver) {
        const fn = confirmResolver;
        confirmResolver = null;
        fn(false);
      }
      lastFocusedEl = null;
      confirmLastFocusedEl = null;
    },
    handleEscapeKey() {
      if (isLayerOpen(document.getElementById('confirmModal'))) {
        resolveConfirm(false);
        return true;
      }

      const internalClosers = new Map([
        ['writeOffModal', closeWriteOffModal],
        ['initialSetupModal', () => closeInitialSetupModal(true)],
        ['shortcutsModal', closeShortcutsModal],
        ['entryIntentModal', () => closeEntryIntentModal({ restoreFocus: true })],
        ['entryModal', () => closeEntryModal()],
        ['holidaysModal', closeHolidaysModal],
        ['settingsModal', closeSettingsModal]
      ]);

      const openLayers = [];
      for (const [id, fn] of internalClosers.entries()) {
        const el = document.getElementById(id);
        if (isLayerOpen(el)) {
          openLayers.push({ id, el, seq: Number(el.dataset.shOpenSeq || 0), closeFn: fn });
        }
      }
      for (const ext of externalModals) {
        const el = document.getElementById(ext.id);
        if (isLayerOpen(el)) {
          openLayers.push({ id: ext.id, el, seq: Number(el.dataset.shOpenSeq || 0), closeFn: ext.closeFn });
        }
      }

      if (!openLayers.length) return false;
      openLayers.sort((a, b) => b.seq - a.seq);
      const topLayer = openLayers[0];

      // Respeita sub-painel "Calcular pelo ponto" antes de fechar o modal pai
      if (topLayer.id === 'entryModal') {
        const punchPanel = document.getElementById('punchCalcPanel');
        if (punchPanel && !punchPanel.classList.contains('hidden')) {
          punchPanel.classList.add('hidden');
          document.getElementById('togglePunchCalcBtn')?.setAttribute('aria-expanded', 'false');
          document.getElementById('togglePunchCalcBtn')?.focus();
          return true;
        }
      }

      topLayer.closeFn();
      return true;
    }
  };
}
