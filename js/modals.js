import {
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
import { fetchHolidaysForYear, getHolidayNameForDate, getRecentUnloggedHolidays } from './holidays.js';
import { getLastManualCredit, loadPunchMemory, savePunchMemory } from './quick-entry.js';
import { formatHourWorth } from './rules-catalog.js';
import { applyMultiplierToMinutes, computePunchBalance, formatHHMM, maskPrivacyHours, parseDurationToMinutes } from './time.js';
import {
  clearAllInlineErrors,
  clearInlineFieldError,
  closeAnimatedModal,
  isLayerOpen,
  openAnimatedModal,
  renderLucideIcons,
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

  // Janelas deste arquivo; as outras janelas e as telas (js/telas.js) entram por registerExternalModal
  const OWN_CLOSERS = {
    confirmModal: () => resolveConfirm(false),
    writeOffModal: () => closeWriteOffModal(),
    shortcutsModal: () => closeShortcutsModal(),
    entryIntentModal: () => closeEntryIntentModal({ restoreFocus: true }),
    entryModal: () => closeEntryModal()
  };

  /** O que está aberto, com o de cima primeiro. */
  function getOpenLayers() {
    return [
      ...Object.entries(OWN_CLOSERS).map(([id, closeFn]) => ({ id, closeFn })),
      ...externalModals
    ].map((layer) => ({ ...layer, el: document.getElementById(layer.id) }))
      .filter(({ el }) => isLayerOpen(el))
      .sort((a, b) => Number(b.el.dataset.shOpenSeq || 0) - Number(a.el.dataset.shOpenSeq || 0));
  }

  // Tela de dentro do app não é janela: o Tab segue para a barra e o menu
  const getOpenWindow = () => getOpenLayers().find(({ el }) => !el.classList.contains('s-tela'))?.el || null;

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const modal = getOpenWindow();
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
    title = 'Confirmar',
    message = 'Quer continuar?',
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

      document.getElementById('confirmTitle').textContent = title;
      document.getElementById('confirmMessage').textContent = message;
      okBtn.textContent = confirmText;
      cancelBtn.textContent = cancelText;

      okBtn.className = `s-bt s-cresce ${variant === 'danger' ? 's-bt-perigo' : 's-bt1'}`;

      openAnimatedModal(modal);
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

  const isHolidayCredit = () => getActiveEntryType() === 'credit' && document.getElementById('entryCategory').value === 'holiday';

  function resolveEntryModalTitle(type, isEditing, source) {
    if (isEditing) return 'Corrigir';
    if (source === 'simulator' || source === 'bridge' || source === 'expiring') return 'Agendar folga';
    if (type === 'debit') return 'Folga';
    return isHolidayCredit() ? 'Trabalhei no feriado' : 'Ganhei horas extras';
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
  document.getElementById('intentHolidayBtn').addEventListener('click', () => {
    closeEntryIntentModal({ restoreFocus: false });
    openEntryModal({ type: 'credit', category: 'holiday', date: getLastHoliday()?.date }, false, { source: 'intent' });
  });

  /** Feriado recente que ainda não foi anotado. */
  function getLastHoliday() {
    return getRecentUnloggedHolidays(ctx.getEntries(), getLocalDateISO(), ctx.getSettings().stateUf || 'SP')[0] || null;
  }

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
    }

    const ctxBadge = document.getElementById('entryContextBadge');
    const ctxText = document.getElementById('entryContextBadgeText');
    if (ctxBadge && ctxText) {
      ctxBadge.classList.toggle('hidden', !isHolidayLocked);
      if (isHolidayLocked) {
        const dStr = date || document.getElementById('entryDate')?.value || getLocalDateISO();
        const holidayName = getHolidayNameForDate(dStr, ctx.getSettings().stateUf || 'SP');
        ctxText.textContent = `${getWeekdayShortBR(dStr).toLowerCase()}, ${formatDateBR(dStr)}${holidayName ? `, ${holidayName}` : ''}`;
      }
    }

    document.getElementById('entryDateWrapper').classList.toggle('hidden', isHolidayLocked);
    // Folga nova usa sempre a mesma categoria; ao corrigir e nas horas ganhas dá para escolher
    document.getElementById('entryCategoryWrapper').classList.toggle('hidden', isHolidayLocked || (!isCredit && !isEditing));

    // Na folga, o cálculo pelo ponto é raro: fica em "Mais opções"
    const punchBtn = document.getElementById('togglePunchCalcBtn');
    const punchSlot = document.getElementById(isCredit ? 'punchSlotCredit' : 'punchSlotDebit');
    if (punchBtn.parentElement !== punchSlot) punchSlot.append(punchBtn);

    // Quem já escreveu alguma descrição continua com o campo à vista
    const titleWrap = document.getElementById('entryTitleWrap');
    if (ctx.getEntries().some(hasOwnTitle)) document.getElementById('entryTitleSlot').append(titleWrap);
    else document.getElementById('entryAdvancedBox').prepend(titleWrap);

    syncRepeatLastButton(isCredit && !isEditing && source === 'intent' && !isHolidayCredit());
    document.getElementById('expiryFieldWrapper').classList.toggle('hidden', !isCredit);
    document.getElementById('entryEditTypeWrapper')?.classList.toggle('hidden', !isEditing);

    const modeToggle = document.getElementById('entryDateModeToggle');
    const allowMulti = !isCredit && !isEditing;
    modeToggle?.classList.toggle('hidden', !allowMulti);
    if (!allowMulti) setEntryDateMode('single');
  }

  /** Descrição escrita pela pessoa, e não a que o app põe quando ela deixa em branco. */
  function hasOwnTitle(entry) {
    const title = String(entry.title || '').trim();
    if (!title || entry.isDemo || entry.category === 'adjustment') return false;
    return title !== ENTRY_CATEGORIES[entry.category]?.label
      && title !== getHolidayNameForDate(entry.date, ctx.getSettings().stateUf || 'SP');
  }

  function syncRepeatLastButton(isAllowed) {
    const last = isAllowed ? getLastManualCredit(ctx.getEntries()) : null;
    document.getElementById('repeatLastBtn').classList.toggle('hidden', !last);
    if (!last) return;
    const duration = formatHHMM(last.workedMinutes);
    document.getElementById('repeatLastText').textContent = ctx.isPrivacyMode() ? maskPrivacyHours(duration) : duration;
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
    ctx.showToast('Igual à última. Confira e salve.');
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
      const isHoliday = calHolidayDates.has(iso);
      const cls = `${isHoliday ? 'is-feriado' : ''} ${iso === getLocalDateISO() ? 'is-hoje' : ''}`.trim();
      cells.push(`<button type="button" data-cal-iso="${iso}" aria-pressed="${multiDaySelected.has(iso)}" aria-label="${formatDateBR(iso)}${isHoliday ? ', feriado' : ''}" class="${cls}">${day}</button>`);
    }
    grid.innerHTML = cells.join('');

    const sortedDates = [...multiDaySelected].sort();
    chipsContainer.innerHTML = sortedDates.map((iso) => {
      const shortLabel = `${getWeekdayShortBR(iso).toLowerCase()}, ${formatDateBR(iso).slice(0, 5)}`;
      return `<button type="button" data-remove-cal-iso="${iso}" aria-label="Tirar ${escapeHtml(shortLabel)}" class="s-opcao">${escapeHtml(shortLabel)}<span aria-hidden="true">×</span></button>`;
    }).join('');
  }

  function setEntryDateMode(mode) {
    const nextMode = (mode === 'multi' && !entryModalContext.isEditing && getActiveEntryType() === 'debit')
      ? 'multi'
      : 'single';
    entryDateMode = nextMode;
    const isMulti = nextMode === 'multi';

    document.getElementById('entryDateFieldWrap')?.classList.toggle('hidden', isMulti);
    document.getElementById('entryMultiDayBox')?.classList.toggle('hidden', !isMulti);
    const dateInput = document.getElementById('entryDate');
    if (dateInput) dateInput.required = !isMulti;

    document.getElementById('entryMultiDayBtn').classList.toggle('hidden', isMulti);
    document.getElementById('entrySingleDayBtn').classList.toggle('hidden', !isMulti);
    document.getElementById('entryDurationLabel').textContent = isMulti ? 'Quanto tempo por dia?' : 'Quanto tempo?';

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

  function setDurationParts(totalMinutes) {
    const safeMins = Math.max(0, Math.round(Number(totalMinutes) || 0));
    const hh = Math.min(999, Math.floor(safeMins / 60));
    const mm = safeMins % 60;
    // Sem tempo escolhido, os campos ficam vazios em vez de mostrar zero
    document.getElementById('entryHoursPart').value = safeMins ? String(hh) : '';
    document.getElementById('entryMinutesPart').value = safeMins ? String(mm).padStart(2, '0') : '';
  }

  function syncEntryTitlePlaceholder(typeVal = null) {
    const titleInput = document.getElementById('entryTitle');
    if (!titleInput) return;
    const type = typeVal || getActiveEntryType();
    titleInput.placeholder = type === 'debit'
      ? 'Ex.: consulta médica'
      : 'Ex.: fechamento do mês';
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
      notes.push(ctx.isPrivacyMode?.() ? 'Faltam horas: com esta folga, você vai ficar devendo.' : `Faltam horas: com esta folga e o que já está marcado, você vai ficar devendo ${formatHHMM(Math.abs(after))}.`);
    }
    if (!notes.length) return true;
    return confirmDialog({
      title: repeated.length ? 'Já tem folga nesse dia' : 'Essa folga passa do seu saldo',
      message: `${notes.join(' ')} Quer salvar mesmo assim?`,
      confirmText: 'Salvar mesmo assim',
      cancelText: 'Voltar',
      variant: 'warning'
    });
  }

  function syncEntryDateShortcutsUI() {
    const val = document.getElementById('entryDate')?.value || '';
    const today = getLocalDateISO();
    const yesterday = addDaysToISO(today, -1);
    const todayBtn = document.getElementById('entryDateTodayBtn');
    const yesterdayBtn = document.getElementById('entryDateYesterdayBtn');
    todayBtn?.setAttribute('aria-pressed', String(val === today));
    yesterdayBtn?.setAttribute('aria-pressed', String(val === yesterday));

    // Feriado: o último que falta anotar toma o lugar de "Ontem"
    const holidayBtn = document.getElementById('entryDateHolidayBtn');
    const holiday = isHolidayCredit() && !document.getElementById('entryId').value ? getLastHoliday() : null;
    const showHoliday = Boolean(holiday && holiday.date !== today);
    holidayBtn.classList.toggle('hidden', !showHoliday);
    yesterdayBtn?.classList.toggle('hidden', showHoliday);
    if (showHoliday) {
      holidayBtn.dataset.date = holiday.date;
      holidayBtn.textContent = `${holiday.name.split('(')[0].trim()}, ${formatDateBR(holiday.date).slice(0, 5)}`;
      holidayBtn.setAttribute('aria-pressed', String(val === holiday.date));
    }

    const isKnownDate = isValidISODate(val);
    const holidayName = isKnownDate ? getHolidayNameForDate(val, ctx.getSettings().stateUf || 'SP') : '';
    const weekday = isKnownDate ? new Date(`${val}T12:00:00`).toLocaleDateString('pt-BR', { weekday: 'long' }).replace('-feira', '') : '';
    document.getElementById('entryDateHint').textContent =
      `${weekday.charAt(0).toUpperCase()}${weekday.slice(1)}${holidayName ? `, ${holidayName}` : ''}`;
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
      btn.setAttribute('aria-pressed', String(isMatch));
    });

    halfBtn?.setAttribute('aria-pressed', String(matchedHalf));
    fullBtn?.setAttribute('aria-pressed', String(matchedFull));
  }

  /** Só troca o texto quando ele muda: refazer o botão no meio do toque faria o toque se perder. */
  function setSubmitLabel(html) {
    const btn = document.getElementById('entrySubmitBtn');
    if (btn.dataset.label === html) return;
    btn.dataset.label = html;
    btn.innerHTML = html;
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

    const baseMins = readEntryDuration();
    syncDurationQuickChipsSelection(baseMins);
    syncEntryDateShortcutsUI();
    syncFormStage();
    syncAdvancedLabel();
    document.getElementById('entryModalTitle').textContent = resolveEntryModalTitle(type, isEditing, entryModalContext.source);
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
        baseMins ? `Trabalhou ${formatHHMM(baseMins)}, entram ${formatHHMM(creditedMins)}` : '';

      if (liveSummary) {
        liveSummary.innerHTML = baseMins
          ? `<strong>Vai entrar <span class="s-h s-ganho">${escapeHtml(formattedCredited)}</span></strong>`
          : 'Escolha quanto tempo foi.';
      }
      if (liveSub) {
        const expVal = document.getElementById('entryExpiry')?.value;
        const subParts = [];
        if (mult !== 1) subParts.push(`1 hora vale ${formatHourWorth(mult)}`);
        if (expVal) subParts.push(`Vence em ${formatDateBR(expVal)}`);
        if (statusVal === 'planned') subParts.push('Só entra depois que você confirmar');
        liveSub.textContent = subParts.join('. ');
        liveSub.classList.toggle('hidden', !baseMins || subParts.length === 0);
      }
      if (submitBtn && submitBtn.dataset.busy !== '1') {
        submitBtn.disabled = false;
        setSubmitLabel(baseMins ? `Salvar <span class="s-h">${escapeHtml(formattedCredited)}</span>` : 'Salvar');
      }
    } else if (entryDateMode === 'multi' && !isEditing) {
      const count = multiDaySelected.size;
      const totalDebit = count * baseMins;
      const formattedTotal = formatHHMM(-totalDebit, true);
      if (liveSummary) {
        liveSummary.innerHTML = count === 0
          ? 'Toque nos dias da folga.'
          : `<strong>${count} ${count === 1 ? 'dia' : 'dias'}. Vai descontar <span class="s-h s-folga">${escapeHtml(formattedTotal)}</span></strong>`;
      }
      if (liveSub) {
        liveSub.textContent = count > 0 ? `${formatHHMM(baseMins)} por dia` : '';
        liveSub.classList.toggle('hidden', count === 0);
      }
      if (submitBtn && submitBtn.dataset.busy !== '1') {
        submitBtn.disabled = count === 0;
        setSubmitLabel(count === 0
          ? 'Toque nos dias da folga'
          : `Salvar ${count === 1 ? 'folga' : `${count} folgas`} <span class="s-h">${escapeHtml(formattedTotal)}</span>`);
      }
    } else {
      const formattedDebit = formatHHMM(-getEntryMinutes(type, baseMins, 1.0), true);
      if (liveSummary) {
        liveSummary.innerHTML = baseMins
          ? `<strong>${statusVal === 'planned' ? 'Folga de' : 'Vai descontar'} <span class="s-h s-folga">${escapeHtml(statusVal === 'planned' ? formatHHMM(baseMins) : formattedDebit)}</span></strong>`
          : 'Escolha quanto tempo de folga.';
      }
      if (liveSub) {
        const subText = statusVal === 'planned' ? 'Ainda não sai do saldo. Depois da folga, toque nela no Início e em Já tirei.' : '';
        liveSub.textContent = subText;
        liveSub.classList.toggle('hidden', !subText);
      }
      if (submitBtn && submitBtn.dataset.busy !== '1') {
        submitBtn.disabled = false;
        setSubmitLabel(baseMins ? `Salvar folga <span class="s-h">${escapeHtml(formattedDebit)}</span>` : 'Salvar folga');
      }
    }
  }

  function setEntryAdvancedOpen(isOpen) {
    document.getElementById('entryAdvancedBox')?.classList.toggle('hidden', !isOpen);
    document.getElementById('toggleEntryAdvancedBtn')?.setAttribute('aria-expanded', String(Boolean(isOpen)));
  }

  const getRulePresetForCategory = (cat) => (cat === 'holiday' ? 'union_holiday' : cat === 'overtime' ? 'union_overtime' : '1.0');

  /** Quantos campos de "Mais opções" fogem do que o app já preenche sozinho. */
  function countAdvancedFilled() {
    const value = (id) => document.getElementById(id).value.trim();
    const isCredit = getActiveEntryType() === 'credit';
    const date = value('entryDate');
    const cat = value('entryCategory');
    const title = value('entryTitle');
    const isTitleInside = document.getElementById('entryAdvancedBox').contains(document.getElementById('entryTitleWrap'));
    const defaultStatus = date > getLocalDateISO() ? 'planned' : 'realized';
    return [
      isTitleInside && title && title !== ENTRY_CATEGORIES[cat]?.label && title !== getHolidayNameForDate(date, ctx.getSettings().stateUf || 'SP'),
      value('entryNotes'),
      entryDateMode === 'single' && value('entryStatus') !== defaultStatus,
      cat !== (isCredit ? (cat === 'holiday' ? 'holiday' : 'overtime') : 'time_off'),
      isCredit && value('entryRulePreset') !== getRulePresetForCategory(cat),
      isCredit && date && value('entryExpiry') !== addDaysToISO(date, ctx.getSettings().expiryDays)
    ].filter(Boolean).length;
  }

  function syncAdvancedLabel() {
    const count = countAdvancedFilled();
    document.getElementById('entryAdvancedToggleLabel').textContent =
      `Mais opções${count ? ` (${count} ${count === 1 ? 'preenchida' : 'preenchidas'})` : ''}`;
  }

  function syncFormStage() {
    const stage = document.getElementById('entryLeaveStage').value;
    document.querySelectorAll('[data-form-stage]').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.formStage === stage));
    });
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
    setEntryDateMode('single');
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
    setEntryAdvancedOpen(false);
    setPunchOpen(false);
    openAnimatedModal(modal);
    renderLucideIcons(modal);
    document.getElementById('entryFormBody').scrollTop = 0;
    focusDesktopOnly(document.getElementById('entryHoursPart'));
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

  document.getElementById('entryDateHolidayBtn').addEventListener('click', (e) => {
    applyEntryDateShortcut(e.currentTarget.dataset.date);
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
      // "1h 90min" vira 2:30
      setDurationParts(readEntryDuration());
      updateEntryComputedPreview();
    });
  });
  document.getElementById('entryRulePreset').addEventListener('change', updateEntryComputedPreview);
  document.getElementById('entryCustomMultiplier').addEventListener('input', updateEntryComputedPreview);
  document.getElementById('entryStatus')?.addEventListener('change', updateEntryComputedPreview);
  document.getElementById('entryExpiry')?.addEventListener('change', updateEntryComputedPreview);
  document.getElementById('toggleEntryAdvancedBtn')?.addEventListener('click', () => {
    setEntryAdvancedOpen(document.getElementById('entryAdvancedBox').classList.contains('hidden'));
  });
  ['entryTitle', 'entryNotes'].forEach((id) => document.getElementById(id).addEventListener('input', syncAdvancedLabel));
  document.querySelectorAll('[data-form-stage]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById('entryLeaveStage').value = btn.dataset.formStage;
      syncFormStage();
    });
  });
  // Campo recusado pelo navegador dentro de "Mais opções": abre para a pessoa ver qual é
  document.getElementById('entryForm').addEventListener('invalid', (e) => {
    if (document.getElementById('entryAdvancedBox').contains(e.target)) setEntryAdvancedOpen(true);
  }, true);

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
    // Esvaziado uma vez só, o Safari ainda trata o horário como inválido e o Salvar não faz nada
    const exitInput = document.getElementById('punchOut');
    exitInput.value = '';
    exitInput.value = '';
    if (punchMemory.breakText) document.getElementById('punchCustomBreakInput').value = punchMemory.breakText;
  }

  /** Dia comum de trabalho: em fim de semana e feriado a resposta dos outros dias não serve. */
  function isRegularWorkday() {
    const date = document.getElementById('entryDate').value;
    return Boolean(date) && !isWeekendISO(date) && !getHolidayNameForDate(date, ctx.getSettings().stateUf || 'SP');
  }

  function syncPunchScope() {
    const isCredit = getActiveEntryType() === 'credit';
    document.getElementById('punchScopeBox').classList.toggle('hidden', isHolidayCredit());
    document.getElementById('punchOnlyExtraLabel').textContent = isCredit ? 'Só da hora extra' : 'Só do tempo fora';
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
      btn.setAttribute('aria-pressed', String(btn.dataset.punchBreak === selectedPunchBreakMode));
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
    const applyBtn = document.getElementById('applyPunchCalcBtn');
    const usedMins = res && getPunchWholeDay() !== null ? (getPunchWholeDay() ? res.durationMinutes : res.workedMinutes) : 0;
    applyBtn.textContent = usedMins > 0 ? `Usar ${formatHHMM(usedMins)}` : 'Usar';

    if (!preview) return;
    if (!res) {
      preview.textContent = exitVal === '--:--' ? 'Falta a hora da saída.' : 'Confira a entrada, a saída e o intervalo (ex.: 30 ou 01:00).';
      return;
    }

    const dayNote = res.crossesMidnight ? ' (dia seguinte)' : '';
    const breakNote = res.breakMinutes > 0
      ? `, menos ${formatHHMM(res.breakMinutes)} de intervalo`
      : ' (sem intervalo)';
    const baseFormula = `${entryVal} às ${exitVal}${dayNote}${breakNote} = ${formatHHMM(res.workedMinutes)}`;

    if (isHolidayCredit()) {
      preview.textContent = `${baseFormula}. No feriado conta o tempo todo.`;
    } else if (getPunchWholeDay()) {
      if (res.diffMinutes === 0) {
        preview.textContent = `${baseFormula}. Igual ao seu horário.`;
      } else {
        const diff = formatHHMM(Math.abs(res.diffMinutes));
        const tag = res.suggestedType === 'credit' ? `passou ${diff} do seu horário` : `faltaram ${diff} para o seu horário`;
        preview.textContent = `${baseFormula}. ${tag.charAt(0).toUpperCase()}${tag.slice(1)}.`;
      }
    } else {
      preview.textContent = baseFormula;
    }
  }

  /** Com o ponto aberto, os atalhos e os campos de tempo dão lugar a ele. */
  function setPunchOpen(isOpen) {
    document.getElementById('punchCalcPanel').classList.toggle('hidden', !isOpen);
    document.getElementById('durationQuickChips').classList.toggle('hidden', isOpen);
    document.getElementById('entryDurationFields').classList.toggle('hidden', isOpen);
    document.getElementById('togglePunchCalcBtn').setAttribute('aria-expanded', String(isOpen));
    document.getElementById('togglePunchCalcBtn').textContent = isOpen ? 'Preencher à mão' : 'Calcular pelo ponto';
  }

  document.getElementById('togglePunchCalcBtn').addEventListener('click', () => {
    const willOpen = document.getElementById('punchCalcPanel').classList.contains('hidden');
    setPunchOpen(willOpen);
    if (willOpen) {
      clearInlineFieldError('entryDurationWrap');
      document.getElementById('punchScopeError').textContent = '';
      syncPunchBreakChipsUI();
      updatePunchCalcPreview();
      document.getElementById('entryDurationWrap').scrollIntoView({ block: 'nearest' });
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
      ctx.showToast('Confira a entrada e a saída');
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
      ctx.showToast('Deu o seu horário certo, sem hora a mais nem a menos');
      return;
    }

    // Só troca o formulário quando o ponto muda o tipo; senão a categoria e a regra escolhidas ficam
    if (compareWithJourney && res.suggestedType !== getActiveEntryType()) {
      applyEntryTypeSwitch(res.suggestedType);
    }

    clearInlineFieldError('entryDurationWrap', 'entryHoursPart');
    setDurationParts(appliedMins);
    updateEntryComputedPreview();
    setPunchOpen(false);
    ctx.showToast(`Tempo preenchido: ${formatHHMM(appliedMins)}`);
  });

  document.getElementById('entrySingleDayBtn')?.addEventListener('click', () => { setEntryDateMode('single'); document.getElementById('entryMultiDayBtn').focus(); });
  document.getElementById('entryMultiDayBtn')?.addEventListener('click', () => { setEntryDateMode('multi'); document.getElementById('entrySingleDayBtn').focus(); });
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
      const punchOpen = !document.getElementById('punchCalcPanel').classList.contains('hidden') && getPunchCalcResult();
      const punchHint = getPunchWholeDay() === null
        ? `Escolha “Do meu dia inteiro” ou “${document.getElementById('punchOnlyExtraLabel').textContent}” e toque em Usar.`
        : 'Toque em Usar antes de salvar.';
      triggerInlineFieldError('entryDurationWrap', 'entryHoursPart', punchOpen ? punchHint : 'Falta dizer quanto tempo foi.');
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
        ctx.showToast('Toque nos dias da folga.');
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
          const word = batchEntries.every((entry) => entry.status === 'planned') ? 'marcada' : 'anotada';
          ctx.showToast(batchEntries.length === 1 ? `1 folga ${word}` : `${batchEntries.length} folgas ${word}s`);
          closeEntryModal();
          ctx.goHome?.();
        }
      });
      return;
    }

    const entryDate = document.getElementById('entryDate').value;
    if (!entryDate) {
      triggerInlineFieldError('entryDateFieldWrap', 'entryDate', 'Falta dizer o dia.');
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
        title: 'Isso já está anotado?',
        message: `Em ${formatDateBR(entryDate)} já existe “${entryTitle}”, com ${formatHHMM(existingSame.minutes)}. Quer salvar mais uma?`,
        confirmText: 'Salvar mesmo assim',
        cancelText: 'Voltar',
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
      if (!ok) return;
      closeEntryModal();
      // Quem anotou a partir de Feriados ou Simular folga vê o saldo novo
      ctx.goHome?.();
    });
  });

  // ==================== MODAL: ENCERRAMENTO / BAIXA DE CRÉDITO EXPIRADO ====================
  let writeOffTarget = null;
  let writeOffReason = null; // 'expired' | 'settled'; a pessoa escolhe

  function syncWriteOffReasonUI() {
    const expBtn = document.getElementById('writeOffReasonExpiredBtn');
    const setBtn = document.getElementById('writeOffReasonSettledBtn');
    expBtn?.setAttribute('aria-pressed', String(writeOffReason === 'expired'));
    setBtn?.setAttribute('aria-pressed', String(writeOffReason === 'settled'));
    const okBtn = document.getElementById('confirmWriteOffBtn');
    if (okBtn) {
      okBtn.disabled = !writeOffReason;
      okBtn.textContent = writeOffReason
        ? `Tirar ${formatHHMM(writeOffTarget?.remainingMinutes || 0)} do saldo`
        : 'Escolha o que aconteceu';
    }
  }

  function openWriteOffModal(entryItem, remainingMinutes) {
    if (!entryItem || entryItem.type !== 'credit') return;
    const remMins = Math.max(0, Math.round(Number(remainingMinutes) || 0));
    if (remMins <= 0) {
      ctx.showToast('Essas horas já foram todas usadas');
      return;
    }

    lastFocusedEl = document.activeElement;
    writeOffTarget = { entry: entryItem, remainingMinutes: remMins };
    writeOffReason = null;

    const summaryEl = document.getElementById('writeOffSummaryText');
    if (summaryEl) {
      summaryEl.textContent =
        `“${entryItem.title}”, de ${formatDateBR(entryItem.date)}, ainda tem ${formatHHMM(remMins)} no seu saldo. Essas horas só saem se você encerrar. O que aconteceu?`;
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

    await runWithButtonLoading(btn, 'Salvando...', async () => {
      const ok = await ctx.saveEntry(writeOffEntry);
      if (ok) {
        draftIds.clear();
        closeWriteOffModal();
        ctx.showToast(`${formatHHMM(remainingMinutes)} saíram do seu saldo`, {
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
    openWriteOffModal,
    closeWriteOffModal,
    captureLastFocus,
    draftId,
    clearDrafts: () => draftIds.clear(),
    restoreLastFocus,
    focusDesktopOnly,
    /** Janela aberta por cima do app. */
    hasOpenWindow: () => Boolean(getOpenWindow()),
    /** Janela, ou tela com algo sendo preenchido (data-segura): não é hora de trocar os dados por baixo. */
    hasOpenModal: () => getOpenLayers().some(({ el }) => !el.classList.contains('s-tela') || el.hasAttribute('data-segura')),
    /** onCloseAll: como fechar ao sair da conta, quando isso não é o mesmo que a pessoa fechar. */
    registerExternalModal(id, closeFn, { onCloseAll = closeFn } = {}) {
      if (id && typeof closeFn === 'function') {
        externalModals.push({ id, closeFn, onCloseAll });
      }
    },
    closeLayer(id) {
      getOpenLayers().find((layer) => layer.id === id)?.closeFn();
    },
    closeAllModals() {
      getOpenLayers().forEach(({ el, onCloseAll }) => {
        if (onCloseAll) onCloseAll();
        else closeAnimatedModal(el);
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

      const [topLayer] = getOpenLayers();
      if (!topLayer) return false;

      // Respeita sub-painel "Calcular pelo ponto" antes de fechar o modal pai
      if (topLayer.id === 'entryModal') {
        const punchPanel = document.getElementById('punchCalcPanel');
        if (punchPanel && !punchPanel.classList.contains('hidden')) {
          setPunchOpen(false);
          document.getElementById('togglePunchCalcBtn')?.focus();
          return true;
        }
      }

      topLayer.closeFn();
      return true;
    }
  };
}
