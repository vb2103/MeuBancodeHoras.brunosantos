// Lixeira: como cada lançamento estava antes de ser excluído ou alterado, por 90 dias.
// Quem guarda é o banco (migração 016). Recuperar passa pela gravação normal do app.
import { ENTRY_CATEGORIES, LEAVE_STAGES, addDaysToISO, escapeHtml, formatDateBR, getLeaveStage, getLocalDateISO } from './config.js';
import { entryContentKey, normalizeEntryRow } from './db.js';
import { formatMultiplier } from './time.js';
import { closeAnimatedModal, isLayerOpen, openAnimatedModal, renderLucideIcons } from './ui-motion.js';

const OFFLINE_TEXT = 'A lixeira fica guardada na sua conta. Conecte-se à internet para abrir e recuperar.';

/** Linhas do banco como itens da tela, dos mais novos para os mais antigos. */
export function toTrashItems(rows) {
  return (rows || []).map((row) => ({
    id: String(row.id),
    deleted: row.acao === 'excluido',
    savedAt: new Date(row.guardado_em),
    entry: normalizeEntryRow(row.antes)
  }));
}

/**
 * Só o que ainda há para recuperar: fica de fora o que já está igual no extrato, o que foi para
 * um ciclo encerrado (as horas seguem no ciclo novo) e versões repetidas do mesmo lançamento.
 */
