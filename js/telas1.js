// Telas 1: Feriados, Simular folga, Horas que vencem e Gráficos.
// O main.js só entrega os dados (ctx) e chama render() quando algo muda.
import { destroyCharts, renderCharts, renderDeadlines } from './charts.js';
import { BRAZIL_UFS, STORAGE_KEYS, addDaysToISO, escapeHtml, formatDateBR, getLocalDateISO, getWeekdayShortBR, isWeekendISO } from './config.js';
import { fetchHolidaysForYear, getHolidayBridgeOpportunity, getRecentUnloggedHolidays, isHolidayAlreadyInEntries } from './holidays.js';
import { runWithButtonLoading } from './modals.js';
import { goToScreen, isScreenOpen, onScreenOpen, openScreen, setFoldOpen, setScreenOpener } from './telas.js';
import { applyMultiplierToMinutes, computeChronologicalAndFIFO, formatHHMM, parseDurationToMinutes } from './time.js';
import { clearAllInlineErrors, clearInlineFieldError, closeAnimatedModal, openAnimatedModal, prefersReducedMotion, renderLucideIcons, triggerInlineFieldError } from './ui-motion.js';
import { ensureChartJs } from './vendor-loader.js';

export function createFirstScreens(ctx) {
  const { draftId, clearDrafts } = ctx.modals;

  // ==================== FERIADOS ====================
  let holidayYear = new Date().getFullYear();
  let holidayFilter = 'all'; // 'all' | 'upcoming' | 'available'
  let currentHolidayList = [];
  const selectedHolidayDates = new Set();
  let isPickingHolidays = false; // "Anotar vários de uma vez": a lista vira caixinhas
  let showAllHolidays = false;

  function getActiveHolidayUf() {
    return ctx.getSettings().stateUf || localStorage.getItem(STORAGE_KEYS.HOLIDAY_UF) || 'SP';
  }

  function updateHolidayFilterPillsUI() {
    document.querySelectorAll('.holiday-view-pill').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.holidayFilter === holidayFilter));
    });
    document.getElementById('holidaysListTitle').textContent = holidayFilter === 'upcoming' ? 'Próximos feriados' : 'Todos do ano';
  }

  /** Quanto entra no saldo por um feriado trabalhado, pela regra da pessoa. */
  function getHolidayCredit(workedMinutes) {
    return applyMultiplierToMinutes(workedMinutes, Number(ctx.getSettings().holidayMultiplier) || 1.0);
  }

  function syncHolidaysBatchFooterUI() {
    const label = document.getElementById('importSelectedHolidaysLabel');
    if (!label) return; // o botão mostra "Salvando..."
    const count = selectedHolidayDates.size;
    const total = ctx.formatHours(count * getHolidayCredit(getHolidayBatchWorkedMinutes()), true);
    label.textContent = count
      ? `Anotar ${count} ${count === 1 ? 'feriado' : 'feriados'} (${total})`
      : 'Marque os feriados na lista';
  }

  function setHolidayPicking(isPicking) {
    isPickingHolidays = isPicking;
    selectedHolidayDates.clear();
    document.getElementById('holidayPickActions').classList.toggle('hidden', !isPicking);
    document.getElementById('holidayBatchSection').classList.toggle('hidden', !isPicking);
    document.getElementById('holidayBatchStartBtn').classList.toggle('hidden', isPicking);
    // Só nesta parte a tela tem botão cheio
    document.getElementById('holidaysModal').toggleAttribute('data-principal', isPicking);
  }

  const UFS_COM_DA = ['BA', 'PB'];
  const UFS_SEM_ARTIGO = ['AL', 'GO', 'MG', 'PE', 'RO', 'RR', 'SC', 'SP', 'SE'];

  /** "de São Paulo", "da Bahia", "do Paraná" ou, com 'em', "em São Paulo", "na Bahia", "no Paraná". */
  function withState(preposition, ufCode) {
    const name = BRAZIL_UFS.find((u) => u.code === ufCode)?.name || ufCode;
    if (UFS_SEM_ARTIGO.includes(ufCode)) return `${preposition} ${name}`;
    return `${preposition === 'de' ? 'd' : 'n'}${UFS_COM_DA.includes(ufCode) ? 'a' : 'o'} ${name}`;
  }

  function formatHolidayMetaSubtitle(ufCode, year) {
    if (!ufCode || ufCode === 'NONE') return `Feriados nacionais, ${year}`;
    return `Feriados ${withState('de', ufCode)}, ${year}`;
  }

  /** O que aparece embaixo do nome: quando é, ponto facultativo, estado e fim de semana. */
  function describeHoliday(h) {
    const parts = [];
    if (h.isToday) parts.push('Hoje');
    else if (!h.isPast && h.daysDiff <= 45) parts.push(h.daysDiff === 1 ? 'Amanhã' : `Em ${h.daysDiff} dias`);
    const scope = String(h.scope || 'Nacional');
    const uf = scope.match(/\b[A-Z]{2}\b/)?.[0];
    if (scope.startsWith('Facultativo')) parts.push(`Ponto facultativo${uf ? ` ${withState('em', uf)}` : ''}`);
    else if (uf) parts.push(`Feriado ${withState('em', uf)}`);
    if (isWeekendISO(h.date)) parts.push('Fim de semana');
    return parts.map((part, index) => (index ? part[0].toLowerCase() + part.slice(1) : part)).join(', ');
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
    const credited = getHolidayCredit(journey);
    box.innerHTML = `
      <h2 class="s-titulo">${recentHolidays.length === 1 ? 'Você trabalhou neste dia?' : 'Você trabalhou em algum destes dias?'}</h2>
      <ul>${recentHolidays.map((h) => `
        <li>
          <span><b>${escapeHtml(h.name)}</b><span class="s-fraco">${getWeekdayShortBR(h.date).toLowerCase()}, ${formatDateBR(h.date)}</span></span>
          <button type="button" data-recent-holiday="${h.date}" aria-label="Trabalhei em ${escapeHtml(h.name)}">Trabalhei</button>
        </li>`).join('')}
      </ul>
      <p class="s-fraco">O botão Trabalhei anota 1 dia, ${formatHHMM(journey)}, e soma ${ctx.formatHours(credited, true)}. Fez outro horário? Corrija depois, no Início.</p>`;
  }

  document.getElementById('recentHolidaysBox')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-recent-holiday]');
    const holiday = btn && recentHolidays.find((h) => h.date === btn.dataset.recentHoliday);
    if (!holiday) return;
    const entry = buildHolidayEntry(holiday, Number(ctx.getSettings().dailyMinutes) || 480);
    await runWithButtonLoading(btn, 'Salvando...', async () => {
      if (!(await ctx.addEntriesBatch([entry]))) return;
      clearDrafts();
      renderHolidaysModalList();
      announceHolidays([entry], `${holiday.name} anotado: ${ctx.formatHours(entry.minutes, true)}`);
    });
  });

  function holidayRowHtml(h, entries) {
    const already = isHolidayAlreadyInEntries(entries, h.date, h.name);
    const name = escapeHtml(h.name);
    const weekday = getWeekdayShortBR(h.date).toLowerCase();
    const about = escapeHtml(describeHoliday(h));
    const done = already ? '<span class="s-tag is-neutra">Já anotado</span>' : '';

    if (isPickingHolidays) {
      return `
        <label class="s-linha t1-marcar">
          <input type="checkbox" data-holiday-date="${h.date}" aria-label="Marcar ${name}" ${already ? 'disabled' : ''} ${!already && selectedHolidayDates.has(h.date) ? 'checked' : ''} class="holiday-checkbox" />
          <span class="s-meio"><b>${name}</b><small>${weekday}, ${formatDateBR(h.date)}</small>${about ? `<small>${about}</small>` : ''}${done}</span>
        </label>`;
    }

    const bridge = getHolidayBridgeOpportunity(h, entries);
    let bridgeHtml = '';
    if (bridge?.alreadyScheduled) bridgeHtml = '<span class="s-tag">Folga marcada</span>';
    else if (bridge) {
      const label = `Emendar ${getWeekdayShortBR(bridge.bridgeDate).toLowerCase()} ${formatDateBR(bridge.bridgeDate).slice(0, 5)}`;
      bridgeHtml = `<button type="button" data-bridge-holiday-date="${h.date}" data-bridge-date="${bridge.bridgeDate}" data-bridge-holiday-name="${name}" aria-label="${label}, ${name}" class="schedule-bridge-btn s-lk">${label}</button>`;
    }
    return `
      <div class="s-linha t1-feriado">
        <span class="s-dia"><b>${formatDateBR(h.date).slice(0, 5)}</b><small>${weekday}</small></span>
        <div class="s-meio"><b>${name}</b>${about ? `<small>${about}</small>` : ''}${bridgeHtml}</div>
        ${done || `<button type="button" data-quick-holiday-date="${h.date}" aria-label="Anotar ${name}" class="quick-add-holiday-btn s-lk">Anotar</button>`}
      </div>`;
  }

  function renderHolidaysModalList() {
    renderRecentHolidays();
    const container = document.getElementById('holidaysListContainer');
    const moreBtn = document.getElementById('holidaysMoreBtn');
    const entries = ctx.getEntries();
    document.getElementById('holidayYearDisplay').textContent = String(holidayYear);
    document.getElementById('currentYearHolidayBtn').classList.toggle('hidden', holidayYear === Number(getLocalDateISO().slice(0, 4)));

    const matching = currentHolidayList.filter((h) => {
      if (holidayFilter === 'upcoming') return !h.isPast;
      if (holidayFilter === 'available') return !isHolidayAlreadyInEntries(entries, h.date, h.name);
      return true;
    });
    // Os cinco primeiros bastam no dia a dia; o resto aparece com um toque
    const isShort = holidayFilter === 'upcoming' && !showAllHolidays && !isPickingHolidays && matching.length > 6;
    const visibleItems = isShort ? matching.slice(0, 5) : matching;
    moreBtn.classList.toggle('hidden', !isShort);
    moreBtn.textContent = `Mostrar os outros ${matching.length - 5}`;

    container.innerHTML = visibleItems.length
      ? visibleItems.map((h) => holidayRowHtml(h, entries)).join('')
      : `<p class="t1-nada s-fraco">Nenhum feriado para mostrar em ${holidayYear}.</p>`;
    syncHolidaysBatchFooterUI();
  }

  /** O painel de ano e estado fica embaixo da lista: ela muda de tamanho e ele não sai do lugar. */
  function renderHolidaysKeepingPanel() {
    const panel = document.getElementById('holidayPeriodPanel');
    const topBefore = panel.getClientRects().length ? panel.getBoundingClientRect().top : null;
    renderHolidaysModalList();
    if (topBefore !== null) window.scrollBy({ top: panel.getBoundingClientRect().top - topBefore, behavior: 'instant' });
  }

  function getHolidayBatchWorkedMinutes() {
    const settings = ctx.getSettings();
    const raw = document.getElementById('holidayBatchHHMM')?.value || '';
    const parsed = parseDurationToMinutes(raw);
    return parsed && parsed > 0 ? parsed : (Number(settings.dailyMinutes) || 480);
  }

  function updateHolidaysRulePreview() {
    const workedM = getHolidayBatchWorkedMinutes();
    document.getElementById('holidaysRulePreview').textContent =
      `${formatHHMM(workedM)} em cada feriado. Entram ${formatHHMM(getHolidayCredit(workedM), true)} por feriado.`;
    const journey = Number(ctx.getSettings().dailyMinutes) || 480;
    document.querySelectorAll('[data-holiday-quick-duration]').forEach((btn) => {
      const value = btn.dataset.holidayQuickDuration;
      btn.setAttribute('aria-pressed', String((value === 'journey' ? journey : parseDurationToMinutes(value)) === workedM));
    });
    syncHolidaysBatchFooterUI();
  }

  async function refreshHolidaysView(forceRefresh = false) {
    const ufSelect = document.getElementById('holidayUfSelect');
    const uf = ufSelect.value || getActiveHolidayUf();
    updateHolidaysRulePreview();

    document.getElementById('holidaysMetaText').textContent = `Abrindo ${holidayYear}...`;
    const year = holidayYear;
    const result = await fetchHolidaysForYear(year, uf, forceRefresh);
    // Trocou o ano ou o estado enquanto a internet respondia: vale a busca mais nova
    if (year !== holidayYear || uf !== (ufSelect.value || getActiveHolidayUf())) return;
    currentHolidayList = result.items;
    document.getElementById('holidaysMetaText').textContent = formatHolidayMetaSubtitle(result.stateUf, result.year);
    renderHolidaysKeepingPanel();
  }

  async function openHolidays() {
    const modal = document.getElementById('holidaysModal');
    clearAllInlineErrors(modal);
    document.getElementById('holidayUfSelect').innerHTML = '<option value="NONE">Só nacionais</option>'
      + BRAZIL_UFS.map((u) => `<option value="${u.code}">${escapeHtml(u.name)} (${u.code})</option>`).join('');
    holidayYear = new Date().getFullYear();
    holidayFilter = 'upcoming';
    showAllHolidays = false;
    setHolidayPicking(false);
    setFoldOpen(document.getElementById('holidayPeriodToggleBtn'), false);
    updateHolidayFilterPillsUI();

    const batchInput = document.getElementById('holidayBatchHHMM');
    if (batchInput) {
      batchInput.value = formatHHMM(Number(ctx.getSettings().dailyMinutes) || 480);
    }

    const uf = getActiveHolidayUf();
    document.getElementById('holidayUfSelect').value = uf;
    openAnimatedModal(modal);
    renderLucideIcons(modal);
    await refreshHolidaysView(false);
    // No fim de dezembro não sobra feriado no ano: já mostra o seguinte
    if (holidayFilter === 'upcoming' && currentHolidayList.length && currentHolidayList.every((h) => h.isPast)
      && holidayYear === new Date().getFullYear()) {
      holidayYear += 1;
      await refreshHolidaysView(false);
    }
  }

  const closeHolidays = () => closeAnimatedModal(document.getElementById('holidaysModal'));

  document.getElementById('closeHolidaysModalBtn').addEventListener('click', closeHolidays);
  document.getElementById('holidaysModal').addEventListener('click', (e) => {
    const bridgeBtn = e.target.closest('.schedule-bridge-btn');
    if (bridgeBtn) {
      const bridgeDate = bridgeBtn.dataset.bridgeDate;
      const holidayDate = bridgeBtn.dataset.bridgeHolidayDate;
      const holidayName = bridgeBtn.dataset.bridgeHolidayName || 'Feriado';
      const settings = ctx.getSettings();
      ctx.modals.openEntryModal({
        type: 'debit',
        category: 'time_off',
        date: bridgeDate,
        minutes: settings.dailyMinutes || 480,
        title: `Folga ponte: ${holidayName}`,
        status: bridgeDate <= getLocalDateISO() ? 'realized' : 'planned',
        notes: `Emenda do feriado de ${formatDateBR(holidayDate)}`
      }, false, { source: 'bridge' });
    }
  });

  document.getElementById('prevHolidayYearBtn').addEventListener('click', async () => {
    holidayYear -= 1;
    selectedHolidayDates.clear();
    await refreshHolidaysView(false);
    // Ano sem nada pela frente não deve aparecer vazio
    if (holidayFilter === 'upcoming' && currentHolidayList.length && currentHolidayList.every((h) => h.isPast)) {
      holidayFilter = 'all';
      updateHolidayFilterPillsUI();
      renderHolidaysKeepingPanel();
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
    ctx.showToast(`Feriados de ${holidayYear} atualizados`);
  });

  document.querySelectorAll('.holiday-view-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      holidayFilter = btn.dataset.holidayFilter;
      updateHolidayFilterPillsUI();
      renderHolidaysKeepingPanel();
    });
  });

  document.getElementById('holidaysMoreBtn').addEventListener('click', () => {
    showAllHolidays = true;
    renderHolidaysModalList();
    // O botão sumiu: o teclado continua no primeiro feriado que apareceu
    document.querySelectorAll('#holidaysListContainer > *')[5]?.querySelector('button')?.focus({ preventScroll: true });
  });

  document.getElementById('holidayBatchStartBtn').addEventListener('click', () => {
    setHolidayPicking(true);
    updateHolidaysRulePreview();
    renderHolidaysModalList();
    document.getElementById('holidaysListTitle').scrollIntoView({ block: 'start' });
    document.getElementById('selectAllHolidaysBtn').focus({ preventScroll: true });
  });

  function stopHolidayPicking() {
    setHolidayPicking(false);
    renderHolidaysModalList();
    document.getElementById('holidayBatchStartBtn').focus();
  }

  document.getElementById('holidayBatchCancelBtn').addEventListener('click', stopHolidayPicking);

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
    ctx.modals.openEntryModal({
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
      ctx.showToast('Marque pelo menos um feriado');
      return;
    }

    const batchInput = document.getElementById('holidayBatchHHMM');
    clearInlineFieldError('holidayBatchHoursWrap', 'holidayBatchHHMM');
    const rawBatch = batchInput?.value?.trim() || '';
    const parsedBatch = rawBatch ? parseDurationToMinutes(rawBatch) : (Number(settings.dailyMinutes) || 480);
    if (!parsedBatch || parsedBatch <= 0) {
      triggerInlineFieldError('holidayBatchHoursWrap', 'holidayBatchHHMM', 'Escreva o tempo assim: 08:00 ou 04:00');
      return;
    }

    const btn = document.getElementById('importSelectedHolidaysBtn');
    const newEntries = chosen.map((h) => buildHolidayEntry(h, parsedBatch));

    if (newEntries.length > 1) {
      const proceed = await ctx.modals.confirmDialog({
        title: `Anotar ${newEntries.length} feriados que você trabalhou?`,
        message: `Somam ${ctx.formatHours(newEntries.reduce((sum, entry) => sum + entry.minutes, 0), true)}. Os que ainda não chegaram ficam marcados para depois.`,
        confirmText: 'Anotar',
        cancelText: 'Voltar',
        variant: 'primary'
      });
      if (!proceed) return;
    }

    await runWithButtonLoading(btn, 'Salvando...', async () => {
      const ok = await ctx.addEntriesBatch(newEntries);
      if (ok) {
        clearDrafts();
        stopHolidayPicking();
        announceHolidays(newEntries, `${newEntries.length} ${newEntries.length === 1 ? 'feriado anotado' : 'feriados anotados'}`);
      }
    });
    syncHolidaysBatchFooterUI();
  });

  setScreenOpener('holidaysModal', openHolidays);
  ctx.modals.registerExternalModal('holidaysModal', closeHolidays);

  // ==================== SIMULAR FOLGA ====================
  function formatSimulatedDaysLabel(simDays) {
    if (simDays === 0.5) return 'Meio dia';
    if (simDays === 1) return '1 dia';
    return `${String(simDays).replace('.', ',')} dias`;
  }

  /** Dias escolhidos, de meio em meio. Campo vazio ou pela metade conta como 1 dia. */
  function getSimDays() {
    const typed = parseFloat(document.getElementById('simDaysSlider').value) || 1;
    return Math.max(0.5, Math.round(typed * 2) / 2);
  }

  function updateSimulator(cachedProjectedMins = null) {
    const projectedMins = cachedProjectedMins !== null
      ? cachedProjectedMins
      : ctx.getEntries().reduce((acc, item) => acc + (item.type === 'credit' ? Number(item.minutes) : -Number(item.minutes)), 0);

    const dailyMins = Math.max(60, Number(ctx.getSettings().dailyMinutes) || 480);
    const slider = document.getElementById('simDaysSlider');
    const maxSuggestedDays = Math.max(15, Math.min(60, Math.ceil(Math.max(0, projectedMins) / dailyMins) + 5));
    slider.max = String(maxSuggestedDays);
    if (!slider.dataset.touched) {
      // Valor inicial: 1 dia, ou meio período quando o saldo não cobre um dia inteiro
      slider.value = projectedMins >= dailyMins ? '1' : '0.5';
    }
    if (parseFloat(slider.value) > maxSuggestedDays) slider.value = String(maxSuggestedDays);

    const simDays = getSimDays();
    const simMins = Math.round(simDays * dailyMins);
    const remainingMins = projectedMins - simMins;

    document.getElementById('simDaysValue').textContent = `${formatSimulatedDaysLabel(simDays)} (${ctx.formatHours(-simMins)})`;
    document.getElementById('simLessBtn').setAttribute('aria-disabled', String(simDays <= 0.5));
    document.getElementById('simMoreBtn').setAttribute('aria-disabled', String(simDays >= maxSuggestedDays));
    const result = document.getElementById('simRemainingResult');
    result.innerHTML = `<span>${ctx.formatHours(remainingMins, true)}</span> <small>(${ctx.formatDays(remainingMins, dailyMins)})</small>`;
    result.classList.toggle('is-negative', remainingMins < 0);

    const planned = ctx.getEntries().filter((item) => item.status === 'planned');
    const note = document.getElementById('simPlannedNote');
    note.textContent = planned.some((item) => item.type === 'credit')
      ? 'Essa conta já inclui o que você marcou para depois.'
      : `Essa conta já tirou ${ctx.formatHours(planned.reduce((sum, item) => sum + Number(item.minutes), 0))} de folgas que você já marcou.`;
    note.classList.toggle('hidden', !planned.length);

    const negWarning = document.getElementById('simNegativeWarning');
    if (negWarning) {
      if (remainingMins < 0) {
        negWarning.textContent = `Faltam horas para essa folga. Você ficaria devendo ${ctx.formatHours(Math.abs(remainingMins))}.`;
        negWarning.classList.remove('hidden');
      } else {
        negWarning.classList.add('hidden');
      }
    }
  }

  // Simulador
  document.getElementById('simDaysSlider').addEventListener('input', (e) => {
    e.currentTarget.dataset.touched = 'true';
    updateSimulator();
  });
  // Ao sair do campo, ele mostra o número que está valendo na conta
  document.getElementById('simDaysSlider').addEventListener('change', (e) => {
    e.currentTarget.value = String(getSimDays());
    updateSimulator();
  });

  function stepSimDays(step) {
    const slider = document.getElementById('simDaysSlider');
    slider.value = String(Math.min(Number(slider.max), Math.max(0.5, getSimDays() + step)));
    slider.dataset.touched = 'true';
    updateSimulator();
  }

  document.getElementById('simLessBtn').addEventListener('click', () => stepSimDays(-0.5));
  document.getElementById('simMoreBtn').addEventListener('click', () => stepSimDays(0.5));

  /** Dia da folga, ou null quando a data não serve (e o campo mostra o motivo). Vazio vale hoje. */
  function readSimDate() {
    const input = document.getElementById('simTargetDate');
    const today = getLocalDateISO();
    clearInlineFieldError('simDateWrap');
    if (input.validity.badInput || (input.value && input.value < today)) {
      triggerInlineFieldError('simDateWrap', 'simTargetDate', 'Escolha um dia de hoje em diante.');
      return null;
    }
    return input.value || today;
  }

  document.getElementById('scheduleFromSimBtn').addEventListener('click', () => {
    const targetDate = readSimDate();
    if (!targetDate) return;
    const simDays = getSimDays();
    const dailyMins = Number(ctx.getSettings().dailyMinutes) || 480;
    const simMins = Math.round(simDays * dailyMins);
    ctx.modals.openEntryModal({
      type: 'debit',
      category: 'time_off',
      date: targetDate,
      minutes: simMins,
      title: `Folga (${formatSimulatedDaysLabel(simDays)})`,
      status: 'planned'
    }, false, { source: 'simulator' });
  });

  document.getElementById('downloadSimIcsBtn')?.addEventListener('click', () => {
    const targetDate = readSimDate();
    if (!targetDate) return;
    const simDays = getSimDays();
    const dailyMins = Number(ctx.getSettings().dailyMinutes) || 480;
    const simMins = Math.round(simDays * dailyMins);
    const label = formatSimulatedDaysLabel(simDays);
    void ctx.saveToCalendar(() => [
      {
        uid: `sim-${targetDate}-${simMins}`,
        date: targetDate,
        summary: `Folga (${label})`,
        description: `${formatHHMM(simMins)} do banco de horas.`,
        alarmDaysBefore: 1
      }
    ], `saldohoras-folga-${targetDate}.ics`, 'Lembrete pronto. Abra o arquivo para pôr na agenda.');
  });

  document.getElementById('analyticsEmptyNewBtn').addEventListener('click', () => ctx.modals.openEntryIntentModal());
  document.getElementById('analyticsEmptyInitialBtn').addEventListener('click', ctx.openInitialBalance);

  // O simulador já sabe montar a folga: recebe os dias e a data da meta
  function scheduleGoal(goal) {
    const slider = document.getElementById('simDaysSlider');
    slider.dataset.touched = 'true';
    slider.max = String(Math.max(Number(slider.max), Math.ceil(goal.dias)));
    slider.value = String(goal.dias);
    document.getElementById('simTargetDate').value = goal.quando >= getLocalDateISO() ? goal.quando : '';
    updateSimulator();
    document.getElementById('scheduleFromSimBtn').click();
  }

  function showGoal() {
    goToScreen('tabPanel-simulador');
    document.getElementById('goalCard').scrollIntoView({ block: 'center', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  }

  // ==================== HORAS QUE VENCEM E GRÁFICOS ====================
  let analyticsBalanceScope = 'all'; // 'all' | 'realized'
  let showAllDeadlines = false;
  let analyticsRatioMode = 'composition'; // 'composition' | 'origin'

  function getChartData() {
    const { chrono, remainingMap } = computeChronologicalAndFIFO(ctx.getEntries());
    // Mesmo nome de feriado que aparece na lista
    return { chrono: chrono.map((item) => ({ ...item, title: ctx.getCompactTitle(item) })), remainingMap };
  }

  function renderDeadlinesScreen() {
    if (!isScreenOpen('tabPanel-vencimentos')) return;
    const { chrono, remainingMap } = getChartData();
    renderDeadlines(chrono, remainingMap, ctx.getSettings(), { privacyMode: ctx.isPrivacyMode(), showAll: showAllDeadlines });
  }

  async function renderChartsScreen() {
    if (!isScreenOpen('tabPanel-graficos')) return;
    if (!ctx.getEntries().length) {
      destroyCharts();
      return;
    }
    if (!window.Chart) {
      await ensureChartJs().catch(() => null);
      if (!isScreenOpen('tabPanel-graficos') || !ctx.getEntries().length) return;
    }
    const { chrono, remainingMap } = getChartData();
    renderCharts(chrono, remainingMap, ctx.getSettings(), {
      balanceScope: analyticsBalanceScope,
      ratioMode: analyticsRatioMode,
      privacyMode: ctx.isPrivacyMode()
    });
    renderLucideIcons(document.getElementById('tabPanel-graficos'));
  }

  document.querySelectorAll('.balance-scope-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      analyticsBalanceScope = btn.dataset.balanceScope || 'all';
      document.querySelectorAll('.balance-scope-btn').forEach((b) => {
        b.setAttribute('aria-pressed', String(b.dataset.balanceScope === analyticsBalanceScope));
      });
      renderChartsScreen();
    });
  });

  document.querySelectorAll('.ratio-mode-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      analyticsRatioMode = btn.dataset.ratioMode || 'composition';
      document.querySelectorAll('.ratio-mode-btn').forEach((b) => {
        b.setAttribute('aria-pressed', String(b.dataset.ratioMode === analyticsRatioMode));
      });
      renderChartsScreen();
    });
  });

  document.getElementById('expiryBreakdownContainer')?.addEventListener('click', (e) => {
    const woBtn = e.target.closest('.writeoff-bucket-btn');
    if (woBtn) {
      const bucketId = woBtn.dataset.bucketId;
      const target = ctx.getEntries().find((item) => item.id === bucketId);
      const rem = ctx.getRemainingMap().get(bucketId) ?? (target ? target.minutes : 0);
      if (target) ctx.modals.openWriteOffModal(target, rem);
      return;
    }

    const btn = e.target.closest('.sim-from-bucket-btn');
    if (!btn) return;
    const remMins = Number(btn.dataset.simMinutes) || 0;
    const dailyMins = Math.max(60, Number(ctx.getSettings().dailyMinutes) || 480);
    const suggestedDays = Math.max(0.5, Math.ceil((remMins / dailyMins) * 2) / 2);
    const slider = document.getElementById('simDaysSlider');
    if (Number(slider.max) < suggestedDays) slider.max = String(Math.ceil(suggestedDays));
    slider.value = String(suggestedDays);
    slider.dataset.touched = 'true';
    updateSimulator();
    openScreen('tabPanel-simulador');
    ctx.showToast(`Folga de ${formatSimulatedDaysLabel(suggestedDays).toLowerCase()}, para usar ${ctx.formatHours(remMins)}`);
  });

  document.getElementById('chartsEmptyNewBtn').addEventListener('click', () => ctx.modals.openEntryIntentModal());
  document.getElementById('deadlinesMoreBtn').addEventListener('click', () => {
    const list = document.getElementById('expiryBreakdownContainer');
    const shown = list.children.length;
    showAllDeadlines = true;
    renderDeadlinesScreen();
    // O botão sumiu: o teclado continua na primeira que apareceu
    list.children[shown]?.querySelector('button').focus({ preventScroll: true });
  });
  onScreenOpen('tabPanel-vencimentos', () => {
    showAllDeadlines = false;
    renderDeadlinesScreen();
  });
  // No quadro seguinte a tela já aparece e os gráficos acertam a largura
  onScreenOpen('tabPanel-graficos', () => window.requestAnimationFrame(() => void renderChartsScreen()));

  /** Chamado a cada mudança nos dados. projectedMinutes: saldo contando as marcadas. */
  function render(projectedMinutes) {
    const hasData = ctx.getEntries().length > 0;
    document.getElementById('analyticsEmptyState').classList.toggle('hidden', hasData);
    document.getElementById('analyticsPanel-simulador').classList.toggle('hidden', !hasData);
    document.getElementById('chartsEmptyState').classList.toggle('hidden', hasData);
    document.getElementById('analyticsPanel-graficos').classList.toggle('hidden', !hasData);
    updateSimulator(projectedMinutes);
    renderDeadlinesScreen();
    void renderChartsScreen();
  }

  return { render, renderCharts: renderChartsScreen, scheduleGoal, showGoal };
}
