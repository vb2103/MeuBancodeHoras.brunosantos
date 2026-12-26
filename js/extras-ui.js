// Tela da conferência com a empresa (aba RH) e da meta de folga (aba Simular e início). Contas em extras.js.
import { escapeHtml, formatDateBR, getLocalDateISO, isValidISODate } from './config.js';
import {
  MAX_GOAL_DAYS,
  buildCheckMessage,
  computeGoalProgress,
  findDifferenceReasons,
  formatGoalDays,
  formatGoalLine,
  getBalanceOn,
  getGoal
} from './extras.js';
import { formatHHMM } from './time.js';
import { clearAllInlineErrors, triggerInlineFieldError } from './ui-motion.js';

const byId = (id) => document.getElementById(id);

export function createExtrasPanel(ctx) {
  let owner = null; // de quem são os campos preenchidos: trocou a conta, tudo volta ao começo
  let isNegative = false;
  let wasPrivate = false;
  let editingGoal = false;
  let scheduling = null; // folga da meta aberta no formulário: { ids: lançamentos que já existiam, until }

  const hide = (text) => (ctx.getState().privacyMode ? String(text).replace(/\d{2,}:\d{2}/g, '••:••') : String(text));
  const setHtml = (el, html) => {
    if (el._shHtml === html) return; // não tira o foco de quem está lendo a lista
    el._shHtml = html;
    el.innerHTML = html;
  };

  // ==================== CONFERIR COM A EMPRESA ====================
  function readCheck() {
    const { settings, entries, cycles } = ctx.getState();
    const check = settings.extras?.conferencia;
    if (!check) return null;
    const app = getBalanceOn(entries, cycles, check.data);
    return { ...check, matched: check.app === check.empresa, app, diff: app - check.empresa };
  }

  function checkStatusText(check) {
    if (!check) return 'Compare com o saldo que ela mostrou';
    const date = `Conferido em ${formatDateBR(check.data)}`;
    if (check.matched) return `${date}: bateu`;
    return check.diff ? `${date}: diferença de ${formatHHMM(Math.abs(check.diff))}` : `${date}: agora bate`;
  }

  function reasonHtml(reason) {
    const { entries } = ctx.getState();
    const open = new Set(entries.map((entry) => entry.id));
    const rows = reason.entries.map((entry) => {
      const label = `<span class="sh-fb-entry-date">${formatDateBR(entry.date)}</span><span class="sh-fb-entry-title">${escapeHtml(entry.title)}</span><strong>${hide(formatHHMM(entry.type === 'credit' ? entry.minutes : -entry.minutes, true))}</strong>`;
      // O que está num ciclo encerrado não abre para editar
      return open.has(entry.id)
        ? `<button type="button" class="sh-fb-entry" data-check-entry="${escapeHtml(entry.id)}">${label}</button>`
        : `<div class="sh-fb-entry">${label}</div>`;
    }).join('');
    return `<li><p>${escapeHtml(hide(reason.text))}</p>${rows}</li>`;
  }

  function checkResultHtml(check) {
    const { settings, entries, cycles } = ctx.getState();
    if (!check) return '';
    const date = formatDateBR(check.data);
    if (!check.diff) {
      return `<p class="sh-fb-result is-ok"><strong>Bate com o seu</strong><span>${hide(formatHHMM(check.app, true))} nos dois em ${date}</span></p>`;
    }
    const reasons = findDifferenceReasons({
      entries, cycles, settings, dateISO: check.data, diff: check.diff, lastMatch: check.boa, todayISO: getLocalDateISO()
    });
    return `
      <p class="sh-fb-result"><strong>Diferença de ${hide(formatHHMM(Math.abs(check.diff)))}</strong>
        <span>${check.diff > 0 ? 'O seu saldo é maior que o da empresa' : 'O saldo da empresa é maior que o seu'} em ${date}.${check.matched ? ' Tinha batido quando você conferiu; algo mudou depois.' : ''}</span></p>
      <dl class="sh-fb-pair">
        <div><dt>No app</dt><dd>${hide(formatHHMM(check.app, true))}</dd></div>
        <div><dt>Na empresa</dt><dd>${hide(formatHHMM(check.empresa, true))}</dd></div>
      </dl>
      ${reasons.length
    ? `<h4>Possíveis motivos</h4><ul class="sh-fb-reasons">${reasons.map(reasonHtml).join('')}</ul>`
    : '<p class="sh-fb-note">Nada nos seus lançamentos explica essa diferença. Peça à empresa a lista do período para comparar.</p>'}
      <button type="button" id="companyCheckCopyBtn" class="sh-fb-btn">Copiar mensagem para a empresa</button>`;
  }

  function renderCheck() {
    const { entries, cycles, privacyMode } = ctx.getState();
    if (privacyMode && !wasPrivate) {
      // Ocultou os valores com o formulário aberto: o saldo digitado também some
      byId('companyCheckHours').value = '';
      byId('companyCheckMinutes').value = '';
    }
    wasPrivate = privacyMode;
    byId('companyCheckCard').classList.toggle('hidden', !entries.length && !cycles.length);
    const check = readCheck();
    byId('companyCheckStatus').textContent = hide(checkStatusText(check));
    if (!byId('companyCheckBody').classList.contains('hidden')) setHtml(byId('companyCheckResult'), checkResultHtml(check));
  }

  function setSign(negative) {
    isNegative = negative;
    document.querySelectorAll('[data-check-sign]').forEach((btn) => {
      btn.setAttribute('aria-pressed', String((btn.dataset.checkSign === '-') === negative));
    });
  }

  function setCheckOpen(isOpen) {
    byId('companyCheckBody').classList.toggle('hidden', !isOpen);
    byId('companyCheckToggleBtn').setAttribute('aria-expanded', String(isOpen));
    byId('companyCheckToggleBtn').textContent = isOpen ? 'Fechar' : 'Conferir';
    clearAllInlineErrors(byId('companyCheckForm'));
    if (!isOpen) return;
    // Reabre com a última conferência; com os valores ocultos, só a data
    const check = readCheck();
    const known = check && !ctx.getState().privacyMode;
    const [hours, minutes] = known ? formatHHMM(Math.abs(check.empresa)).split(':') : ['', ''];
    byId('companyCheckHours').value = hours;
    byId('companyCheckMinutes').value = minutes;
    byId('companyCheckDate').value = check?.data || getLocalDateISO();
    byId('companyCheckDate').max = getLocalDateISO();
    setSign(Boolean(known && check.empresa < 0));
    renderCheck();
  }

  byId('companyCheckToggleBtn').addEventListener('click', () => setCheckOpen(byId('companyCheckBody').classList.contains('hidden')));
  document.querySelectorAll('[data-check-sign]').forEach((btn) => {
    btn.addEventListener('click', () => setSign(btn.dataset.checkSign === '-'));
  });

  byId('companyCheckForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    clearAllInlineErrors(e.currentTarget);
    const [hours, minutes] = ['companyCheckHours', 'companyCheckMinutes'].map((id) => byId(id).value.trim());
    if ((!hours && !minutes) || !/^\d*$/.test(hours + minutes) || Number(minutes) > 59) {
      triggerInlineFieldError('companyCheckHoursWrap', 'companyCheckHours', 'Informe horas e minutos, ex.: 10 e 24. Se for zero, 00 e 00.');
      return;
    }
    const date = byId('companyCheckDate').value;
    if (!isValidISODate(date) || date > getLocalDateISO()) {
      triggerInlineFieldError('companyCheckDateWrap', 'companyCheckDate', 'Escolha uma data até hoje.');
      return;
    }
    const { settings, entries, cycles } = ctx.getState();
    const empresa = (Number(hours) * 60 + Number(minutes)) * (isNegative ? -1 : 1) || 0;
    const app = getBalanceOn(entries, cycles, date);
    const boa = app === empresa ? { data: date, em: Date.now() } : settings.extras?.conferencia?.boa;
    const btn = byId('companyCheckSubmitBtn');
    btn.disabled = true;
    try {
      if (await ctx.save('conferencia', { data: date, empresa, app, ...(boa ? { boa } : {}) })) {
        byId('companyCheckResult').scrollIntoView({ block: 'nearest' });
      }
    } finally {
      btn.disabled = false;
    }
  });

  byId('companyCheckResult').addEventListener('click', async (e) => {
    const entryBtn = e.target.closest('[data-check-entry]');
    if (entryBtn) return ctx.openEntry(entryBtn.dataset.checkEntry);
    if (!e.target.closest('#companyCheckCopyBtn')) return undefined;
    const check = readCheck();
    const message = buildCheckMessage({ dateISO: check.data, companyMinutes: check.empresa, appMinutes: check.app, settings: ctx.getState().settings });
    return ctx.showToast((await ctx.copyText(message)) ? 'Mensagem copiada' : 'Não foi possível copiar automaticamente');
  });

  // ==================== META DE FOLGA ====================
  function goalNotes(goal, progress) {
    const notes = [];
    if (progress.datePassed) notes.push(`A data que você marcou, ${formatDateBR(goal.quando)}, já passou.`);
    if (!progress.done && progress.plannedCredits > 0) {
      const left = progress.missing - progress.plannedCredits;
      notes.push(left > 0
        ? `Com as horas previstas, ainda faltam ${formatHHMM(left)}.`
        : 'Com as horas previstas, você completa a meta.');
    }
    if (progress.expiredMinutes) notes.push(`${formatHHMM(progress.expiredMinutes)} dessas horas já venceram. Confirme com a empresa se ainda valem.`);
    if (progress.expiringMinutes) {
      notes.push(`${formatHHMM(progress.expiringMinutes)} dessas horas vencem antes da folga, a partir de ${formatDateBR(progress.firstExpiry)}.`);
    }
    return notes;
  }

  function goalViewHtml(goal, progress) {
    if (!goal) {
      return `<div class="sh-fb-head"><p>Diga quantos dias quer tirar e veja quantas horas faltam</p>
        <button type="button" class="sh-fb-btn is-soft" data-goal-action="edit">Criar meta</button></div>`;
    }
    const about = [goal.nome, goal.quando ? `a partir de ${formatDateBR(goal.quando)}` : ''].filter(Boolean).join(', ');
    return `
      <p class="sh-fb-note">${formatGoalDays(goal.dias)}${about ? `: ${escapeHtml(about)}` : ''}</p>
      <p class="sh-fb-goal-status${progress.done ? ' is-done' : ''}">${progress.done ? 'Você já tem as horas' : `Faltam ${hide(formatHHMM(progress.missing))}`}</p>
      <p class="sh-fb-note">A meta pede ${hide(formatHHMM(progress.needed))} e você tem ${hide(formatHHMM(progress.available))}, já sem as folgas marcadas.</p>
      ${goalNotes(goal, progress).map((note) => `<p class="sh-fb-warning">${escapeHtml(hide(note))}</p>`).join('')}
      <div class="sh-fb-actions">
        ${progress.done ? '<button type="button" class="sh-fb-btn is-main" data-goal-action="schedule">Agendar folga</button>' : ''}
        <button type="button" class="sh-fb-btn" data-goal-action="edit">Editar</button>
        <button type="button" class="sh-fb-btn" data-goal-action="remove">Remover</button>
      </div>`;
  }

  function renderGoal() {
    const { settings, entries } = ctx.getState();
    const goal = getGoal(settings);
    const progress = goal ? computeGoalProgress(entries, goal, settings.dailyMinutes, getLocalDateISO()) : null;
    byId('goalForm').classList.toggle('hidden', !editingGoal);
    byId('goalView').classList.toggle('hidden', editingGoal);
    setHtml(byId('goalView'), goalViewHtml(goal, progress));
    // Sem lançamentos a aba Simular ainda não abre a meta: a linha só aparece quando leva a algum lugar
    const line = byId('goalHomeLine');
    line.classList.toggle('hidden', !goal || !entries.length);
    if (goal) byId('goalHomeText').textContent = hide(formatGoalLine(goal, progress));
    askIfGoalWasScheduled(entries, goal);
  }

  /** Depois de "Agendar folga": quem decide se a meta terminou é a pessoa. */
  function askIfGoalWasScheduled(entries, goal) {
    if (!scheduling) return;
    const { ids, until } = scheduling;
    const isNewLeave = (entry) => entry.type === 'debit' && !ids.has(entry.id);
    if (!goal || Date.now() > until) scheduling = null;
    if (!scheduling || !entries.some(isNewLeave)) return;
    scheduling = null;
    window.setTimeout(async () => {
      if (!ctx.getState().entries.some(isNewLeave)) return; // a gravação foi desfeita
      const remove = await ctx.confirmDialog({
        title: 'Era a folga da sua meta?',
        message: 'A folga foi salva. Se era ela, a meta pode sair da tela.',
        confirmText: 'Era, remover a meta',
        cancelText: 'Não, manter a meta',
        variant: 'primary'
      });
      if (remove) await removeGoal();
    }, 600);
  }

  async function removeGoal() {
    const goal = getGoal(ctx.getState().settings);
    if (!goal || !(await ctx.save('meta', null))) return;
    const { em: _em, ...content } = goal;
    ctx.showToast('Meta removida', { actionLabel: 'Desfazer', onAction: () => ctx.save('meta', content), duration: 6000 });
  }

  function setGoalEditing(isEditing) {
    editingGoal = isEditing;
    clearAllInlineErrors(byId('goalForm'));
    if (isEditing) {
      const goal = getGoal(ctx.getState().settings);
      byId('goalDays').value = goal ? String(goal.dias).replace('.', ',') : '';
      byId('goalDate').value = goal?.quando || '';
      byId('goalDate').min = getLocalDateISO();
      byId('goalName').value = goal?.nome || '';
    }
    renderGoal();
    (isEditing ? byId('goalDays') : byId('goalView').querySelector('button'))?.focus();
  }

  byId('goalView').addEventListener('click', (e) => {
    const action = e.target.closest('[data-goal-action]')?.dataset.goalAction;
    if (action === 'edit') setGoalEditing(true);
    if (action === 'remove') void removeGoal();
    if (action === 'schedule') {
      const { settings, entries } = ctx.getState();
      scheduling = { ids: new Set(entries.map((entry) => entry.id)), until: Date.now() + 10 * 60000 };
      ctx.scheduleGoal(getGoal(settings));
    }
  });
  byId('goalCancelBtn').addEventListener('click', () => setGoalEditing(false));
  byId('goalHomeLine').addEventListener('click', () => ctx.showGoal());

  byId('goalForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    clearAllInlineErrors(e.currentTarget);
    const days = Number(byId('goalDays').value.trim().replace(',', '.'));
    if (!(days >= 0.5 && days <= MAX_GOAL_DAYS) || !Number.isInteger(days * 2)) {
      triggerInlineFieldError('goalDaysWrap', 'goalDays', `De meio dia (0,5) a ${MAX_GOAL_DAYS} dias.`);
      return;
    }
    const date = byId('goalDate').value;
    if (byId('goalDate').validity.badInput || (date && date < getLocalDateISO())) {
      triggerInlineFieldError('goalDateWrap', 'goalDate', 'Escolha uma data a partir de hoje ou deixe vazio.');
      return;
    }
    const btn = byId('goalSaveBtn');
    btn.disabled = true;
    try {
      if (!(await ctx.save('meta', { dias: days, quando: date, nome: byId('goalName').value }))) return;
      setGoalEditing(false);
      ctx.showToast('Meta salva');
    } finally {
      btn.disabled = false;
    }
  });

  return {
    render() {
      const current = ctx.getState().owner;
      if (owner !== current) {
        owner = current;
        editingGoal = false;
        scheduling = null;
        setCheckOpen(false);
        setHtml(byId('companyCheckResult'), '');
        byId('companyCheckForm').reset();
        byId('goalForm').reset();
      }
      renderCheck();
      renderGoal();
    }
  };
}
