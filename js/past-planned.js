// "Você tirou essa folga?": pergunta sobre lançamentos previstos cuja data já passou.
import { STORAGE_KEYS, addDaysToISO, formatDateBR, getLocalDateISO, getWeekdayShortBR, isWeekendISO } from './config.js';
import { compareEntriesChrono } from './time.js';

/**
 * Perguntas pendentes, da data mais antiga para a mais nova; cada uma é a lista de lançamentos dela.
 * Dias seguidos da mesma folga (pulando fim de semana e feriado) viram uma pergunta só,
 * a não ser os que a pessoa pediu para responder um a um (`separate`).
 */
export function getPastPlannedQuestions(entries, todayISO, { postponed = [], separate = new Set(), isHoliday = () => false } = {}) {
  const isNextDay = (from, to) => {
    let day = addDaysToISO(from, 1);
    while (day < to && (isWeekendISO(day) || isHoliday(day))) day = addDaysToISO(day, 1);
    return day === to;
  };
  const questions = [];
  const past = entries
    .filter((e) => e.status === 'planned' && e.date < todayISO && !postponed.includes(e.id))
    .sort(compareEntriesChrono);
  for (const entry of past) {
    const period = entry.type === 'debit' && !separate.has(entry.id) && questions.find((list) => {
      const last = list.at(-1);
      return last.type === 'debit' && !separate.has(last.id) && last.title === entry.title
        && last.minutes === entry.minutes && isNextDay(last.date, entry.date);
    });
    if (period) period.push(entry);
    else questions.push([entry]);
  }
  return questions;
}

/** Ids adiados hoje no X; no dia seguinte a lista volta vazia. */
export function loadPostponed(accountKey, todayISO, storage = globalThis.localStorage) {
  try {
    const saved = JSON.parse(storage.getItem(STORAGE_KEYS.POSTPONED_PREFIX + accountKey) || 'null');
    return saved?.day === todayISO && Array.isArray(saved.ids) ? saved.ids : [];
  } catch {
    return [];
  }
}

export function savePostponed(accountKey, todayISO, ids, storage = globalThis.localStorage) {
  try {
    storage.setItem(STORAGE_KEYS.POSTPONED_PREFIX + accountKey, JSON.stringify({ day: todayISO, ids }));
  } catch { /* aparelho sem espaço: a pergunta volta na próxima vez */ }
}

export function createPastPlannedCard({
  getEntries, getAccountKey, getTitle, isHoliday, formatHours, confirmRealized, deleteEntry, restoreEntry, openEdit, confirmDialog, showToast, onRender
}) {
  const card = document.getElementById('pastPlannedCard');
  const byId = (id) => document.getElementById(id);
  const separate = new Set();
  let current = null;
  let shownAt = 0;
  let busy = false;

  function render() {
    if (busy) return;
    update();
    onRender();
  }

  function update() {
    const today = getLocalDateISO();
    const questions = getPastPlannedQuestions(getEntries(), today, {
      postponed: loadPostponed(getAccountKey(), today), separate, isHoliday
    });
    const previousKey = current?.map((e) => e.id).join();
    current = questions[0] || null;
    if (!current) {
      if (card.contains(document.activeElement)) byId('mainContent').focus({ preventScroll: true });
      card.classList.add('hidden');
      return;
    }
    if (current.map((e) => e.id).join() !== previousKey) shownAt = Date.now();

    const [first] = current;
    const last = current.at(-1);
    const isLeave = first.type === 'debit';
    const isPeriod = current.length > 1;
    const total = current.reduce((sum, e) => sum + e.minutes, 0);
    byId('pastPlannedTitle').textContent = !isLeave ? 'Você fez essas horas?' : (isPeriod ? 'Você tirou essas folgas?' : 'Você tirou essa folga?');
    byId('pastPlannedName').textContent = getTitle(first);
    byId('pastPlannedWhen').textContent = isPeriod
      ? `${current.length} dias, de ${formatDateBR(first.date).slice(0, 5)} a ${formatDateBR(last.date)}`
      : `${getWeekdayShortBR(first.date).toLowerCase()}, ${formatDateBR(first.date)}`;
    byId('pastPlannedHours').textContent = formatHours(isLeave ? -total : total, true);
    const more = questions.length - 1;
    byId('pastPlannedMore').textContent = more ? `Depois desta, mais ${more}.` : '';
    byId('pastPlannedYesBtn').textContent = isLeave ? (isPeriod ? 'Tirei todas' : 'Tirei') : 'Fiz';
    byId('pastPlannedMovedBtn').textContent = isPeriod ? 'Ver dia a dia' : 'Mudou a data';
    byId('pastPlannedNoBtn').textContent = isLeave ? (isPeriod ? 'Não tirei nenhuma' : 'Não tirei') : 'Não fiz';
    card.classList.remove('hidden');
  }

  const countLeft = (list, stillPending) => getEntries().filter((e) => list.some((x) => x.id === e.id) && stillPending(e)).length;

  async function confirmAll(list) {
    for (const entry of list) await confirmRealized(entry.id, { dataset: {} });
    if (list.length === 1) return;
    const left = countLeft(list, (e) => e.status === 'planned');
    showToast(left ? `Não deu para confirmar ${left} de ${list.length}. Tente de novo.` : `${list.length} folgas confirmadas`);
  }

  async function deleteAll(list) {
    if (list.length === 1) return void await deleteEntry(list[0].id);
    const proceed = await confirmDialog({
      title: `Excluir ${list.length} folgas?`,
      message: `“${getTitle(list[0])}”, de ${formatDateBR(list[0].date)} a ${formatDateBR(list.at(-1).date)}.`,
      confirmText: 'Excluir',
      cancelText: 'Cancelar',
      variant: 'danger'
    });
    if (!proceed) return;
    const copies = list.map((e) => ({ ...getEntries().find((x) => x.id === e.id) }));
    for (const entry of list) await deleteEntry(entry.id, { ask: false });
    const left = countLeft(list, () => true);
    const removed = copies.filter((copy) => !getEntries().some((e) => e.id === copy.id));
    showToast(left ? `Não deu para excluir ${left} de ${list.length}. Tente de novo.` : `${list.length} folgas excluídas`, {
      actionLabel: removed.length ? 'Desfazer' : null,
      duration: 8000,
      onAction: async () => {
        for (const copy of removed) await restoreEntry(copy);
      }
    });
  }

  card.addEventListener('click', async (event) => {
    const button = event.target.closest('button');
    // Toque duplo não pode responder a pergunta seguinte, que aparece no mesmo lugar
    if (!button || !current || busy || Date.now() - shownAt < 500) return;
    const list = current;
    if (button.id === 'pastPlannedLaterBtn') {
      const today = getLocalDateISO();
      savePostponed(getAccountKey(), today, [...loadPostponed(getAccountKey(), today), ...list.map((e) => e.id)]);
      showToast('O app pergunta de novo amanhã');
      return render();
    }
    if (button.id === 'pastPlannedMovedBtn') {
      if (list.length === 1) return openEdit(list[0].id);
      list.forEach((e) => separate.add(e.id));
      return render();
    }
    busy = true;
    card.setAttribute('aria-busy', 'true');
    try {
      await (button.id === 'pastPlannedYesBtn' ? confirmAll(list) : deleteAll(list));
    } finally {
      busy = false;
      card.removeAttribute('aria-busy');
      render();
    }
  });

  // App deixado aberto de um dia para o outro
  document.addEventListener('visibilitychange', render);

  return { render };
}