export function getRecoverable(items, entries, isArchivedId) {
  const current = new Map(entries.map((entry) => [entry.id, entryContentKey(entry)]));
  const seen = new Set();
  return items.filter(({ entry }) => {
    const key = entryContentKey(entry);
    if (isArchivedId(entry.id) || current.get(entry.id) === key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Outro lançamento com as mesmas horas: recuperar contaria em dobro. */
export function findTwin(entry, others) {
  const key = (e) => `${e.date}|${e.type}|${e.minutes}|${String(e.title || '').trim().toLowerCase()}`;
  return others.find((other) => other.id !== entry.id && key(other) === key(entry)) || null;
}

/** O que muda ao voltar para a versão guardada: [{ label, now, back }]. */
export function listChanges(now, back, formatHours) {
  // O terceiro item é o que decide se mudou: com as horas escondidas, os textos ficam iguais
  const fields = [
    ['Data', (e) => formatDateBR(e.date)],
    ['Título', (e) => e.title],
    ['Tipo', (e) => (e.type === 'debit' ? 'Folga ou saída' : 'Horas ganhas')],
    ['Horas', (e) => formatHours(e.minutes), (e) => e.minutes],
    // Sem multiplicador, repete a linha de cima
    ...(now.workedMinutes === now.minutes && back.workedMinutes === back.minutes ? [] : [
      ['Horas trabalhadas', (e) => formatHours(e.workedMinutes), (e) => e.workedMinutes]
    ]),
    ['Multiplicador', (e) => formatMultiplier(e.multiplier)],
    ['Categoria', (e) => ENTRY_CATEGORIES[e.category]?.label || ''],
    ['Situação', (e) => (e.status === 'planned' ? 'Previsto' : 'Realizado')],
    ['Andamento', (e) => LEAVE_STAGES[getLeaveStage(e)]?.label || ''],
    ['Vencimento', (e) => (e.type === 'credit' && e.expiry ? formatDateBR(e.expiry) : '')],
    ['Observação', (e) => e.notes]
  ];
  return fields
    .filter(([, show, value = show]) => value(now) !== value(back))
    .map(([label, show]) => ({ label, now: show(now) || 'vazio', back: show(back) || 'vazio' }));
}

function dayLabel(dateISO, todayISO = getLocalDateISO()) {
  if (dateISO === todayISO) return 'Hoje';
  if (dateISO === addDaysToISO(todayISO, -1)) return 'Ontem';
  return formatDateBR(dateISO);
}

/**
 * Tudo o que grava vem do app: ctx.recreate é o "Desfazer" da exclusão e ctx.saveEdit é o salvar da edição.
 */
export function createTrash(ctx) {
  const byId = (id) => document.getElementById(id);
  const modal = byId('trashModal');
  let items = [];
  let state = 'loading'; // loading | ready | offline | error
  let missing = true; // sem conta ou banco sem a migração 016
  let busy = false;

  const isOffline = () => navigator.onLine === false;
  const query = (columns, limit) => ctx.client.from('bh_lixeira').select(columns).order('id', { ascending: false }).limit(limit);

  function syncMenu() {
    byId('openTrashBtn')?.classList.toggle('hidden', missing || !ctx.getUserId());
  }

  function render() {
    const box = byId('trashList');
    if (state !== 'ready') {
      const text = { loading: 'Carregando…', offline: OFFLINE_TEXT, error: 'Não foi possível abrir a lixeira agora. Tente de novo.' }[state];
      box.innerHTML = `<div class="sh-fc-empty"><p>${text}</p>${state === 'loading' ? '' : '<button type="button" data-trash-retry class="sh-fc-btn">Tentar de novo</button>'}</div>`;
      return;
    }
    const list = getRecoverable(items, ctx.getEntries(), ctx.isArchivedId);
    if (!list.length) {
      box.innerHTML = '<div class="sh-fc-empty"><p>Nada para recuperar.</p></div>';
      return;
    }
    const days = new Map();
    for (const item of list) {
      const day = getLocalDateISO(item.savedAt);
      days.set(day, [...(days.get(day) || []), item]);
    }
    box.innerHTML = [...days].map(([day, dayItems]) => `
      <section class="sh-fc-day">
        <h3>${dayLabel(day)}</h3>
        <ul>${dayItems.map((item) => `
          <li>
            <div>
              <p>${item.deleted ? 'Excluído' : 'Alterado'} às ${item.savedAt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}${item.deleted ? '' : '. Antes estava assim:'}</p>
              <p class="sh-fc-title">${escapeHtml(item.entry.title)}</p>
              <p class="sh-fc-meta">${escapeHtml(ctx.describe(item.entry))}</p>
            </div>
            <button type="button" class="sh-fc-btn" data-trash-id="${escapeHtml(item.id)}" aria-label="Recuperar ${escapeHtml(item.entry.title)}, de ${formatDateBR(item.entry.date)}">Recuperar</button>
          </li>`).join('')}
        </ul>
      </section>`).join('');
  }

  async function load() {
    const userId = ctx.getUserId();
    if (isOffline()) {
      state = 'offline';
      return render();
    }
    if (state !== 'ready') {
      state = 'loading';
      render();
    }
    const { data, error } = await query('id,acao,antes,guardado_em', 300);
    if (ctx.getUserId() !== userId) return undefined;
    // Já com a lista na tela, uma falha não a apaga
    if (error && state !== 'ready') state = ctx.isNetworkError(error) ? 'offline' : 'error';
    if (!error) {
      items = toTrashItems(data);
      state = 'ready';
    }
    return render();
  }

  async function recover(item) {
    await ctx.refresh(); // compara com o que está na conta agora, não com uma tela atrasada
    const { entry } = item;
    if (ctx.isArchivedId(entry.id)) {
      ctx.showToast('Este lançamento já foi para um ciclo encerrado e as horas dele estão no ciclo novo. Recuperar contaria em dobro.', { duration: 9000 });
      return;
    }
    const current = ctx.getEntries().find((e) => e.id === entry.id);
    if (current && entryContentKey(current) === entryContentKey(entry)) {
      ctx.showToast('Este lançamento já está assim no extrato.');
      return;
    }
    const twin = findTwin(entry, ctx.getKnownEntries());
    const warning = twin ? 'Já existe um lançamento igual, com a mesma data, título e horas. Se recuperar, as horas vão contar duas vezes.' : '';

    if (current) {
      const lines = listChanges(current, entry, ctx.formatHours).map(({ label, now, back }) => `${label}: agora ${now}, volta para ${back}`);
      const ok = await ctx.confirm({
        title: 'Voltar para a versão anterior?',
        message: [`“${current.title}”, de ${formatDateBR(current.date)}`, ...lines, warning].filter(Boolean).join('\n'),
        confirmText: 'Recuperar',
        cancelText: 'Cancelar',
        variant: warning ? 'warning' : 'primary'
      });
      if (!ok) return;
      if (await ctx.saveEdit({ ...entry, updatedAt: current.updatedAt })) ctx.showToast('Versão anterior recuperada');
      return;
    }

    const excludedLater = item.deleted ? '' : 'Este lançamento foi excluído depois da alteração. Ele volta para o extrato como estava antes dela.';
    if ((warning || excludedLater) && !(await ctx.confirm({
      title: warning ? 'Recuperar mesmo assim?' : 'Recuperar este lançamento?',
      message: [excludedLater, warning].filter(Boolean).join('\n'),
      confirmText: 'Recuperar',
      cancelText: 'Cancelar',
      variant: warning ? 'warning' : 'primary'
    }))) return;
    await ctx.recreate({ ...entry });
  }

  async function onRecoverClick(item) {
    if (busy) return;
    if (isOffline()) {
      ctx.showToast('Sem internet. Conecte-se para recuperar da lixeira.');
      return;
    }
    busy = true;
    modal.setAttribute('aria-busy', 'true');
    try {
      await recover(item);
    } finally {
      busy = false;
      modal.removeAttribute('aria-busy');
      if (isLayerOpen(modal)) {
        await load();
        byId('trashModalTitle').focus({ preventScroll: true });
      }
    }
  }

  function open() {
    if (missing) return;
    items = [];
    state = 'loading';
    ctx.modals.captureLastFocus();
    openAnimatedModal(modal);
    renderLucideIcons(modal);
    void load();
  }

  function close() {
    if (!isLayerOpen(modal)) return;
    closeAnimatedModal(modal);
    ctx.modals.restoreLastFocus();
  }

  /** Ao abrir a conta. Sem internet a opção aparece e explica; com o banco sem a lixeira, fica escondida. */
  async function start() {
    const userId = ctx.getUserId();
    missing = true;
    syncMenu();
    let answer = { data: [], error: null };
    if (!isOffline()) answer = await query('id', 1);
    if (ctx.getUserId() !== userId) return;
    missing = answer.error ? !ctx.isNetworkError(answer.error) : !Array.isArray(answer.data);
    syncMenu();
  }

  function reset() {
    items = [];
    missing = true;
    syncMenu();
  }

  ctx.modals.registerExternalModal('trashModal', close);
  byId('closeTrashBtn').addEventListener('click', close);
  modal.addEventListener('click', (event) => {
    if (event.target === modal) return close();
    if (event.target.closest('[data-trash-retry]')) return void load();
    const id = event.target.closest('[data-trash-id]')?.dataset.trashId;
    const item = id && items.find((candidate) => candidate.id === id);
    return item ? void onRecoverClick(item) : undefined;
  });

  return { open, start, reset };
}
