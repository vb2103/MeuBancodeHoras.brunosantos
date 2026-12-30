import { setupAuth } from './auth.js';
import * as pwa from './pwa.js';
import { destroyCharts } from './charts.js';
import { APP_PUBLIC_URL, APP_VERSION, ENTRY_CATEGORIES, LEAVE_STAGES, STORAGE_KEYS, escapeHtml, formatDateBR, getLeaveStage, getLocalDateISO,
  getWeekdayShortBR
} from './config.js';
import { clearPendingEntry, clearPendingLink, linkEntryToForm, loadPendingEntry, loadPendingRule, receiveLaunch } from './links.js';
import { setupRuleLink } from './rule-link.js';
import { commitCycleRollover, computeCycleCarryOver, loadArchivedCycles, mergeArchivedCycles, saveArchivedCycles } from './cycles.js';
import {
  clearGuestState,
  computeGuestMigrationPlan,
  createDemoEntries,
  isGuestBannerDismissed,
  isGuestModeActive,
  loadGuestState,
  mergeGuestWithCloudEntries,
  saveGuestState,
  setGuestBannerDismissed,
  setGuestModeActive
} from './guest.js';
import {
  clearClientUserStorage,
  clearPendingRulePreset,
  formatPendingLogoutWarning,
  initServiceWorkerUpdates,
  loadPendingRulePreset,
  parseAndCleanAppLaunchUrl,
  savePendingRulePreset
} from './pwa.js';
// Importação por namespace para o que é novo: um db.js antigo em cache não impede o app de abrir
import * as cloud from './db.js';
import {
  buildParamsPayload,
  createDefaultSettings,
  deleteEntriesFromCloud,
  deleteEntryFromCloud,
  loadUserDataFromCloud,
  saveArchivedCyclesToCloud,
  saveSettingsToCloud,
  upsertEntriesBatchToCloud,
  upsertEntryToCloud,
  validateAndNormalizeImportedEntries
} from './db.js';
import { getOwnerName } from './messages.js';
import { createModalManager } from './modals.js';
import { HOME, goHome, goToScreen, initScreens, onScreenOpen, openScreen, setScreenOpener } from './telas.js';
import { createFirstScreens } from './telas1.js';
import { createSecondScreens } from './telas2.js';
import { createPastPlannedCard } from './past-planned.js';
import { newestExtras, putExtra, sameExtras } from './extras.js';
import { createExtrasPanel } from './extras-ui.js';
import { createProfileManager } from './profile.js';
import { createPushNotices, getExpiryDates } from './push.js';
import { createReminderPanel } from './lembrete.js';
import { createAccountDeletion, checkAccount, ACCOUNT_DELETED_ELSEWHERE } from './excluir-conta.js';
import { createTrash } from './lixeira.js';
import { cancelSecondStep } from './two-step.js';
import { reportUsage, watchErrors } from './usage.js';
import { getHolidayNameForDate } from './holidays.js';
import { findUnionByCode, formatHourWorth, getRuleNameForScreen } from './rules-catalog.js';
import { getUserInitials } from './security.js';
import {
  addConflict,
  applyQueueToState,
  clearConflicts,
  countStoredPendingOps,
  discardStoredPendingOps,
  drainSyncQueue,
  enqueueSyncOp,
  hasCompletedOnboarding,
  isLikelyNetworkError,
  loadConflicts,
  loadSyncQueue,
  loadUserCache,
  markOnboardingCompleted,
  saveSyncQueue,
  saveUserCache
} from './sync-queue.js';
import {
  buildExpiryAlertSummary,
  computeChronologicalAndFIFO,
  formatDaysForScreen,
  formatExpiringQuickPillLabel,
  formatHHMM,
  formatUrgentExpiryCardNote,
  getExpiryBadge,
  isHolidayEntry,
  isInitialBalanceEntry,
  isWriteOffEntry,
  getDebitsLabel,
  maskPrivacyDays,
  maskPrivacyHours,
  suggestLeaveForUrgentHours,
  withDeltaMinutes
} from './time.js';
import {
  closeAnimatedModal,
  initAccordions,
  initBackButtonClosesLayers,
  initKeyboardRoom,
  isLayerOpen,
  openAnimatedModal,
  prefersReducedMotion,
  readCssMs,
  renderLucideIcons,
  setSubtleNumberValue
} from './ui-motion.js';
import { ensureJsPdf } from './vendor-loader.js';

// ==================== ESTADO DA APLICAÇÃO ====================
const ENTRIES_PAGE_SIZE = 50;
let currentUser = null;
let isGuestMode = false;
const MONTH_NAMES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const WEEKDAY_SHORT = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
let sortAscending = false;
let quickFilter = 'all';
let entriesVisibleLimit = ENTRIES_PAGE_SIZE;
let searchDebounceTimer = null;
let lastRenderedRealizedMinutes = null;
let settings = createDefaultSettings();
let entries = [];
let archivedCycles = [];
let activeDetailCycle = null;
let toastTimer = null;
let renderedChronoById = new Map();
let renderedRemainingMap = new Map();
let activeDetailEntryId = null;
let syncAlertDismissedState = null;
let lastSyncState = 'ok';
let activeFlushRun = null;
const initialAppLaunch = (() => {
  if (typeof window === 'undefined') {
    return { shortcut: null, mode: null, preset: null, category: null, hours: null, minutes: null, date: null, expiryDays: null, rule: null };
  }
  const parsed = parseAndCleanAppLaunchUrl(window.location.href);
  if (parsed.preset) {
    savePendingRulePreset(parsed);
  }
  if (parsed.hadParam) {
    window.history.replaceState({}, document.title, parsed.cleanUrl);
  }
  return parsed;
})();
let pendingUrlShortcut = initialAppLaunch.shortcut;
const pendingAuthMode = initialAppLaunch.mode;
let hasInvalidRuleLink = receiveLaunch(initialAppLaunch);
let pendingSimulatorEntry = loadPendingEntry() || (() => {
  if (initialAppLaunch.hours === null && initialAppLaunch.minutes === null) {
    const saved = loadPendingRulePreset();
    if (!saved || (saved.hours === null && saved.minutes === null)) return null;
    const total = (Number(saved.hours) || 0) * 60 + (Number(saved.minutes) || 0);
    return total > 0 ? { category: saved.category || 'holiday', minutes: total } : null;
  }
  const total = (Number(initialAppLaunch.hours) || 0) * 60 + (Number(initialAppLaunch.minutes) || 0);
  return total > 0 ? { category: initialAppLaunch.category || 'holiday', minutes: total } : null;
})();
let privacyMode = (() => {
  try {
    return localStorage.getItem(STORAGE_KEYS.PRIVACY) === '1';
  } catch {
    return false;
  }
})();

function formatVisibleHHMM(mins, showPlus = false) {
  const formatted = formatHHMM(mins, showPlus);
  return privacyMode ? maskPrivacyHours(formatted) : formatted;
}

// Os ciclos já guardados trazem o nome antigo da regra preenchida à mão
const cycleRuleName = (cycle) => cycle.ruleSummary.replace('Regra Personalizada', 'Regra própria');

function formatVisibleDays(mins, dailyMins) {
  const base = formatDaysForScreen(mins, dailyMins);
  return privacyMode ? maskPrivacyDays(base) : base;
}

/** Frase embaixo do saldo: "Dá 2,3 dias de folga" ou "Faltam 1,5 dias". */
function formatBalanceDays(mins) {
  const days = formatVisibleDays(Math.abs(mins), settings.dailyMinutes);
  if (!privacyMode && mins > 0 && mins < settings.dailyMinutes) return mins * 2 >= settings.dailyMinutes ? 'Dá meio dia de folga' : 'Ainda não dá meio dia de folga';
  if (mins >= 0) return `Dá ${days} de folga`;
  return `${days === '1 dia' ? 'Falta' : 'Faltam'} ${days}`;
}

/** Recado depois de salvar: "Anotado: +02:00", "Folga marcada: -08:00", "3 folgas anotadas". */
function describeSaved(list) {
  const [first] = list;
  if (first.type === 'credit') return `Anotado: ${formatEntryHours(first)}`;
  const word = first.status === 'planned' ? 'marcada' : 'anotada';
  return list.length > 1 ? `${list.length} folgas ${word}s` : `Folga ${word}: ${formatEntryHours(first)}`;
}

/** Horas do que foi anotado, com sinal: ganho soma, folga desconta. */
const formatEntryHours = (entry) => formatVisibleHHMM(entry.type === 'credit' ? entry.minutes : -entry.minutes, true);

function syncPrivacyButtonsUI() {
  const iconState = privacyMode ? 'b' : 'a';
  const labelText = privacyMode ? 'Mostrar os valores' : 'Esconder os valores';
  const btn = document.getElementById('mobilePrivacyToggleBtn');
  btn.setAttribute('aria-pressed', String(privacyMode));
  btn.setAttribute('aria-label', labelText);
  btn.title = labelText;
  document.getElementById('mobilePrivacyIconSwap').setAttribute('data-state', iconState);
}

function togglePrivacyMode() {
  privacyMode = !privacyMode;
  try {
    localStorage.setItem(STORAGE_KEYS.PRIVACY, privacyMode ? '1' : '0');
  } catch { /* ignore */ }
  syncPrivacyButtonsUI();
  renderAll();
}

function hasActiveWorkspace() {
  return Boolean(currentUser || isGuestMode);
}

// ==================== TOAST, SYNC & FILA OFFLINE ====================
let localRevision = 0; // muda a cada alteração local; descarta buscas que ficaram velhas no caminho

/** Devolve false quando o aparelho não conseguiu guardar. */
function persistCurrentUserSnapshot() {
  localRevision += 1;
  if (isGuestMode && !currentUser) return saveGuestState({ settings, entries });
  if (!currentUser?.id) return false;
  return saveUserCache(currentUser.id, { settings, entries });
}

/** Enfileira tudo de uma vez: ou o conjunto inteiro fica guardado, ou nada (devolve false). */
function enqueueLocalSync(...ops) {
  if (!currentUser?.id) return false;
  const next = ops.reduce((queue, op) => enqueueSyncOp(queue, op), loadSyncQueue(currentUser.id));
  const stored = saveSyncQueue(currentUser.id, next);
  persistCurrentUserSnapshot();
  return stored;
}

/** Volta atrás só nos lançamentos desta gravação: o que foi feito enquanto ela esperava fica. */
function revertEntries(before, ids) {
  const touched = new Set(ids);
  entries = [...entries.filter((e) => !touched.has(e.id)), ...before.filter((e) => touched.has(e.id))];
}

/** O aparelho não guardou: desfaz o que só existia na tela e avisa, em vez de dizer "salvo". */
function warnNotStored(restore) {
  restore?.();
  persistCurrentUserSnapshot();
  updateHeaderUserInfo();
  renderAll();
  showToast('Não deu para salvar: o aparelho está sem espaço. Libere espaço e tente de novo.', { duration: 8000 });
  return false;
}

function clearSyncedQueueOps(predicate) {
  if (!currentUser?.id) return;
  const current = loadSyncQueue(currentUser.id);
  if (!current.length) return;
  const next = current.filter((op) => !predicate(op));
  if (next.length !== current.length) {
    saveSyncQueue(currentUser.id, next);
  }
}

// ==================== GRAVAÇÃO NO AR ====================
const inFlightKey = (userId) => `${userId}:no-ar`; // guardada como uma fila à parte

/** Enquanto a nuvem não responde, guarda a alteração: se o aparelho encerrar o app no meio, ela não some. */
async function keepWhileSending(ops, send) {
  if (!currentUser?.id) return send();
  const key = inFlightKey(currentUser.id);
  const kept = ops.map((op) => ({ ...op, ts: Date.now() }));
  const ours = new Set(kept.map((op) => JSON.stringify(op)));
  saveSyncQueue(key, [...loadSyncQueue(key), ...kept]);
  try {
    return await send();
  } finally {
    saveSyncQueue(key, loadSyncQueue(key).filter((op) => !ours.has(JSON.stringify(op))));
  }
}

/** Ao abrir a conta: o que estava no ar quando o app foi encerrado vai para a fila de envio. */
function recoverInFlight(userId) {
  const lost = loadSyncQueue(inFlightKey(userId));
  if (!lost.length) return;
  let queue = loadSyncQueue(userId);
  for (const op of lost) {
    const id = op.id || op.entry?.id;
    // O que já está na fila é mais novo; só precisa saber o que pode ter chegado à nuvem
    if (queue.some((item) => item.id === id)) {
      queue = queue.map((item) => (item.id === id ? { ...item, tried: [...(item.tried || []), ...(op.tried || [])] } : item));
    } else queue = enqueueSyncOp(queue, op);
  }
  if (saveSyncQueue(userId, queue)) saveSyncQueue(inFlightKey(userId), []);
}

function isBrowserOffline() {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/**
 * Com fila pendente ou envio em andamento, a alteração entra na fila para não ser sobrescrita
 * por uma versão mais antiga do mesmo lançamento.
 */
function shouldQueueChange() {
  if (isBrowserOffline() || activeFlushRun || authController?.isOfflineSession?.()) return true;
  return Boolean(currentUser?.id) && loadSyncQueue(currentUser.id).length > 0;
}

function dispatchQueuedChange() {
  if (isBrowserOffline() || authController?.isOfflineSession?.()) {
    setSyncStatus('offline');
    return;
  }
  setSyncStatus('saving');
  void flushPendingSyncQueue();
}

function queuedChangeMessage(offlineMessage) {
  return isBrowserOffline() ? offlineMessage : 'Salvo neste aparelho. Vai para a sua conta em seguida.';
}

// ==================== VERSÕES E CONFLITOS ENTRE APARELHOS ====================
let conflictCount = 0; // avisos novos desde que o app abriu

/** Versões que o servidor acabou de dar: é delas que parte a próxima alteração. */
function adoptVersions(versions = {}) {
  let changed = false;
  entries = entries.map((entry) => {
    const version = versions[entry.id];
    if (!version || entry.updatedAt === version) return entry;
    changed = true;
    return { ...entry, updatedAt: version };
  });
  if (changed) persistCurrentUserSnapshot();
}

/** Alteração de um lançamento para a fila, com a versão de onde ela partiu. */
function upsertOp(entry, { mode, base = entry.updatedAt, tried } = {}) {
  return { kind: 'upsert', entry, mode, ...(mode !== 'create' && base ? { base } : {}), ...(tried ? { tried } : {}) };
}

function isArchivedEntryId(id) {
  return archivedCycles.some((cycle) => (cycle.entries || []).some((entry) => entry.id === id));
}

/** Mostra na tela o que ficou valendo na nuvem (null: o lançamento não existe mais). */
function showServerVersion(id, current) {
  const rest = entries.filter((entry) => entry.id !== id);
  entries = current ? [...rest, current] : rest;
  persistCurrentUserSnapshot();
  renderAll();
}

/** Guarda o que a pessoa fez e não valeu, até ela ver o aviso. Sem espaço, o item segue na fila. */
function keepConflict(userId, conflict) {
  if (!addConflict(userId, { ...conflict, at: Date.now() })) throw new Error('sem espaço para guardar o aviso');
  conflictCount += 1;
}

const CHANGED_ELSEWHERE = 'Esta anotação mudou em outro aparelho. Feche para ficar com a outra versão ou salve de novo para ficar com a sua.';
const DELETED_ELSEWHERE = 'Esta anotação foi excluída em outro aparelho. Feche para deixar assim ou salve de novo para anotar outra vez.';
const ARCHIVED_ELSEWHERE = 'Esta anotação já está num ciclo encerrado e as horas passaram para o ciclo novo. Feche sem salvar. Se precisar corrigir, anote só a diferença.';

/** Depois de recusar uma gravação com o formulário aberto: o próximo "salvar" parte da versão atual. */
function explainRefusedSave(id) {
  const current = entries.find((entry) => entry.id === id);
  const field = document.getElementById('entryId');
  if (field?.value === id) field.dataset.version = current?.updatedAt || '';
  showToast(current ? CHANGED_ELSEWHERE : (isArchivedEntryId(id) ? ARCHIVED_ELSEWHERE : DELETED_ELSEWHERE), { duration: 9000 });
}

/** A nuvem recusou porque outro aparelho mudou: atualiza a tela com o que ficou valendo. */
async function syncAfterRefusal(id, current) {
  showServerVersion(id, current);
  await refreshFromCloud({ force: true });
}

function describeEntry(entry) {
  const sign = entry.type === 'debit' ? '−' : '+';
  return [
    formatDateBR(entry.date),
    getMobileCompactTitle(entry),
    `${sign}${formatVisibleHHMM(entry.minutes)}`,
    entry.status === 'planned' ? 'marcada' : '',
    LEAVE_STAGES[getLeaveStage(entry)]?.label.toLowerCase() || '',
    entry.type === 'credit' && entry.expiry ? `vence em ${formatDateBR(entry.expiry)}` : '',
    entry.notes ? `observação: ${entry.notes}` : ''
  ].filter(Boolean).join(' · ');
}

function describeConflict({ kind, reason, typed, current }) {
  if (kind === 'rollover') {
    return { text: 'O ciclo não foi encerrado, porque algo mudou em outro aparelho. Nada foi apagado. Confira o saldo e encerre de novo.', lines: [] };
  }
  const name = `“${getMobileCompactTitle(current || typed || {}) || 'Anotação'}”`;
  const text = kind === 'delete'
    ? (reason === 'changed'
      ? `${name} continua na lista, porque mudou em outro aparelho. Se ainda quiser, exclua de novo.`
      : `${name} já estava num ciclo encerrado em outro aparelho. O saldo do ciclo novo não mudou. Veja se precisa corrigir.`)
    : {
      changed: `${name} mudou antes em outro aparelho. A sua mudança não entrou.`,
      deleted: `${name} saiu da lista em outro aparelho. A sua mudança não entrou.`,
      archived: `${name} já estava num ciclo encerrado em outro aparelho. As horas passaram para o ciclo novo, e a sua mudança não entrou para não contar duas vezes.`
    }[reason];
  return {
    text,
    lines: [
      current ? `Ficou assim: ${describeEntry(current)}` : '',
      typed ? `${kind === 'delete' ? 'O que você excluiu' : 'O que você digitou'}: ${describeEntry(typed)}` : ''
    ].filter(Boolean)
  };
}

function renderConflictBanner() {
  const banner = document.getElementById('syncConflictBanner');
  const list = document.getElementById('syncConflictList');
  if (!banner || !list) return;
  const conflicts = currentUser?.id ? loadConflicts(currentUser.id) : [];
  banner.classList.toggle('hidden', !conflicts.length);
  list.innerHTML = conflicts.map((conflict) => {
    const { text, lines } = describeConflict(conflict);
    return `<li><p class="s-forte">${escapeHtml(text)}</p>${lines.map((line) => `<p>${escapeHtml(line)}</p>`).join('')}</li>`;
  }).join('');
}

document.getElementById('dismissSyncConflictBtn')?.addEventListener('click', () => {
  if (currentUser?.id) clearConflicts(currentUser.id);
  renderConflictBanner();
});

function announceConflicts() {
  renderConflictBanner();
  showToast('Uma mudança não entrou, porque outro aparelho mudou antes. Veja o aviso no alto do Início.', { duration: 8000 });
  // Mesmo com uma janela aberta (ex.: ciclos): a tela não pode ficar com o que foi recusado
  refreshSoon();
}

/** Confere a nuvem assim que o envio em curso terminar. */
function refreshSoon() {
  window.setTimeout(() => void refreshFromCloud({ force: true }), 0);
}

async function sendUpsertOp(userId, op) {
  // Fila gravada pela versão anterior do app: não há versão de partida para conferir
  if (!op.mode) {
    const versions = await upsertEntryToCloud(userId, op.entry, undefined, { insertOnly: op.insertOnly });
    if (currentUser?.id === userId) adoptVersions(versions);
    return { status: 'ok', version: versions?.[op.id] };
  }
  const result = await cloud.saveEntryChecked(userId, op.entry, undefined, op);
  if (result.status !== 'conflict') {
    if (currentUser?.id === userId) adoptVersions({ [op.id]: result.version });
    if (result.archived) refreshSoon();
    return result;
  }
  const reason = result.current ? 'changed' : ((await cloud.fetchArchivedEntries(userId)).has(op.id) ? 'archived' : 'deleted');
  keepConflict(userId, { key: `upsert:${op.id}`, kind: 'upsert', reason, typed: op.entry, current: result.current });
  if (currentUser?.id === userId) showServerVersion(op.id, result.current);
  return result;
}

async function sendDeleteOp(userId, op) {
  // Exclusões de um encerramento de ciclo enfileirado pela versão anterior
  if (op.guarded) {
    await deleteEntryFromCloud(userId, op.id);
    return { status: 'ok' };
  }
  const result = await cloud.deleteEntryChecked(userId, op.id, undefined, op);
  if (result.status === 'conflict') {
    keepConflict(userId, { key: `delete:${op.id}`, kind: 'delete', reason: 'changed', typed: op.was, current: result.current });
    if (currentUser?.id === userId) showServerVersion(op.id, result.current);
  } else if (result.missing && (!op.unsent || op.tried?.length) && (await cloud.fetchArchivedEntries(userId)).has(op.id)) {
    keepConflict(userId, { key: `delete:${op.id}`, kind: 'delete', reason: 'archived', typed: op.was, current: null });
  }
  return result;
}

/** Desfaz o arquivamento de um encerramento de ciclo que o banco recusou. */
async function abortRollover(userId, cycleId) {
  const cycles = loadArchivedCycles(userId).filter((cycle) => cycle.id !== cycleId);
  await saveArchivedCyclesToCloud(userId, cycles, undefined, { removeIds: [cycleId] });
  saveArchivedCycles(userId, cycles);
  if (currentUser?.id === userId) archivedCycles = cycles;
}

async function sendRolloverOp(userId, op) {
  const result = await cloud.rolloverInCloud(userId, op.entries, op.removed, op.cycle);
  if (result.status === 'unsupported') { // banco ainda sem a migração 009: em etapas, o histórico primeiro
    await saveArchivedCyclesToCloud(userId, loadArchivedCycles(userId));
    await upsertEntriesBatchToCloud(userId, op.entries, undefined, { insertOnly: true });
    await deleteEntriesFromCloud(userId, op.removed.map((item) => item.id));
    return { status: 'ok' };
  }
  if (result.status === 'conflict') {
    await abortRollover(userId, op.cycleId);
    keepConflict(userId, { key: `rollover:${op.cycleId}`, kind: 'rollover' });
  } else if (currentUser?.id === userId) {
    adoptVersions(result.versions);
    // Já tinha valido antes: outro aparelho pode ter mudado o ciclo novo desde então
    if (result.repeated) refreshSoon();
  }
  return result;
}

async function sendSyncOp(userId, op) {
  if (op.kind === 'settings' && op.settings) {
    await saveSettingsToCloud(userId, op.settings);
  } else if (op.kind === 'cycles' && Array.isArray(op.cycles)) {
    await saveArchivedCyclesToCloud(userId, op.cycles, undefined, { removeIds: op.removeIds });
  } else if (op.kind === 'upsert' && op.entry) {
    return sendUpsertOp(userId, op);
  } else if (op.kind === 'delete' && op.id) {
    return sendDeleteOp(userId, op);
  } else if (op.kind === 'rollover') {
    return sendRolloverOp(userId, op);
  }
  return undefined;
}

// ==================== CONFERÊNCIA COM A NUVEM ====================
function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), ms); })
  ]).finally(() => clearTimeout(timer));
}

function entriesFingerprint(list) {
  return (list || []).map((e) => cloud.entryContentKey(e)).sort().join('\n');
}

function versionsKey(list) {
  return list.map((e) => `${e.id}:${e.updatedAt || ''}`).sort().join();
}

/**
 * Conferência e meta de folga: vale a gravada por último, aqui ou na nuvem. O que só este aparelho tem
 * (ex.: guardado antes de a coluna existir) sobe para a conta. Devolve as configurações a usar.
 */
function withNewestExtras(next, cloudSettings, localSettings) {
  const extras = newestExtras(next.extras, cloudSettings.extras, localSettings?.extras);
  if (!Object.keys(extras).length) return next;
  const result = { ...next, extras };
  if (cloudSettings.extras && !sameExtras(extras, cloudSettings.extras)) {
    void saveSettingsToCloud(currentUser.id, result).catch(() => null); // sem rede, a próxima conferência tenta de novo
  }
  return result;
}

function applyCloudData(data) {
  const queue = loadSyncQueue(currentUser.id);
  const merged = applyQueueToState({ settings: data.settings, entries: data.entries }, queue);
  merged.settings = withNewestExtras(merged.settings, data.settings, settings);
  const removed = new Set(queue.flatMap((op) => (op.kind === 'cycles' && op.removeIds) || []));
  const cycles = mergeArchivedCycles(archivedCycles, data.archivedCycles).filter((c) => !removed.has(c.id));
  const changed = entriesFingerprint(merged.entries) !== entriesFingerprint(entries)
    || versionsKey(merged.entries) !== versionsKey(entries)
    || JSON.stringify(buildParamsPayload(merged.settings, '')) !== JSON.stringify(buildParamsPayload(settings, ''))
    || !sameExtras(merged.settings.extras, settings.extras)
    || cycles.map((c) => c.id).join() !== archivedCycles.map((c) => c.id).join();
  if (!changed) return false;

  settings = merged.settings;
  entries = merged.entries;
  archivedCycles = cycles;
  saveArchivedCycles(currentUser.id, archivedCycles);
  persistCurrentUserSnapshot();
  updateHeaderUserInfo();
  renderAll();
  if (isLayerOpen(document.getElementById('cyclesModal'))) renderCyclesModal();
  return true;
}

/** Antes de virar o ciclo: só segue se este aparelho tiver exatamente o que está na nuvem. */
async function ensureCurrentWithCloud() {
  const user = currentUser;
  const refuse = (message) => {
    showToast(message, { duration: 7000 });
    return false;
  };
  if (isBrowserOffline()) return refuse('Para encerrar o ciclo é preciso internet, para nada contar duas vezes');
  await flushPendingSyncQueue();
  if (activeFlushRun || loadSyncQueue(user.id).length) {
    return refuse('Ainda falta enviar o que você anotou. Espere um pouco e encerre de novo.');
  }
  let data;
  try {
    if (!(await cloud.hasLiveSession())) throw new Error('sem sessão');
    data = await withTimeout(loadUserDataFromCloud(user), 20000);
  } catch {
    return refuse('Sua conta não respondeu. O ciclo não foi encerrado. Tente de novo.');
  }
  if (currentUser?.id !== user.id) return false;
  const outdated = entriesFingerprint(data.entries) !== entriesFingerprint(entries);
  applyCloudData(data);
  if (outdated) return refuse('Algo mudou em outro aparelho. Confira o saldo e encerre de novo.');
  return true;
}

let cloudRefreshRun = null;
let lastCloudRefresh = 0;

/** Busca as novidades de outros aparelhos, sem atropelar formulário aberto nem gravação em curso. */
function refreshFromCloud({ force = false } = {}) {
  const user = currentUser;
  if (!user?.id || isBrowserOffline() || rolloverBusy) return Promise.resolve();
  if (!force && (modals.hasOpenModal() || Date.now() - lastCloudRefresh < 10000)) return Promise.resolve();
  cloudRefreshRun ||= (async () => {
    try {
      if (!(await cloud.hasLiveSession())) return;
      await flushPendingSyncQueue();
      if (activeFlushRun || cloud.getPendingWrites() > 0) return;
      const revision = localRevision;
      const data = await withTimeout(loadUserDataFromCloud(user), 30000);
      if (currentUser?.id !== user.id || revision !== localRevision || cloud.getPendingWrites() > 0) return;
      if (!force && modals.hasOpenModal()) return;
      lastCloudRefresh = Date.now();
      applyCloudData(data);
      setSyncStatus('ok');
    } catch { /* sem rede agora: tenta na próxima volta */ } finally {
      cloudRefreshRun = null;
    }
  })();
  return cloudRefreshRun;
}

let renderedDay = ''; // dia em que a tela foi montada

/** O dia virou com o app aberto: "vencem amanhã", "Este mês" e os prazos são refeitos. */
function renderIfDayChanged() {
  if (renderedDay && renderedDay !== getLocalDateISO() && hasActiveWorkspace()) renderAll();
}

function refreshWhenVisible() {
  if (document.visibilityState !== 'visible') return;
  renderIfDayChanged();
  void refreshFromCloud();
}
document.addEventListener('visibilitychange', refreshWhenVisible);
window.addEventListener('focus', refreshWhenVisible);
window.addEventListener('pageshow', refreshWhenVisible);
setInterval(() => {
  renderIfDayChanged();
  if (Date.now() - lastCloudRefresh > 5 * 60000) refreshWhenVisible();
}, 60000);

/**
 * Antes de gravar uma edição: o lançamento ainda é o que a pessoa viu? Se outro aparelho o mudou
 * ou excluiu, atualiza a tela e devolve o que aconteceu, sem gravar por cima.
 */
async function detectOutdatedEntry(previous) {
  if (!currentUser?.id || !previous || shouldQueueChange()) return '';
  try {
    if (!(await cloud.hasLiveSession())) return '';
    const current = await withTimeout(cloud.fetchEntryFromCloud(currentUser.id, previous.id), 8000);
    if (current && entriesFingerprint([current]) === entriesFingerprint([previous])) return '';
    await refreshFromCloud({ force: true });
    return current ? 'alterado' : 'excluído';
  } catch {
    return ''; // sem conferir, segue o caminho normal (que enfileira se a rede falhar)
  }
}

async function flushPendingSyncQueue({ showSyncedToast = false } = {}) {
  if (!currentUser?.id || activeFlushRun || isBrowserOffline()) return 0;

  const userId = currentUser.id;
  if (!loadSyncQueue(userId).length) {
    if (lastSyncState === 'offline' || lastSyncState === 'pending') {
      setSyncStatus('ok');
    }
    return 0;
  }

  const run = {};
  const isActive = () => activeFlushRun === run && currentUser?.id === userId;
  const conflictsBefore = conflictCount;
  activeFlushRun = run;
  setSyncStatus('saving');

  try {
    // Sem sessão válida o envio iria como visitante e "excluiria" nada: a fila espera
    if (!(await cloud.hasLiveSession())) {
      if (isActive()) setSyncStatus('pending');
      return 0;
    }
    const { synced, error } = await drainSyncQueue({
      userId,
      isActive,
      send: (op) => sendSyncOp(userId, op)
    });
    if (!isActive()) return synced;

    if (error) {
      setSyncStatus(isLikelyNetworkError(error) ? 'offline' : 'pending');
      return synced;
    }
    persistCurrentUserSnapshot();
    setSyncStatus('ok');
    if (synced > 0 && showSyncedToast) {
      showToast('Tudo salvo na sua conta', { duration: 3000 });
    }
    return synced;
  } finally {
    if (activeFlushRun === run) activeFlushRun = null;
    if (conflictCount !== conflictsBefore && currentUser?.id === userId) announceConflicts();
  }
}

function hideToast() {
  const toast = document.getElementById('toast');
  const actionBtn = document.getElementById('toastActionBtn');
  if (!toast) return;
  clearTimeout(toastTimer);
  toast.classList.remove('is-open');
  toast.setAttribute('aria-hidden', 'true');
  if (actionBtn) actionBtn.onclick = null;
}

function showToast(msg, options = {}) {
  const { actionLabel = null, onAction = null, duration = 3000 } = options || {};
  const toast = document.getElementById('toast');
  const actionBtn = document.getElementById('toastActionBtn');
  if (!toast) return;
  if (toast._hideBtnTimer) {
    clearTimeout(toast._hideBtnTimer);
    toast._hideBtnTimer = null;
  }
  document.getElementById('toastMsg').textContent = msg;

  if (actionBtn) {
    if (actionLabel && typeof onAction === 'function') {
      actionBtn.textContent = actionLabel;
      actionBtn.classList.remove('hidden');
      actionBtn.onclick = async () => {
        actionBtn.disabled = true;
        hideToast();
        actionBtn.classList.add('hidden');
        actionBtn.disabled = false;
        await onAction();
      };
    } else {
      actionBtn.classList.add('hidden');
      actionBtn.onclick = null;
    }
  }

  // Com uma janela aberta, o aviso fica acima dos botões dela, sem tampar o Salvar
  const footer = Array.from(document.querySelectorAll('.s-janela.is-open:not(.is-closing) .s-jan-pe')).pop();
  toast.style.bottom = footer ? `${Math.round(window.innerHeight - footer.getBoundingClientRect().top) + 12}px` : '';
  toast.setAttribute('aria-hidden', 'false');
  toast.classList.remove('is-open');
  void toast.offsetWidth;
  toast.classList.add('is-open');
  clearTimeout(toastTimer);
  if (typeof duration === 'number' && duration > 0) {
    toastTimer = setTimeout(() => {
      hideToast();
      if (actionBtn) {
        const closeMs = readCssMs('--toast-close', 250) + 16;
        toast._hideBtnTimer = setTimeout(() => {
          toast._hideBtnTimer = null;
          if (!toast.classList.contains('is-open')) {
            actionBtn.classList.add('hidden');
          }
        }, closeMs);
      }
    }, duration);
  }
}

const SYNC_STATUS_STYLES = {
  saving: {
    text: 'Salvando...',
    estado: 'is-espera'
  },
  pending: {
    text: 'Falta enviar',
    estado: 'is-espera'
  },
  offline: {
    text: 'Sem internet. Salvo neste aparelho',
    estado: 'is-espera'
  },
  local: {
    text: 'Salvo só neste aparelho',
    estado: 'is-local'
  },
  error: {
    text: 'Sua conta não respondeu agora',
    estado: 'is-erro'
  },
  ok: {
    text: 'Salvo na sua conta',
    estado: ''
  }
};

function setSyncStatus(state) {
  const pendingCount = currentUser?.id ? loadSyncQueue(currentUser.id).length : 0;
  const resolvedState = (state === 'ok' && pendingCount > 0) ? 'pending' : state;
  lastSyncState = resolvedState;
  if (resolvedState === 'ok') {
    syncAlertDismissedState = null;
  }

  const cfg = SYNC_STATUS_STYLES[resolvedState] || SYNC_STATUS_STYLES.ok;
  const missing = `Falta enviar ${pendingCount} ${pendingCount === 1 ? 'mudança' : 'mudanças'}`;
  const statusLabel = resolvedState === 'pending'
    ? missing
    : `${cfg.text}${resolvedState === 'offline' && pendingCount > 0 ? ` (falta enviar ${pendingCount})` : ''}`;

  const badge = document.getElementById('syncBadge');
  // Sem conta não há o que enviar: o cartão do Mais já diz onde as horas ficam
  badge.className = `s-estado s-so-pc ${cfg.estado}${currentUser ? '' : ' hidden'}`;
  badge.title = statusLabel;
  badge.setAttribute('aria-label', statusLabel);
  document.getElementById('syncText').textContent = statusLabel;
  // Vem depois do nome, em "Conta e aparelho"
  document.getElementById('userMenuSyncText').textContent = statusLabel.charAt(0).toLowerCase() + statusLabel.slice(1);

  const isAlertState = ['error', 'offline', 'pending'].includes(resolvedState);
  const shouldShow = isAlertState && syncAlertDismissedState !== resolvedState;
  document.getElementById('mobileSyncAlertBanner').className = `s-faixa ${shouldShow ? '' : 'hidden'} ${resolvedState === 'error' ? 'is-erro' : ''}`;
  document.getElementById('mobileSyncAlertText').textContent = !shouldShow ? '' : {
    error: 'Sua conta não respondeu agora. Tente de novo daqui a pouco.',
    pending: `${missing}.`,
    offline: `Sem internet. O que você anotar fica salvo aqui e é enviado depois.${pendingCount > 0 ? ` ${missing}.` : ''}`
  }[resolvedState];
}

document.getElementById('dismissMobileSyncAlertBtn')?.addEventListener('click', () => {
  syncAlertDismissedState = lastSyncState;
  document.getElementById('mobileSyncAlertBanner').classList.add('hidden');
});

// ==================== TEMA CLARO / ESCURO ====================
function syncThemeUiLabels() {
  const isDark = document.documentElement.classList.contains('dark');
  const menuBadge = document.getElementById('userMenuThemeBadge');
  if (menuBadge) menuBadge.textContent = isDark ? 'Ligada' : 'Desligada';
  document.getElementById('themeToggle').setAttribute('aria-checked', String(isDark));
  const swapState = isDark ? 'b' : 'a';
  document.getElementById('authThemeIconSwap')?.setAttribute('data-state', swapState);
}

function syncThemeDocumentChrome(isDark) {
  document.documentElement.style.backgroundColor = isDark ? '#020617' : '#f8fafc';
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) {
    themeMeta.setAttribute('content', isDark ? '#020617' : '#4f46e5');
  }
}

function initTheme() {
  let savedTheme = null;
  try {
    savedTheme = localStorage.getItem(STORAGE_KEYS.THEME) || localStorage.getItem('saldohoras_landing_theme');
  } catch { /* ignore */ }
  const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  const isDark = savedTheme ? savedTheme === 'dark' : prefersDark;
  document.documentElement.classList.toggle('dark', isDark);
  syncThemeDocumentChrome(isDark);
  syncThemeUiLabels();
}

function toggleTheme() {
  const isDark = document.documentElement.classList.toggle('dark');
  try {
    localStorage.setItem(STORAGE_KEYS.THEME, isDark ? 'dark' : 'light');
  } catch { /* ignore */ }
  syncThemeDocumentChrome(isDark);
  syncThemeUiLabels();
  void firstScreens.renderCharts();
}

document.getElementById('themeToggle').addEventListener('click', toggleTheme);
document.getElementById('authThemeToggle').addEventListener('click', toggleTheme);

async function persistSettings(nextSettings, { silentToast = false } = {}) {
  if (!hasActiveWorkspace()) return false;
  const prevSettings = { ...settings };
  settings = nextSettings;
  const stored = persistCurrentUserSnapshot();
  // Só volta atrás se nada mais novo (outra escolha, outro aparelho) entrou enquanto esperava
  const undo = () => { if (settings === nextSettings) settings = prevSettings; };

  if (isGuestMode && !currentUser) {
    if (!stored) return warnNotStored(undo);
    updateHeaderUserInfo();
    setSyncStatus('local');
    renderAll();
    if (!silentToast) showToast('Regra salva neste aparelho');
    return true;
  }

  if (shouldQueueChange()) {
    if (!enqueueLocalSync({ kind: 'settings', settings: nextSettings })) return warnNotStored(undo);
    updateHeaderUserInfo();
    dispatchQueuedChange();
    renderAll();
    if (!silentToast) showToast(queuedChangeMessage('Regra salva neste aparelho. Vai para a sua conta quando a internet voltar.'));
    return true;
  }

  try {
    await saveSettingsToCloud(currentUser.id, settings, setSyncStatus);
    clearSyncedQueueOps((op) => op.kind === 'settings');
    updateHeaderUserInfo();
    renderAll();
    if (!silentToast) showToast('Regra salva');
    void flushPendingSyncQueue({ showSyncedToast: false });
    return true;
  } catch (err) {
    if (isLikelyNetworkError(err)) {
      if (!enqueueLocalSync({ kind: 'settings', settings: nextSettings })) return warnNotStored(undo);
      updateHeaderUserInfo();
      setSyncStatus('offline');
      renderAll();
      if (!silentToast) showToast('Sem internet. Regra salva neste aparelho.');
      return true;
    }
    undo();
    persistCurrentUserSnapshot();
    updateHeaderUserInfo();
    renderAll();
    showToast('Não deu para salvar a regra. Nada mudou.');
    return false;
  }
}

// ==================== MODAIS PRÓPRIOS & TRANSAÇÕES ====================
/** Folga sugerida pelo aviso de vencimento, ou null. */
let suggestedLeave = null;
let pushNotices = null; // criados mais abaixo, antes de a conta abrir
let reminderPanel = null;
let trash = null;
let accountDeletion = null;

const getAccountKey = () => currentUser?.id || 'guest';
let extrasPanel = null; // idem

const modalContext = {
  getAccountKey,
  getSettings: () => settings,
  isPrivacyMode: () => privacyMode,
  getEntries: () => entries,
  goHome,
  describeSaved,
  showToast,
  onOnboardingCompleted() {
    if (currentUser?.id) markOnboardingCompleted(currentUser.id);
    else if (isGuestMode) markOnboardingCompleted('guest');
    if (pendingSimulatorEntry && !modals.hasOpenModal()) {
      window.setTimeout(() => {
        if (!modals.hasOpenModal()) consumePendingSimulatorEntry();
      }, 220);
    }
  },
  async saveEntry(entryObj) {
    if (!hasActiveWorkspace()) return false;
    const known = entries.find((item) => item.id === entryObj.id);
    // As horas de um lançamento arquivado já estão no ciclo novo: salvar de novo contaria em dobro
    if (!known && currentUser && isArchivedEntryId(entryObj.id)) {
      showToast(ARCHIVED_ELSEWHERE, { duration: 9000 });
      return false;
    }
    const wanted = known ? [upsertOp(entryObj, { mode: 'edit', base: entryObj.updatedAt || known.updatedAt })] : [];
    if (await keepWhileSending(wanted, () => detectOutdatedEntry(known))) {
      explainRefusedSave(entryObj.id);
      return false;
    }
    const snapshot = [...entries];
    const idx = entries.findIndex((item) => item.id === entryObj.id);
    // A versão é a que a pessoa tinha ao abrir o formulário
    const mode = known ? 'edit' : 'create';
    const base = known ? entryObj.updatedAt || known.updatedAt : undefined;
    delete entryObj.updatedAt;
    if (base) entryObj.updatedAt = base;
    if (idx >= 0) entries[idx] = entryObj;
    else entries.push(entryObj);
    const stored = persistCurrentUserSnapshot();
    const undo = () => { revertEntries(snapshot, [entryObj.id]); };
    const clearedFilters = idx < 0 && revealNewEntries([entryObj]);
    const clearedNote = clearedFilters ? ' A busca foi limpa para mostrar.' : '';
    const savedText = known ? 'Correção salva' : describeSaved([entryObj]);

    if (isGuestMode && !currentUser) {
      if (!stored) return warnNotStored(undo);
      setSyncStatus('local');
      renderAll();
      showToast(`${savedText}${clearedNote && `.${clearedNote}`}`);
      return true;
    }

    if (shouldQueueChange()) {
      if (!enqueueLocalSync(upsertOp(entryObj, { mode, base }))) return warnNotStored(undo);
      dispatchQueuedChange();
      renderAll();
      showToast(queuedChangeMessage(`${savedText}. Vai para a sua conta quando a internet voltar.`));
      return true;
    }

    try {
      const result = await keepWhileSending([upsertOp(entryObj, { mode, base, tried: [entryObj] })],
        () => cloud.saveEntryChecked(currentUser.id, entryObj, setSyncStatus, { mode, base }));
      if (result.status === 'conflict') {
        revertEntries(snapshot, [entryObj.id]);
        await syncAfterRefusal(entryObj.id, result.current);
        explainRefusedSave(entryObj.id);
        return false;
      }
      adoptVersions({ [entryObj.id]: result.version });
      clearSyncedQueueOps((op) => op.kind !== 'settings' && (op.id === entryObj.id || op.entry?.id === entryObj.id));
      renderAll();
      showToast(`${savedText}${clearedNote && `.${clearedNote}`}`);
      void flushPendingSyncQueue({ showSyncedToast: false });
      return true;
    } catch (err) {
      if (isLikelyNetworkError(err)) {
        if (!enqueueLocalSync(upsertOp(entryObj, { mode, base, tried: [entryObj] }))) return warnNotStored(undo);
        setSyncStatus('offline');
        renderAll();
        showToast(`${savedText}. Vai para a sua conta quando a internet voltar.`);
        return true;
      }
      revertEntries(snapshot, [entryObj.id]);
      persistCurrentUserSnapshot();
      renderAll();
      showToast('Não deu para salvar na sua conta. Nada mudou.');
      refreshSoon(); // o servidor pode ter gravado mesmo respondendo com erro
      return false;
    }
  },
  undoNewEntries: (ids) => undoNewEntries(ids),
  async addEntriesBatch(newEntries) {
    if (!hasActiveWorkspace() || !newEntries.length) return false;
    const snapshot = [...entries];
    entries = [...entries, ...newEntries];
    const stored = persistCurrentUserSnapshot();
    const undo = () => { revertEntries(snapshot, newEntries.map((entry) => entry.id)); };
    const enqueueAll = (sent) => enqueueLocalSync(
      ...newEntries.map((entry) => upsertOp(entry, { mode: 'create', tried: sent ? [entry] : undefined }))
    );
    revealNewEntries(newEntries);

    if (isGuestMode && !currentUser) {
      if (!stored) return warnNotStored(undo);
      setSyncStatus('local');
      renderAll();
      return true;
    }

    if (shouldQueueChange()) {
      if (!enqueueAll()) return warnNotStored(undo);
      dispatchQueuedChange();
      renderAll();
      return true;
    }

    try {
      adoptVersions(await keepWhileSending(newEntries.map((entry) => upsertOp(entry, { mode: 'create', tried: [entry] })),
        () => upsertEntriesBatchToCloud(currentUser.id, newEntries, setSyncStatus)));
      const savedIds = new Set(newEntries.map((entry) => entry.id));
      clearSyncedQueueOps((op) => op.kind !== 'settings' && savedIds.has(op.id || op.entry?.id));
      renderAll();
      void flushPendingSyncQueue({ showSyncedToast: false });
      return true;
    } catch (err) {
      if (isLikelyNetworkError(err)) {
        if (!enqueueAll(true)) return warnNotStored(undo);
        setSyncStatus('offline');
        renderAll();
        return true;
      }
      revertEntries(snapshot, newEntries.map((entry) => entry.id));
      persistCurrentUserSnapshot();
      renderAll();
      showToast('Não deu para salvar na sua conta. Nada mudou.');
      refreshSoon();
      return false;
    }
  },
  async removeEntryQuiet(id) {
    if (!hasActiveWorkspace() || !id) return false;
    const snapshot = [...entries];
    const item = entries.find((e) => e.id === id);
    const op = { kind: 'delete', id, base: item?.updatedAt, was: item };
    entries = entries.filter((e) => e.id !== id);
    const stored = persistCurrentUserSnapshot();
    const undo = () => { revertEntries(snapshot, [id]); };

    if (isGuestMode && !currentUser) {
      if (!stored) return warnNotStored(undo);
      setSyncStatus('local');
      renderAll();
      return true;
    }

    if (shouldQueueChange()) {
      if (!enqueueLocalSync(op)) return warnNotStored(undo);
      dispatchQueuedChange();
      renderAll();
      return true;
    }

    try {
      const result = await keepWhileSending([{ ...op, maybeSent: true }], () => cloud.deleteEntryChecked(currentUser.id, id, setSyncStatus, op));
      if (result.status === 'conflict') {
        revertEntries(snapshot, [id]);
        await syncAfterRefusal(id, result.current);
        showToast('Esta anotação mudou em outro aparelho e não saiu da lista. Confira e tente de novo.', { duration: 8000 });
        return false;
      }
      clearSyncedQueueOps((o) => o.kind !== 'settings' && (o.id === id || o.entry?.id === id));
      renderAll();
      void flushPendingSyncQueue({ showSyncedToast: false });
      return true;
    } catch (err) {
      if (isLikelyNetworkError(err)) {
        if (!enqueueLocalSync(op)) return warnNotStored(undo);
        setSyncStatus('offline');
        renderAll();
        return true;
      }
      revertEntries(snapshot, [id]);
      persistCurrentUserSnapshot();
      renderAll();
      return false;
    }
  },
  saveSettings: persistSettings
};
const modals = createModalManager(modalContext);
const openInitialBalance = () => secondScreens.openInitialSetupModal({ startStep: 2, adjustOnly: true });
const firstScreens = createFirstScreens({
  ...modalContext,
  modals,
  openInitialBalance,
  getRemainingMap: () => renderedRemainingMap,
  formatHours: formatVisibleHHMM,
  formatDays: formatVisibleDays,
  getCompactTitle: getMobileCompactTitle,
  saveToCalendar
});
const secondScreens = createSecondScreens({
  ...modalContext,
  modals,
  getUserId: () => currentUser?.id || null,
  copyText: copyTextToClipboardSafe,
  savePdfReport,
  saveToCalendar
});
const pastPlannedCard = createPastPlannedCard({
  getEntries: () => entries,
  getAccountKey,
  getTitle: getMobileCompactTitle,
  isHoliday: (iso) => Boolean(getHolidayNameForDate(iso, settings.stateUf || 'SP')),
  formatHours: formatVisibleHHMM,
  confirmRealized: handleConfirmRealized,
  deleteEntry: handleDeleteEntry,
  restoreEntry: restoreDeletedEntry,
  openEdit(id) {
    modals.openEntryModal(entries.find((item) => item.id === id), true);
    document.getElementById('entryDate').focus();
  },
  confirmDialog: modals.confirmDialog,
  showToast,
  onRender: syncHomeMainAction
});

// ==================== CABEÇALHO & FILTROS ====================
function updateHeaderUserInfo() {
  const displayName = settings.userName || currentUser?.user_metadata?.full_name || currentUser?.email || 'Sua conta';
  const ruleLabel = getRuleNameForScreen(settings);
  const mobileRuleEl = document.getElementById('mobileRuleSummary');
  if (mobileRuleEl) {
    mobileRuleEl.textContent = `${/^regra/i.test(ruleLabel) ? '' : 'Regra: '}${ruleLabel} (${settings.stateUf || 'SP'}), ${formatHourWorth((settings.dailyMinutes || 480) / 60)} de trabalho por dia`;
  }

  secondScreens.syncContact();

  const avatarEl = document.getElementById('headerProfileAvatar');
  if (avatarEl) avatarEl.textContent = getUserInitials(displayName, currentUser?.email || '');

  const menuFullName = document.getElementById('userMenuFullName');
  const menuSubInfo = document.getElementById('userMenuSubInfo');
  if (menuFullName) menuFullName.textContent = displayName;
  if (menuSubInfo) menuSubInfo.textContent = currentUser?.email || `${ruleLabel} (${settings.stateUf || 'SP'})`;
  // Sem conta, vale o nome de lá: "Modo Teste" é só o rótulo guardado
  if (isGuestMode && !currentUser) syncGuestModeUI();
}

function populateYearFilterOptions() {
  const yearSelect = document.getElementById('yearFilter');
  const prevValue = yearSelect.value || 'all';
  const yearsSet = new Set([String(new Date().getFullYear())]);
  entries.forEach((e) => {
    if (e.date && e.date.length >= 4) yearsSet.add(e.date.slice(0, 4));
  });
  const sortedYears = Array.from(yearsSet).sort((a, b) => b.localeCompare(a));

  yearSelect.innerHTML = '<option value="all">Todos os anos</option>' +
    sortedYears.map((y) => `<option value="${y}">${y}</option>`).join('');

  yearSelect.value = Array.from(yearSelect.options).some((opt) => opt.value === prevValue)
    ? prevValue
    : 'all';
}

// "consciencia" também encontra "Consciência"
function toSearchText(text) {
  return String(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

// Lançamento novo escondido por um filtro parece que não foi salvo: limpa os filtros
function revealNewEntries(newEntries) {
  const { filtered, hasActiveFilters } = getFilteredEntriesState();
  const visible = new Set(filtered.map((item) => item.id));
  if (!hasActiveFilters || newEntries.every((entry) => visible.has(entry.id))) return false;
  resetAllFilters();
  return true;
}

function getFilteredEntriesState() {
  const { chrono, remainingMap, urgentItems, summary } = computeChronologicalAndFIFO(entries);
  const query = toSearchText(document.getElementById('searchInput').value.trim());
  const yearF = document.getElementById('yearFilter').value;
  const statusF = document.getElementById('statusFilter').value;

  const hasActiveFilters = Boolean(query) || yearF !== 'all' || statusF !== 'all' || quickFilter !== 'all';

  const filtered = chrono.filter((item) => {
    if (yearF !== 'all' && !item.date.startsWith(`${yearF}-`)) return false;
    if (statusF !== 'all' && item.status !== statusF) return false;
    if (quickFilter === 'credits' && item.type !== 'credit') return false;
    if (quickFilter === 'debits' && item.type !== 'debit') return false;
    if (quickFilter === 'planned' && item.status !== 'planned') return false;
    if (quickFilter === 'holidays' && !isHolidayEntry(item)) return false;
    if (quickFilter === 'thismonth') {
      const thisMonth = getLocalDateISO().slice(0, 7);
      if (!item.date.startsWith(thisMonth)) return false;
    }
    if (quickFilter === 'expiring') {
      const rem = remainingMap.get(item.id) ?? 0;
      const badge = getExpiryBadge(item.expiry, rem, getLocalDateISO(), item.minutes);
      if (item.type !== 'credit' || !badge.isAlert) return false;
    }
    if (query) {
      const catLabel = ENTRY_CATEGORIES[item.category]?.label || '';
      const hay = toSearchText(`${item.title} ${item.notes || ''} ${catLabel} ${formatDateBR(item.date)}`);
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  return { chrono, remainingMap, urgentItems, summary, filtered, hasActiveFilters };
}

/** "O que foi", no detalhe. */
function getCategoryName(item) {
  if (isInitialBalanceEntry(item)) return 'Saldo inicial';
  if (isWriteOffEntry(item)) return 'Horas encerradas';
  if (item.category && item.category !== 'manual' && ENTRY_CATEGORIES[item.category]) return ENTRY_CATEGORIES[item.category].label;
  return item.type === 'credit' ? 'Horas ganhas' : 'Folga';
}

function getMobileCompactTitle(item) {
  const raw = String(item.title || '').trim();
  // O título gravado não muda: é por ele que o app reconhece as horas encerradas
  if (isWriteOffEntry(item)) {
    return raw.replace(/^Baixa por vencimento(?:\s+—\s+(?=\S)|$)/i, (part) => (/—/.test(part) ? 'Venceram sem usar: ' : 'Venceram sem usar'))
      .replace(/^Fechamento de ciclo(?:\s+—\s+(?=\S)|$)/i, (part) => (/—/.test(part) ? 'A empresa pagou: ' : 'A empresa pagou'));
  }
  if (item.category === 'holiday') {
    const cleaned = raw.replace(/\s*\((?:plant[ãa]o\/)?feriado\)\s*$/i, '').trim();
    // Lançamento sem nome próprio ("Feriado trabalhado") mostra o feriado daquele dia
    if (/^feriado(\s+trabalhado)?$/i.test(cleaned || raw)) {
      return getHolidayNameForDate(item.date, settings.stateUf || 'SP') || cleaned || raw;
    }
    if (cleaned) return cleaned;
  }
  return raw;
}

// Verde = ganho, rosa = folga tirada, amarelo = marcado para depois
function getEntryAmountClass(item) {
  if (item.status !== 'realized') return 's-marcada';
  return item.type === 'credit' ? 's-ganho' : 's-folga';
}

function formatMonthHeading(isoDate) {
  const [year, month] = String(isoDate).split('-');
  return `${MONTH_NAMES[Number(month) - 1] || month} ${year}`;
}

function getWeekdayShort(isoDate) {
  const [year, month, day] = String(isoDate).split('-').map(Number);
  return WEEKDAY_SHORT[new Date(year, month - 1, day).getDay()] || '';
}

/** "Marcada" ou, na folga já combinada, "Já pedi" / "Aprovada". */
function getPlannedLabel(item) {
  const stage = LEAVE_STAGES[getLeaveStage(item)];
  return stage ? stage.label : 'Marcada';
}

function buildEntryRowHtml(item, remainingMap, todayISO) {
  const isCredit = item.type === 'credit';
  const isRealized = item.status === 'realized';
  const urgentNote = isCredit ? formatUrgentExpiryCardNote(item, remainingMap.get(item.id) ?? item.minutes, todayISO) : null;
  const urgentText = urgentNote && privacyMode ? urgentNote.text.replace(/\d{2,}:\d{2}/g, '••:••') : urgentNote?.text;
  const tags = [
    isRealized ? '' : `<span class="s-tag">${getPlannedLabel(item)}</span>`,
    urgentNote?.isExpired ? '<span class="s-tag is-vencida">Vencida</span>' : '',
    item.isDemo ? '<span class="s-tag is-neutra">Exemplo</span>' : ''
  ].filter(Boolean).join(' ');

  return `
    <button type="button" data-entry-id="${escapeHtml(item.id)}" class="mobile-entry-card s-linha">
      <span class="sr-only">${formatDateBR(item.date)}</span>
      <span aria-hidden="true" class="s-dia"><b>${escapeHtml(item.date.slice(8, 10))}</b><small>${getWeekdayShort(item.date)}</small></span>
      <span class="s-meio">
        <b>${escapeHtml(getMobileCompactTitle(item))}</b>
        ${tags}
        ${urgentNote ? `<small>${escapeHtml(urgentText)}</small>` : ''}
      </span>
      <span class="s-h ${getEntryAmountClass(item)}">${formatVisibleHHMM(item.deltaMinutes, true)}</span>
    </button>`;
}

function buildEntryMonthsHtml(rows, remainingMap, todayISO) {
  const months = [];
  for (const item of rows) {
    const key = item.date.slice(0, 7);
    if (months[months.length - 1]?.key !== key) months.push({ key, items: [] });
    months[months.length - 1].items.push(item);
  }
  return months.map(({ key, items }) => `
    <section aria-label="${escapeHtml(formatMonthHeading(key))}">
      <h3 class="s-grupo">${escapeHtml(formatMonthHeading(key))}</h3>
      <div class="s-cartao s-linhas">${items.map((item) => buildEntryRowHtml(item, remainingMap, todayISO)).join('')}</div>
    </section>`).join('');
}

// Mesma ordem usada no desconto das folgas: o que vence antes sai primeiro
function renderAsideDeadlines(chrono, remainingMap, todayISO) {
  const open = chrono
    .filter((item) => item.type === 'credit' && item.expiry && (remainingMap.get(item.id) || 0) > 0)
    .sort((a, b) => a.expiry.localeCompare(b.expiry))
    .slice(0, 4);
  document.getElementById('asideDeadlines').classList.toggle('hidden', open.length === 0);
  document.getElementById('asideDeadlinesList').innerHTML = open.map((item) => `
      <li>
        <span class="s-meio">
          <b>${escapeHtml(getMobileCompactTitle(item))}</b>
          <small${item.expiry < todayISO ? ' class="s-folga"' : ''}>${item.expiry < todayISO ? 'Venceu' : 'Vence'} em ${formatDateBR(item.expiry)}</small>
        </span>
        <span class="s-h">${formatVisibleHHMM(remainingMap.get(item.id))}</span>
      </li>`).join('');
}

const QUICK_FILTER_NAMES = {
  credits: 'horas ganhas', debits: 'folgas', planned: 'marcadas para depois', holidays: 'feriados', thismonth: 'este mês', expiring: 'horas que vencem logo'
};

/** O que está escolhido em "Buscar e filtrar", para a faixa "Mostrando: ...". */
function describeActiveFilters() {
  const query = document.getElementById('searchInput').value.trim();
  const year = document.getElementById('yearFilter').value;
  const status = document.getElementById('statusFilter').value;
  return [
    QUICK_FILTER_NAMES[quickFilter] || '',
    query ? `“${query}”` : '',
    year === 'all' ? '' : year,
    { realized: 'já aconteceu', planned: 'marcadas' }[status] || ''
  ].filter(Boolean).join(', ');
}

function syncSearchClearBtnUI() {
  const input = document.getElementById('searchInput');
  const btn = document.getElementById('clearSearchBtn');
  if (!input || !btn) return;
  btn.classList.toggle('is-visible', Boolean(input.value));
}

// ==================== RENDERIZAÇÃO PRINCIPAL ====================
function renderAll() {
  populateYearFilterOptions();
  syncSearchClearBtnUI();
  const { chrono, remainingMap, urgentItems, summary, filtered, hasActiveFilters } = getFilteredEntriesState();
  const todayISO = getLocalDateISO();
  renderedDay = todayISO;
  renderedChronoById = new Map(chrono.map((item) => [item.id, item]));
  renderedRemainingMap = remainingMap;
  pushNotices?.scheduleSync();

  renderBalanceCard(summary, chrono.length > 0);
  renderExpiryAlert(summary, urgentItems, chrono, todayISO);
  pastPlannedCard.render();
  renderAsideDeadlines(chrono, remainingMap, todayISO);
  renderEntriesList({ chrono, filtered, remainingMap, hasActiveFilters, todayISO });

  renderConflictBanner();
  extrasPanel?.render();
  firstScreens.render(summary.projectedMinutes);
  secondScreens.render(chrono);
  renderLucideIcons(document.getElementById('tabPanel-extrato'));
}

function renderBalanceCard(summary, hasEntries) {
  const setText = (id, text) => { document.getElementById(id).textContent = text; };
  const show = (id, isShown) => document.getElementById(id).classList.toggle('hidden', !isShown);
  const balance = summary.realizedMinutes;
  const balanceText = formatVisibleHHMM(balance, balance !== 0);

  const balanceEl = document.getElementById('heroRealizedHours');
  balanceEl.className = `s-valor t-subtle-number ${balance > 0 ? 's-ganho' : balance < 0 ? 's-folga' : ''}`;
  setSubtleNumberValue(balanceEl, balanceText, lastRenderedRealizedMinutes, balance);
  lastRenderedRealizedMinutes = balance;
  setText('heroRealizedDays', formatBalanceDays(balance));
  show('heroRealizedDays', hasEntries);
  show('heroEmptyHint', !hasEntries);

  // O que está marcado para depois fica à parte, para que ganhas menos tiradas feche com o saldo
  const plannedCredits = summary.creditsMinutes - summary.realizedCreditsMinutes;
  const plannedDebits = summary.debitsMinutes - summary.realizedDebitsMinutes;
  const hasPlanned = plannedCredits > 0 || plannedDebits > 0;
  const projectedText = formatVisibleHHMM(summary.projectedMinutes, true);
  setText('heroProjectedLabel', plannedCredits > 0 ? 'Contando o que está marcado:' : 'Contando as folgas marcadas:');
  setText('heroProjectedHours', projectedText);
  show('heroProjectedLine', hasPlanned);

  setText('heroCreditsHours', formatVisibleHHMM(summary.realizedCreditsMinutes, true));
  setText('heroDebitsLabel', getDebitsLabel(entries));
  setText('heroDebitsHours', formatVisibleHHMM(-summary.realizedDebitsMinutes, false));
  setText('heroSumHours', balanceText);
  setText('heroPlannedCreditsHours', formatVisibleHHMM(plannedCredits, true));
  show('heroPlannedCreditsRow', plannedCredits > 0);
  setText('heroPlannedDebitsHours', formatVisibleHHMM(-plannedDebits, false));
  show('heroPlannedDebitsRow', plannedDebits > 0);
  setText('heroProjectedSum', projectedText);
  show('heroProjectedRow', hasPlanned);
  show('heroDetails', hasEntries);

  // O mesmo saldo na tela Simular folga
  const secondaryEl = document.getElementById('mobileSecondaryBalanceHours');
  secondaryEl.textContent = formatVisibleHHMM(balance, true);
  secondaryEl.className = `s-h ${balance > 0 ? 's-ganho' : balance < 0 ? 's-folga' : ''}`;
  setText('mobileSecondaryBalanceDays', formatVisibleDays(balance, settings.dailyMinutes));
}

function renderExpiryAlert(summary, urgentItems, chrono, todayISO) {
  const alertSummary = buildExpiryAlertSummary(urgentItems, {
    isFilteredExpiring: quickFilter === 'expiring',
    summaryProjectedMinutes: summary.projectedMinutes,
    openMinutes: summary.openMinutes
  });
  const alertBanner = document.getElementById('expiryAlertBanner');
  alertBanner.className = `s-alerta ${alertSummary ? { expired: 'is-vencida', filtered: 'is-neutra' }[alertSummary.tone] || '' : 'hidden'}`;
  if (alertSummary) {
    alertBanner.setAttribute('aria-pressed', String(quickFilter === 'expiring'));
    document.getElementById('expiryAlertText').textContent = privacyMode
      ? alertSummary.text.replace(/\d{2,}:\d{2}/g, '••:••')
      : alertSummary.text;
    document.getElementById('expiryAlertActionLabel').textContent = alertSummary.actionLabel;
  }
  suggestedLeave = alertSummary
    ? suggestLeaveForUrgentHours(urgentItems, chrono, {
      dailyMinutes: settings.dailyMinutes,
      todayISO,
      isHoliday: (iso) => Boolean(getHolidayNameForDate(iso, settings.stateUf || 'SP'))
    })
    : null;
  document.getElementById('expiryScheduleBtn').classList.toggle('hidden', !suggestedLeave);

  const expiringOption = document.getElementById('pill-expiring');
  expiringOption.classList.toggle('hidden', !alertSummary && quickFilter !== 'expiring');
  expiringOption.textContent = formatExpiringQuickPillLabel(alertSummary);
}

function renderEntriesList({ chrono, filtered, remainingMap, hasActiveFilters, todayISO }) {
  const show = (id, isShown) => document.getElementById(id).classList.toggle('hidden', !isShown);
  const rows = sortAscending ? filtered : [...filtered].reverse();
  const visibleRows = rows.slice(0, entriesVisibleLimit);
  const hiddenCount = rows.length - visibleRows.length;

  // Sem nada anotado não há o que filtrar: só as opções para começar
  const isEmpty = chrono.length === 0;
  show('entriesArea', !isEmpty);
  show('emptyOnboarding', isEmpty);
  show('activeFilters', hasActiveFilters);
  document.getElementById('activeFiltersText').textContent = hasActiveFilters ? `Mostrando: ${describeActiveFilters()}` : '';
  document.getElementById('mobileListCount').textContent = hasActiveFilters ? `(${rows.length} de ${chrono.length})` : `(${rows.length})`;
  document.getElementById('mobileCardsContainer').innerHTML = buildEntryMonthsHtml(visibleRows, remainingMap, todayISO);
  show('emptyFiltered', rows.length === 0);
  show('loadMoreEntriesBtn', hiddenCount > 0);
  document.getElementById('loadMoreEntriesBtn').textContent = `Mostrar mais (faltam ${hiddenCount})`;
  syncHomeMainAction();
}

/** Com um botão cheio no Início (começar ou responder da folga), o "Anotar" da barra fica mais claro. */
function syncHomeMainAction() {
  const hasMainButton = ['emptyOnboarding', 'pastPlannedCard']
    .some((id) => !document.getElementById(id).classList.contains('hidden'));
  document.getElementById('tabPanel-extrato').toggleAttribute('data-principal', hasMainButton);
}

// ==================== DELEGAÇÃO DE AÇÕES NO EXTRATO ====================
async function handleConfirmRealized(id, btn) {
  if (!btn || btn.dataset.busy === '1' || !hasActiveWorkspace()) return;
  const target = entries.find((e) => e.id === id);
  if (!target || target.status === 'realized') return;
  if (target.date > getLocalDateISO()) {
    const proceed = await modals.confirmDialog({
      title: 'Essa data ainda não chegou',
      message: `“${getMobileCompactTitle(target)}” está para ${formatDateBR(target.date)}. Quer confirmar mesmo assim?`,
      confirmText: 'Confirmar mesmo assim',
      cancelText: 'Voltar',
      variant: 'warning'
    });
    if (!proceed) return;
  }

  btn.dataset.busy = '1';
  btn.disabled = true;

  const wanted = upsertOp({ ...target, status: 'realized' }, { mode: 'edit' });
  if (await keepWhileSending([wanted], () => detectOutdatedEntry(target))) {
    delete btn.dataset.busy;
    btn.disabled = false;
    showToast('Esta anotação mudou em outro aparelho. A tela já foi atualizada. Confira antes de confirmar.', { duration: 7000 });
    return;
  }

  const snapshot = [...entries];
  const updated = { ...target, status: 'realized' };
  const confirmedText = `${updated.type === 'credit' ? 'Horas confirmadas' : 'Folga confirmada'}: ${formatEntryHours(updated)}`;
  entries = entries.map((e) => (e.id === id ? updated : e));
  const stored = persistCurrentUserSnapshot();
  const undo = () => {
    revertEntries(snapshot, [id]);
    delete btn.dataset.busy;
    btn.disabled = false;
  };

  if (isGuestMode && !currentUser) {
    if (!stored) return warnNotStored(undo);
    setSyncStatus('local');
    renderAll();
    showToast(confirmedText);
    delete btn.dataset.busy;
    btn.disabled = false;
    return;
  }

  const change = { mode: 'edit', base: target.updatedAt };
  if (shouldQueueChange()) {
    if (!enqueueLocalSync(upsertOp(updated, change))) return warnNotStored(undo);
    dispatchQueuedChange();
    renderAll();
    showToast(queuedChangeMessage(`${confirmedText}. Vai para a sua conta quando a internet voltar.`));
    delete btn.dataset.busy;
    btn.disabled = false;
    return;
  }

  renderAll();
  try {
    const result = await keepWhileSending([upsertOp(updated, { ...change, tried: [updated] })],
      () => cloud.saveEntryChecked(currentUser.id, updated, setSyncStatus, change));
    if (result.status === 'conflict') {
      revertEntries(snapshot, [id]);
      await syncAfterRefusal(id, result.current);
      showToast('Esta anotação mudou em outro aparelho. A tela já foi atualizada. Confira antes de confirmar.', { duration: 7000 });
      return;
    }
    adoptVersions({ [id]: result.version });
    clearSyncedQueueOps((op) => op.kind !== 'settings' && (op.id === updated.id || op.entry?.id === updated.id));
    showToast(confirmedText);
    void flushPendingSyncQueue({ showSyncedToast: false });
  } catch (err) {
    if (isLikelyNetworkError(err)) {
      if (!enqueueLocalSync(upsertOp(updated, { ...change, tried: [updated] }))) return warnNotStored(undo);
      setSyncStatus('offline');
      showToast(`${confirmedText}. Vai para a sua conta quando a internet voltar.`);
    } else {
      revertEntries(snapshot, [id]);
      persistCurrentUserSnapshot();
      renderAll();
      showToast('Não deu para salvar na sua conta. Nada mudou.');
    }
  } finally {
    if (btn) {
      delete btn.dataset.busy;
      btn.disabled = false;
    }
  }
}

async function restoreDeletedEntry(deletedItem) {
  if (!hasActiveWorkspace()) return;
  // Se outro aparelho já o levou para um ciclo encerrado, recriar contaria as horas em dobro
  if (currentUser && isArchivedEntryId(deletedItem.id)) return void showToast(ARCHIVED_ELSEWHERE, { duration: 9000 });
  const change = { mode: 'restore', base: deletedItem.updatedAt };
  let stored = true;
  if (!entries.some((x) => x.id === deletedItem.id)) {
    entries.push(deletedItem);
    stored = persistCurrentUserSnapshot();
  }
  const warnOnlyOnScreen = () => {
    renderAll();
    showToast('Voltou só nesta tela, porque o aparelho está sem espaço. Libere espaço antes de fechar o app.', { duration: 8000 });
  };

  if (isGuestMode && !currentUser) {
    if (!stored) return warnOnlyOnScreen();
    setSyncStatus('local');
    renderAll();
    showToast('Voltou para a lista');
    return;
  }

  if (shouldQueueChange()) {
    // O conteúdo de antes da exclusão identifica o lançamento mesmo sem a versão do banco
    if (!enqueueLocalSync(upsertOp(deletedItem, { ...change, tried: [deletedItem] }))) return warnOnlyOnScreen();
    dispatchQueuedChange();
    renderAll();
    showToast('Voltou para a lista');
    return;
  }

  renderAll();
  try {
    const result = await keepWhileSending([upsertOp(deletedItem, { ...change, tried: [deletedItem] })],
      () => cloud.saveEntryChecked(currentUser.id, deletedItem, setSyncStatus, change));
    if (result.archived) refreshSoon();
    if (result.status === 'conflict') {
      await syncAfterRefusal(deletedItem.id, result.current);
      showToast('Esta anotação mudou em outro aparelho. A tela já foi atualizada.', { duration: 7000 });
      return;
    }
    adoptVersions({ [deletedItem.id]: result.version });
    clearSyncedQueueOps((op) => op.kind !== 'settings' && (op.id === deletedItem.id || op.entry?.id === deletedItem.id));
    showToast('Voltou para a lista');
  } catch (err) {
    if (isLikelyNetworkError(err)) {
      if (!enqueueLocalSync(upsertOp(deletedItem, { ...change, tried: [deletedItem] }))) return warnOnlyOnScreen();
      setSyncStatus('offline');
      showToast('Voltou para a lista');
    } else {
      entries = entries.filter((x) => x.id !== deletedItem.id);
      persistCurrentUserSnapshot();
      renderAll();
      showToast('Não deu para trazer de volta agora');
    }
  }
}

/** "Desfazer" de lançamentos recém-criados: mesma exclusão de sempre, sem perguntar. */
async function undoNewEntries(ids) {
  for (const id of ids) await handleDeleteEntry(id, { ask: false });
  const left = entries.filter((e) => ids.includes(e.id)).length;
  showToast(left ? `Não deu para desfazer ${left} de ${ids.length}. Exclua pela lista.` : 'Desfeito');
}

async function handleDeleteEntry(id, { ask = true } = {}) {
  const item = entries.find((e) => e.id === id);
  if (!item || !hasActiveWorkspace()) return;

  const confirmed = !ask || await modals.confirmDialog({
    title: 'Excluir esta anotação?',
    message: `“${getMobileCompactTitle(item)}”, ${formatDateBR(item.date)}, ${formatVisibleHHMM(item.minutes)}.${currentUser ? ' Fica 90 dias na lixeira.' : ''}`,
    confirmText: 'Excluir',
    cancelText: 'Cancelar',
    variant: 'danger'
  });
  if (!confirmed) return;

  const deletedItem = { ...item };
  const removedText = `“${getMobileCompactTitle(deletedItem)}” saiu da lista`;
  const snapshot = [...entries];
  // Vale a versão que estava na tela quando a pessoa pediu para excluir
  const op = { kind: 'delete', id, base: deletedItem.updatedAt, was: deletedItem };
  entries = entries.filter((e) => e.id !== id);
  const stored = persistCurrentUserSnapshot();
  const undo = () => { revertEntries(snapshot, [id]); };

  const undoToastOpts = {
    actionLabel: 'Desfazer',
    duration: 5500,
    onAction: () => restoreDeletedEntry(deletedItem)
  };

  if (isGuestMode && !currentUser) {
    if (!stored) return warnNotStored(undo);
    setSyncStatus('local');
    renderAll();
    showToast(removedText, undoToastOpts);
    return;
  }

  if (shouldQueueChange()) {
    if (!enqueueLocalSync(op)) return warnNotStored(undo);
    dispatchQueuedChange();
    renderAll();
    showToast(removedText, undoToastOpts);
    return;
  }

  renderAll();
  try {
    const result = await keepWhileSending([{ ...op, maybeSent: true }], () => cloud.deleteEntryChecked(currentUser.id, id, setSyncStatus, op));
    if (result.status === 'conflict') {
      revertEntries(snapshot, [id]);
      await syncAfterRefusal(id, result.current);
      showToast('Esta anotação mudou em outro aparelho e continua na lista. Se ainda quiser, exclua de novo.', { duration: 9000 });
      return;
    }
    clearSyncedQueueOps((o) => o.kind !== 'settings' && (o.id === id || o.entry?.id === id));
    if (result.missing && (await cloud.fetchArchivedEntries(currentUser.id)).has(id)) {
      // Sem "Desfazer": recriar contaria em dobro
      await refreshFromCloud({ force: true });
      showToast('Esta anotação já estava num ciclo encerrado. As horas continuam no ciclo novo.', { duration: 9000 });
      return;
    }
    showToast(removedText, undoToastOpts);
    void flushPendingSyncQueue({ showSyncedToast: false });
  } catch (err) {
    if (isLikelyNetworkError(err)) {
      if (!enqueueLocalSync({ ...op, maybeSent: true })) return warnNotStored(undo);
      setSyncStatus('offline');
      showToast(removedText, undoToastOpts);
    } else {
      revertEntries(snapshot, [id]);
      persistCurrentUserSnapshot();
      renderAll();
      showToast('Não deu para excluir. Continua na lista.');
    }
  }
}

// ==================== EXPORTAÇÃO SOB DEMANDA ====================
// PDF, planilhas e agenda só são carregados no primeiro uso (offline, vêm da cópia do aplicativo)
async function loadExporter() {
  try {
    const exporter = await import('./export.js');
    exporter.setBackupCyclesProvider(() => archivedCycles);
    return exporter;
  } catch {
    throw new Error('Não deu para fazer o arquivo. Confira a internet e tente de novo.');
  }
}

/** Baixa o relatório em PDF; se o gerador não carregar, abre a impressão do aparelho. */
async function savePdfReport(rows, reportSettings, { scopeLabel, globalChrono, remainingMap, doneMessage }) {
  try {
    const exporter = await loadExporter();
    const integrityCode = await exporter.computeIntegrityDigest(rows, reportSettings, scopeLabel);
    const opts = { userEmail: currentUser?.email, scopeLabel, globalChrono, remainingMap, integrityCode };
    if (!(await ensureJsPdf().then(() => true, () => false))) {
      (await loadExportModal()).triggerNativePrint(rows, opts);
      return;
    }
    exporter.exportPDF(rows, reportSettings, opts);
    showToast(doneMessage);
  } catch (err) {
    showToast(err.message || 'Não deu para fazer o PDF. Tente de novo.');
  }
}

/** Salva eventos na agenda. buildEvents recebe o módulo de exportação e devolve a lista. */
async function saveToCalendar(buildEvents, filename, doneMessage = 'Lembrete pronto. Abra o arquivo para pôr na agenda.') {
  try {
    const exporter = await loadExporter();
    const events = buildEvents(exporter);
    exporter.downloadIcsEvents(events, filename);
    showToast(typeof doneMessage === 'function' ? doneMessage(events) : doneMessage);
  } catch (err) {
    showToast(err.message || 'Não há folga marcada nem prazo para pôr na agenda');
  }
}

// O lembrete usa o que resta do crédito, não o total ganho
async function saveEntryToCalendar(entry) {
  await saveToCalendar((exporter) => {
    const events = exporter.buildCalendarEventsFromEntries([entry], renderedRemainingMap, settings);
    if (!events.length) throw new Error('Essas horas já foram usadas ou venceram. Não há data para lembrar.');
    return events;
  }, `saldohoras-${entry.date}.ics`);
}

function closeEntryDetailModal() {
  const modal = document.getElementById('entryDetailModal');
  if (!modal || !isLayerOpen(modal)) return;
  closeAnimatedModal(modal);
  activeDetailEntryId = null;
  modals.restoreLastFocus();
}

function syncDetailStatus(item) {
  const badge = document.getElementById('entryDetailStatusBadge');
  const isRealized = item.status === 'realized';
  badge.textContent = isRealized ? 'Já aconteceu' : getPlannedLabel(item);
  badge.classList.toggle('is-neutra', isRealized);
}

function syncDetailLeaveStage(item) {
  document.getElementById('entryDetailStageBox').classList.toggle('hidden', item.type !== 'debit' || item.status !== 'planned');
  document.querySelectorAll('[data-leave-stage]').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.leaveStage === getLeaveStage(item)));
  });
}

document.getElementById('entryDetailStageBox')?.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-leave-stage]');
  const target = entries.find((item) => item.id === activeDetailEntryId);
  if (!btn || !target || btn.dataset.leaveStage === getLeaveStage(target)) return;
  const group = [...document.querySelectorAll('[data-leave-stage]')];
  group.forEach((item) => { item.disabled = true; });
  try {
    await modalContext.saveEntry({ ...target, leaveStage: btn.dataset.leaveStage });
  } finally {
    group.forEach((item) => { item.disabled = false; });
  }
  // Recusado por outro aparelho ou excluído: mostra o que ficou valendo
  const current = entries.find((item) => item.id === target.id);
  if (activeDetailEntryId !== target.id) return;
  if (!current) return closeEntryDetailModal();
  syncDetailLeaveStage(current);
  syncDetailStatus(current);
  btn.focus();
});

function openEntryDetailModal(item) {
  const modal = document.getElementById('entryDetailModal');
  if (!modal || !item) return;

  modals.captureLastFocus();
  activeDetailEntryId = item.id;

  const isCredit = item.type === 'credit';
  const isRealized = item.status === 'realized';
  const todayISO = getLocalDateISO();
  const deltaMins = item.deltaMinutes ?? (isCredit ? item.minutes : -item.minutes);
  const categoryName = getCategoryName(item);
  const remMins = renderedRemainingMap.get(item.id) ?? item.minutes;

  const title = getMobileCompactTitle(item) || 'Anotação';
  document.getElementById('entryDetailTitle').textContent = title;
  syncDetailStatus(item);

  document.getElementById('entryDetailTypeLabel').textContent = isCredit ? 'Horas ganhas' : (isWriteOffEntry(item) ? 'Horas encerradas' : 'Folga');
  const deltaEl = document.getElementById('entryDetailDelta');
  deltaEl.textContent = formatVisibleHHMM(deltaMins, true);
  deltaEl.className = `s-h s-valor ${isCredit ? 's-ganho' : 's-folga'}`;

  document.getElementById('entryDetailRunning').textContent = formatVisibleHHMM(item.runningMinutes ?? 0, true);
  document.getElementById('entryDetailDate').textContent = `${getWeekdayShortBR(item.date).toLowerCase()}, ${formatDateBR(item.date)}`;
  document.getElementById('entryDetailCategory').textContent = categoryName;
  document.getElementById('entryDetailCategoryRow').classList.toggle('hidden', title === categoryName);

  const calcTextEl = document.getElementById('entryDetailCalcText');
  const calcRowEl = document.getElementById('entryDetailCalcRow');
  calcRowEl.classList.toggle('hidden', !isCredit);
  if (isCredit) {
    const worked = Number(item.workedMinutes) > 0 ? Number(item.workedMinutes) : Number(item.minutes);
    const mult = Number(item.multiplier || 1);
    calcTextEl.textContent = `Trabalhou ${formatVisibleHHMM(worked)}. 1 hora vale ${formatHourWorth(mult)}.`;
  }

  const expiryRow = document.getElementById('entryDetailExpiryRow');
  const expiryText = document.getElementById('entryDetailExpiryText');
  const showExpiry = isCredit && Boolean(item.expiry);
  const expInfo = showExpiry ? getExpiryBadge(item.expiry, remMins, todayISO, item.minutes) : null;
  expiryRow.classList.toggle('hidden', !showExpiry);
  if (showExpiry && expInfo) {
    expiryText.textContent = privacyMode
      ? `${formatDateBR(item.expiry)} (${expInfo.isExpired ? 'já venceram' : 'dentro do prazo'})`
      : expInfo.label;
  }

  const notesRow = document.getElementById('entryDetailNotesRow');
  const notesText = document.getElementById('entryDetailNotesText');
  const hasNotes = Boolean(item.notes && String(item.notes).trim());
  notesRow.classList.toggle('hidden', !hasNotes);
  notesText.textContent = hasNotes ? item.notes : '';

  syncDetailLeaveStage(item);

  const plannedBox = document.getElementById('entryDetailPlannedActions');
  plannedBox.classList.toggle('hidden', isRealized);
  document.getElementById('entryDetailConfirmBtn').textContent = isCredit ? 'Já fiz' : 'Já tirei';

  const canWriteOff = Boolean(isCredit && remMins > 0 && (expInfo?.isExpired || expInfo?.isAlert));
  const writeOffBtn = document.getElementById('entryDetailWriteOffBtn');
  if (writeOffBtn) {
    writeOffBtn.classList.toggle('hidden', !canWriteOff);
  }

  openAnimatedModal(modal);
  renderLucideIcons(modal);
}

document.getElementById('mobileCardsContainer').addEventListener('click', (e) => {
  const cardBtn = e.target.closest('.mobile-entry-card');
  if (!cardBtn) return;
  const entryId = cardBtn.dataset.entryId;
  const item = renderedChronoById.get(entryId) || entries.find((x) => x.id === entryId);
  if (item) openEntryDetailModal(item);
});

document.getElementById('entryDetailModal')?.addEventListener('click', (e) => {
  if (e.target.id === 'entryDetailModal') closeEntryDetailModal();
});
document.getElementById('closeEntryDetailBtn')?.addEventListener('click', closeEntryDetailModal);

document.getElementById('entryDetailConfirmBtn')?.addEventListener('click', async (e) => {
  const id = activeDetailEntryId;
  if (!id) return;
  const btn = e.currentTarget;
  closeEntryDetailModal();
  await handleConfirmRealized(id, btn);
});

document.getElementById('entryDetailIcsBtn')?.addEventListener('click', () => {
  const target = entries.find((item) => item.id === activeDetailEntryId);
  if (!target) return;
  saveEntryToCalendar(target);
});

document.getElementById('entryDetailEditBtn')?.addEventListener('click', () => {
  const target = entries.find((item) => item.id === activeDetailEntryId);
  if (!target) return;
  closeEntryDetailModal();
  modals.openEntryModal(target, true);
});

document.getElementById('entryDetailDeleteBtn')?.addEventListener('click', () => {
  const id = activeDetailEntryId;
  if (!id) return;
  closeEntryDetailModal();
  handleDeleteEntry(id);
});

document.getElementById('entryDetailWriteOffBtn')?.addEventListener('click', () => {
  const target = entries.find((item) => item.id === activeDetailEntryId);
  if (!target) return;
  const rem = renderedRemainingMap.get(target.id) ?? target.minutes;
  closeEntryDetailModal();
  modals.openWriteOffModal(target, rem);
});

// ==================== FILTROS, ABAS & ATALHOS ====================
function applyQuickFilter(filterName) {
  quickFilter = filterName;
  entriesVisibleLimit = ENTRIES_PAGE_SIZE;
  // "Marcadas para depois" já diz a situação
  if (filterName === 'planned') document.getElementById('statusFilter').value = 'all';
  document.querySelectorAll('[data-quick-filter]').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.quickFilter === filterName));
  });
  renderAll();
}

function setFilterPanelOpen(isOpen) {
  document.getElementById('mobileSearchRow').classList.toggle('is-open', isOpen);
  document.getElementById('filterPanel').classList.toggle('hidden', !isOpen);
  document.getElementById('mobileFilterToggleBtn').setAttribute('aria-expanded', String(isOpen));
}

function resetAllFilters() {
  clearTimeout(searchDebounceTimer);
  document.getElementById('searchInput').value = '';
  document.getElementById('yearFilter').value = 'all';
  document.getElementById('statusFilter').value = 'all';
  setFilterPanelOpen(false);
  applyQuickFilter('all');
}

document.querySelectorAll('[data-quick-filter]').forEach((btn) => {
  btn.addEventListener('click', () => applyQuickFilter(btn.dataset.quickFilter));
});
document.getElementById('expiryScheduleBtn')?.addEventListener('click', () => {
  if (!suggestedLeave) return;
  const { date, minutes } = suggestedLeave;
  modals.openEntryModal({
    type: 'debit', category: 'time_off', date, minutes, status: date > getLocalDateISO() ? 'planned' : 'realized'
  }, false, { source: 'expiring' });
});
document.getElementById('expiryAlertBanner')?.addEventListener('click', () => {
  if (quickFilter === 'expiring') return void applyQuickFilter('all');
  applyQuickFilter('expiring');
  document.getElementById('entriesArea').scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
  return undefined;
});
document.getElementById('clearFiltersBtn').addEventListener('click', resetAllFilters);
document.getElementById('emptyClearFiltersBtn')?.addEventListener('click', resetAllFilters);
document.getElementById('onboardingNewEntryBtn')?.addEventListener('click', () => modals.openEntryIntentModal());
document.getElementById('mobilePrivacyToggleBtn')?.addEventListener('click', togglePrivacyMode);
document.getElementById('openInitialBalanceBtn')?.addEventListener('click', openInitialBalance);
document.getElementById('emptySetInitialBalanceBtn')?.addEventListener('click', openInitialBalance);

document.getElementById('searchInput').addEventListener('input', () => {
  syncSearchClearBtnUI();
  clearTimeout(searchDebounceTimer);
  searchDebounceTimer = setTimeout(() => {
    entriesVisibleLimit = ENTRIES_PAGE_SIZE;
    renderAll();
  }, 180);
});
document.getElementById('clearSearchBtn')?.addEventListener('click', () => {
  const input = document.getElementById('searchInput');
  if (!input) return;
  clearTimeout(searchDebounceTimer);
  input.value = '';
  syncSearchClearBtnUI();
  entriesVisibleLimit = ENTRIES_PAGE_SIZE;
  renderAll();
  input.focus();
});
document.getElementById('loadMoreEntriesBtn')?.addEventListener('click', () => {
  entriesVisibleLimit += ENTRIES_PAGE_SIZE;
  renderAll();
});
document.getElementById('yearFilter').addEventListener('change', () => {
  entriesVisibleLimit = ENTRIES_PAGE_SIZE;
  renderAll();
});
document.getElementById('statusFilter').addEventListener('change', () => {
  entriesVisibleLimit = ENTRIES_PAGE_SIZE;
  if (quickFilter === 'planned') applyQuickFilter('all');
  else renderAll();
});
document.getElementById('sortOrderSelect').addEventListener('change', (e) => {
  sortAscending = e.target.value === 'asc';
  entriesVisibleLimit = ENTRIES_PAGE_SIZE;
  renderAll();
});

document.getElementById('heroRuleEditBtn')?.addEventListener('click', () => openScreen('settingsModal'));
document.getElementById('mobileFilterToggleBtn').addEventListener('click', (e) => {
  const isOpen = e.currentTarget.getAttribute('aria-expanded') !== 'true';
  setFilterPanelOpen(isOpen);
  if (isOpen && window.innerWidth < 768) document.getElementById('searchInput').focus();
});

// Botões de abertura de modais
document.getElementById('openNewEntryBtn').addEventListener('click', () => modals.openEntryIntentModal());
document.getElementById('mobileNavNewEntryBtn')?.addEventListener('click', () => modals.openEntryIntentModal());

// Conferência com a empresa e meta de folga
extrasPanel = createExtrasPanel({
  getState: () => ({
    entries, settings, privacyMode, cycles: archivedCycles, owner: currentUser?.id || (isGuestMode ? 'guest' : '')
  }),
  save: (key, value) => persistSettings({ ...settings, extras: putExtra(settings.extras, key, value) }, { silentToast: true }),
  openEntry(id) {
    const item = renderedChronoById.get(id);
    if (item) openEntryDetailModal(item);
  },
  scheduleGoal: firstScreens.scheduleGoal,
  showGoal: firstScreens.showGoal,
  showToast,
  confirmDialog: (options) => modals.confirmDialog(options),
  copyText: (text) => copyTextToClipboardSafe(text)
});

// Exportações, Menu da Conta & Backup JSON
function settingsFromBackup(saved) {
  if (!saved || typeof saved !== 'object') return settings;
  const nextDaily = saved.dailyMinutes || Math.round((Number(saved.dailyHours) || 8) * 60);
  const text = (value, fallback) => (typeof value === 'string' ? value : fallback);
  return {
    ...settings,
    userName: getOwnerName({ userName: text(saved.userName, '') }) || settings.userName,
    dailyMinutes: nextDaily > 0 ? nextDaily : settings.dailyMinutes,
    expiryDays: Number(saved.expiryDays) || settings.expiryDays,
    managerEmail: text(saved.managerEmail, settings.managerEmail),
    managerPhone: text(saved.managerPhone, settings.managerPhone),
    unionMode: saved.unionMode || settings.unionMode,
    unionCode: saved.unionCode || settings.unionCode,
    companySector: saved.companySector || settings.companySector,
    overtimeMultiplier: Number(saved.overtimeMultiplier) || settings.overtimeMultiplier,
    holidayMultiplier: Number(saved.holidayMultiplier) || settings.holidayMultiplier,
    stateUf: saved.stateUf || settings.stateUf,
    // O arquivo não desfaz uma conferência ou meta mais nova, nem apaga a meta daqui
    extras: newestExtras(settings.extras, { ...saved.extras, ...(saved.extras?.meta?.dias ? {} : { meta: null }) })
  };
}

function describeExtras(next, current) {
  const changed = (key) => next[key] && next[key].em !== current?.[key]?.em;
  return [changed('meta') ? 'meta de folga' : '', changed('conferencia') ? 'última comparação com a empresa' : ''].filter(Boolean).join(' e ');
}

const CLOSED_ELSEWHERE = 'Nada foi restaurado. Esta cópia tem um ciclo encerrado com horas que já estão aqui, e elas contariam duas vezes. Se faltar algo, anote à mão.';

async function importBackup(parsed) {
  const isDemo = (raw) => Boolean(raw?.isDemo);
  const rawEntries = Array.isArray(parsed.entries) ? parsed.entries.filter((raw) => !isDemo(raw)) : parsed.entries;
  const demoCount = Array.isArray(parsed.entries) ? parsed.entries.length - rawEntries.length : 0;
  const { validEntries, skippedCount } = validateAndNormalizeImportedEntries(rawEntries);
  const savedCycles = cloud.normalizeImportedCycles(parsed.archivedCycles);
  if (validEntries.length === 0 && savedCycles.length === 0) {
    showToast(demoCount ? 'Esta cópia só tem o exemplo.' : 'Não há nada para restaurar neste arquivo.');
    return;
  }

  // Compara com o que está na nuvem agora, não com uma tela que pode estar atrasada
  if (currentUser) await refreshFromCloud({ force: true });
  const nextSettings = settingsFromBackup(parsed.settings);
  const rulesKey = (value) => JSON.stringify(buildParamsPayload(value, ''));
  const changesRules = rulesKey(nextSettings) !== rulesKey(settings);
  const changesExtras = !sameExtras(nextSettings.extras, settings.extras);
  const changesSettings = changesRules || changesExtras;
  const knownCycles = new Set(archivedCycles.map((c) => c.id));
  const newCycles = savedCycles.filter((c) => !knownCycles.has(c.id));
  // Arquivo feito depois de encerrar um ciclo que aqui segue aberto: esses lançamentos já estão nele
  const { relation, ids: closedInFile } = cloud.compareClosedCycles(newCycles, validEntries, entries, archivedCycles, currentUser?.id);
  const staying = entries.filter((entry) => !closedInFile.has(entry.id));
  const closedCount = entries.length - staying.length;
  if (relation === 'mixed' || (relation === 'same' && currentUser)) {
    showToast(CLOSED_ELSEWHERE, { duration: 9000 });
    return;
  }

  const { incoming, archivedCount } = cloud.selectBackupEntries(validEntries, staying, archivedCycles, currentUser?.id);
  const alreadyHere = validEntries.length - incoming.length - archivedCount;

  if (!incoming.length && !changesSettings && !newCycles.length) {
    showToast('Tudo desta cópia já está aqui');
    return;
  }

  const notes = [
    alreadyHere > 0 ? `Já estão aqui e ficam como estão: ${alreadyHere}.` : '',
    archivedCount > 0 ? `Já estão num ciclo encerrado e não contam de novo: ${archivedCount}.` : '',
    closedCount > 0 ? `Passam para um ciclo encerrado: ${closedCount}.` : '',
    demoCount > 0 ? `Do exemplo, ficam de fora: ${demoCount}.` : '',
    skippedCount > 0 ? `Com erro, ficam de fora: ${skippedCount}.` : '',
    newCycles.length ? `Ciclos encerrados que voltam: ${newCycles.length}.` : '',
    changesRules ? 'A sua regra e o contato passam a ser os da cópia.' : '',
    changesExtras ? `Também volta: ${describeExtras(nextSettings.extras, settings.extras)}.` : ''
  ].filter(Boolean).join(' ');
  const ok = await modals.confirmDialog({
    title: 'Restaurar esta cópia?',
    message: `${incoming.length === 1 ? 'Entra 1 anotação' : `Entram ${incoming.length} anotações`}. ${notes}`.trim(),
    confirmText: 'Restaurar',
    cancelText: 'Cancelar',
    variant: 'primary'
  });
  if (!ok) return;

  const prevSettings = { ...settings };
  const prevEntries = [...entries];
  const prevCycles = [...archivedCycles];
  const cyclesKey = currentUser?.id || 'guest';
  const undo = () => {
    settings = prevSettings;
    entries = prevEntries;
    archivedCycles = prevCycles;
    saveArchivedCycles(cyclesKey, prevCycles);
  };
  settings = nextSettings;
  // Lista de agora, não a de antes da pergunta: o que chegou enquanto a janela estava aberta fica como está
  const here = new Set(entries.map((entry) => entry.id));
  const applied = incoming
    .filter((entry) => !here.has(entry.id))
    .map(({ updatedAt: _fileVersion, ...entry }) => entry);
  entries = [...entries.filter((entry) => !closedInFile.has(entry.id)), ...applied];
  let stored = true;
  if (newCycles.length) {
    archivedCycles = mergeArchivedCycles(newCycles, archivedCycles);
    stored = saveArchivedCycles(cyclesKey, archivedCycles);
  }
  stored = persistCurrentUserSnapshot() && stored;

  const countLabel = incoming.length ? `${incoming.length} ${incoming.length === 1 ? 'anotação' : 'anotações'}` : 'regra e ciclos';
  const finish = (message) => {
    updateHeaderUserInfo();
    void exportModalLoading?.then((modal) => modal.closeExportModal());
    renderAll();
    showToast(message);
  };
  const enqueueImport = () => enqueueLocalSync(
    ...(changesSettings ? [{ kind: 'settings', settings }] : []),
    ...(newCycles.length ? [{ kind: 'cycles', cycles: archivedCycles }] : []),
    ...applied.map((entry) => upsertOp(entry, { mode: 'create' }))
  );

  if (isGuestMode && !currentUser) {
    if (!stored) return void warnNotStored(undo);
    setSyncStatus('local');
    finish(`Cópia restaurada (${countLabel})`);
    return;
  }

  if (shouldQueueChange()) {
    if (!enqueueImport()) return void warnNotStored(undo);
    dispatchQueuedChange();
    finish(`Cópia restaurada (${countLabel})`);
    return;
  }

  let entriesSaved = false;
  try {
    // Garante que a linha da conta existe antes de gravar os ciclos nela
    if (newCycles.length && !entries.length) await saveSettingsToCloud(currentUser.id, settings, setSyncStatus);
    // Lançamentos primeiro: se a nuvem recusar, as regras atuais continuam como estavam
    // Só insere: um lançamento que outro aparelho acabou de gravar não é substituído pelo do arquivo
    adoptVersions(await upsertEntriesBatchToCloud(currentUser.id, applied, setSyncStatus, { insertOnly: true }));
    entriesSaved = true;
    if (changesSettings) {
      await saveSettingsToCloud(currentUser.id, settings, setSyncStatus);
      clearSyncedQueueOps((op) => op.kind === 'settings');
    }
    if (newCycles.length) await saveArchivedCyclesToCloud(currentUser.id, archivedCycles, setSyncStatus);
    finish(`Cópia restaurada (${countLabel})`);
    void refreshFromCloud({ force: true });
  } catch (err) {
    if (isLikelyNetworkError(err)) {
      if (!enqueueImport()) return void warnNotStored(undo);
      setSyncStatus('offline');
      finish(`Cópia restaurada neste aparelho (${countLabel}). Vai para a sua conta quando a internet voltar.`);
      return;
    }
    if (!entriesSaved) undo();
    else {
      settings = prevSettings;
      // Os ciclos já estão no aparelho: ficam na fila para a nuvem
      if (newCycles.length) enqueueLocalSync({ kind: 'cycles', cycles: archivedCycles });
    }
    persistCurrentUserSnapshot();
    updateHeaderUserInfo();
    renderAll();
    showToast(entriesSaved
      ? 'As anotações voltaram, mas a regra da cópia não foi salva.'
      : 'Não deu para restaurar. Nada mudou.');
  }
}

function handleJsonImportChange(event) {
  const file = event.target.files?.[0];
  if (!file || !hasActiveWorkspace()) return;

  const reader = new FileReader();
  reader.onload = async (e) => {
    try {
      await importBackup(JSON.parse(e.target.result));
    } catch {
      showToast('Este arquivo não é uma cópia do SaldoHoras. Escolha o que você salvou aqui no app.');
    } finally {
      event.target.value = '';
    }
  };
  reader.readAsText(file);
}

let exportModalLoading = null;

function loadExportModal() {
  exportModalLoading ||= Promise.all([import('./export-modal.js'), loadExporter()])
    .then(([module]) => module.createExportModalManager(exportModalContext))
    .catch((err) => {
      exportModalLoading = null;
      throw err;
    });
  return exportModalLoading;
}

async function openExportModal() {
  try {
    (await loadExportModal()).openExportModal();
  } catch {
    showToast('Não deu para abrir esta tela. Confira a internet e tente de novo.');
  }
}

const exportModalContext = {
  getExportContext: getFilteredEntriesState,
  getSettings: () => settings,
  getEntries: () => entries,
  getUserEmail: () => currentUser?.email || '',
  onImportJsonEvent: handleJsonImportChange,
  showToast,
  registerExternalModal: modals.registerExternalModal,
  captureLastFocus: modals.captureLastFocus,
  restoreLastFocus: modals.restoreLastFocus
};

setScreenOpener('exportModal', openExportModal);
modals.registerExternalModal('entryDetailModal', closeEntryDetailModal);
document.getElementById('commOpenExportBtn')?.addEventListener('click', openExportModal);

// Atalhos de teclado globais
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    modals.handleEscapeKey();
    return;
  }

  if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
    const activeEl = document.activeElement;
    const tag = activeEl?.tagName;
    if (tag === 'TEXTAREA' || tag === 'BUTTON' || tag === 'A' || activeEl?.isContentEditable) {
      return;
    }

    // Sub-painel "Calcular pelo ponto": Enter aplica duração em vez de enviar o formulário antes da hora
    const punchPanel = document.getElementById('punchCalcPanel');
    if (punchPanel && !punchPanel.classList.contains('hidden') && punchPanel.contains(activeEl)) {
      e.preventDefault();
      document.getElementById('applyPunchCalcBtn')?.click();
      return;
    }

    // Modal Saldo Inicial: Enter avança ou conclui a configuração inicial
    const initModal = document.getElementById('initialSetupModal');
    if (isLayerOpen(initModal) && initModal.contains(activeEl) && (tag === 'INPUT' || tag === 'SELECT')) {
      e.preventDefault();
      const step1Box = document.getElementById('initStep1Box');
      if (step1Box && !step1Box.classList.contains('hidden')) {
        document.getElementById('initNextToStep2Btn')?.click();
      } else {
        document.getElementById('saveInitialSetupBtn')?.click();
      }
      return;
    }
    return;
  }

  if (!hasActiveWorkspace()) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (modals.hasOpenWindow()) return;
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName) || document.activeElement?.isContentEditable) return;

  const key = e.key.toLowerCase();
  if (key === 'n') {
    e.preventDefault();
    modals.openEntryIntentModal();
  } else if (key === 'e') {
    e.preventDefault();
    void openExportModal();
  } else if (key === 'f') {
    e.preventDefault();
    void openScreen('holidaysModal');
  } else if (key === 'p') {
    e.preventDefault();
    profile.openProfileModal('perfil');
  } else if (key === 's') {
    e.preventDefault();
    openScreen('settingsModal');
  } else if (e.key === '?' || (e.shiftKey && e.key === '?')) {
    e.preventDefault();
    modals.openShortcutsModal();
  } else if (e.key === '/') {
    e.preventDefault();
    goToScreen(HOME);
    document.getElementById('mobileSearchRow').classList.add('is-open');
    document.getElementById('searchInput').focus();
  }
});

initScreens({ closeLayer: modals.closeLayer, registerLayer: modals.registerExternalModal });
initBackButtonClosesLayers();
initKeyboardRoom();
// O Safari do iPhone só mostra o botão apertado se a página escutar o toque
document.addEventListener('touchstart', () => {}, { passive: true });

// ==================== AUTENTICAÇÃO, PERFIL & INICIALIZAÇÃO ====================
let authController = null;

const profile = createProfileManager({
  loadExporter,
  getUser: () => currentUser,
  setUser(user) {
    currentUser = user;
    updateHeaderUserInfo();
  },
  getSettings: () => settings,
  getEntries: () => entries,
  saveSettings: persistSettings,
  openSettingsModal: () => openScreen('settingsModal'),
  confirmDialog: (opts) => modals.confirmDialog(opts),
  showToast,
  onLogout: (scope) => authController?.performLogout(scope),
  registerExternalModal: modals.registerExternalModal,
  captureLastFocus: modals.captureLastFocus,
  restoreLastFocus: modals.restoreLastFocus
});

setScreenOpener('profileModal', () => profile.openProfileModal('perfil'));
modals.registerExternalModal('twoStepModal', cancelSecondStep);

// ==================== PAINEL DE QUEM ADMINISTRA ====================
// O item só entra no menu quando o banco confirma que a conta é de administrador,
// e o arquivo do painel só é baixado quando ele é aberto.
let adminPanel = null;

function closeAdminPanel() {
  if (adminPanel) adminPanel.closePanel();
  else closeAnimatedModal(document.getElementById('adminPanelModal'));
}
modals.registerExternalModal('adminPanelModal', closeAdminPanel);
document.getElementById('closeAdminPanelBtn')?.addEventListener('click', closeAdminPanel);
document.getElementById('adminPanelModal')?.addEventListener('click', (e) => {
  if (e.target.id === 'adminPanelModal') closeAdminPanel();
});

async function openAdminPanel() {
  try {
    adminPanel ||= await import(`../painel/painel.js?v=${APP_VERSION}`);
    if (document.getElementById('openAdminPanelBtn')) adminPanel.openPanel({ showToast, confirmDialog: modals.confirmDialog });
  } catch {
    showToast('O painel precisa de internet. Tente de novo.');
  }
}

function removeAdminMenuItem() {
  document.getElementById('openAdminPanelBtn')?.remove();
}

async function syncAdminMenuItem(userId) {
  const { data, error } = await cloud.supabaseClient.rpc('bh_sou_admin');
  // Trocou de conta enquanto perguntava: a resposta é de outra pessoa
  if (error || data !== true || currentUser?.id !== userId || document.getElementById('openAdminPanelBtn')) return;
  const item = document.createElement('button');
  item.type = 'button';
  item.id = 'openAdminPanelBtn';
  item.className = 's-linha';
  item.innerHTML = '<i data-lucide="chart-no-axes-column" class="s-ic"></i><span class="s-meio"><b>Painel</b><small>Só você vê esta linha</small></span><i data-lucide="chevron-right" class="s-ic"></i>';
  item.addEventListener('click', openAdminPanel);
  document.getElementById('maisAjustes').append(item);
  renderLucideIcons(item);
}

watchErrors(() => currentUser?.id);

// ==================== CICLOS E HISTÓRICO ====================
function renderCyclesModal() {
  const { chrono, summary } = computeChronologicalAndFIFO(entries);
  const firstDate = chrono.length > 0 ? chrono[0].date : getLocalDateISO();
  const ruleText = document.getElementById('currentCycleRuleText');
  const periodText = document.getElementById('currentCyclePeriodText');
  const balText = document.getElementById('currentCycleBalanceText');
  if (ruleText) ruleText.textContent = `${getRuleNameForScreen(settings)} (${settings.stateUf || 'SP'})`;
  if (periodText) periodText.textContent = chrono.length > 0
    ? `Desde ${formatDateBR(firstDate)}, ${chrono.length} ${chrono.length === 1 ? 'anotação' : 'anotações'}`
    : 'Nada anotado neste ciclo';
  if (balText) {
    balText.textContent = formatVisibleHHMM(summary.realizedMinutes, true);
    balText.className = summary.realizedMinutes < 0
      ? 'font-mono text-base font-extrabold tabular-nums text-rose-600 dark:text-rose-400 shrink-0'
      : 'font-mono text-base font-extrabold tabular-nums text-emerald-700 dark:text-emerald-400 shrink-0';
  }
  const plannedEl = document.getElementById('currentCyclePlannedText');
  if (plannedEl) {
    const hasPlanned = summary.projectedMinutes !== summary.realizedMinutes;
    plannedEl.textContent = hasPlanned
      ? `Contando o que está marcado: ${formatVisibleHHMM(summary.projectedMinutes, true)}`
      : '';
    plannedEl.classList.toggle('hidden', !hasPlanned);
  }

  const listEl = document.getElementById('archivedCyclesList');
  if (listEl) {
    if (archivedCycles.length === 0) {
      listEl.innerHTML = '<div class="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 text-center text-xs text-slate-500 dark:text-slate-400">Nenhum ciclo encerrado.</div>';
    } else {
      listEl.innerHTML = archivedCycles.map((c) => {
        const bal = Number(c.finalBalanceMinutes) || 0;
        const balCls = bal < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400';
        return `
          <button type="button" data-cycle-id="${escapeHtml(c.id)}" class="cycle-history-item w-full min-h-[56px] p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/70 flex items-center justify-between gap-3 text-left transition">
            <div class="min-w-0 flex-1">
              <p class="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">${escapeHtml(c.name)}</p>
              <p class="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">${c.ruleSummary ? `${escapeHtml(cycleRuleName(c))}, e` : 'E'}ncerrado em ${formatDateBR(c.closedAt)}</p>
            </div>
            <div class="shrink-0 text-right">
              <span class="font-mono text-xs sm:text-sm font-extrabold tabular-nums ${balCls}">${formatVisibleHHMM(bal, true)}</span>
              <span class="block text-[11px] text-slate-400">${Number(c.entriesCount) || 0} ${Number(c.entriesCount) === 1 ? 'anotação' : 'anotações'}</span>
            </div>
          </button>
        `;
      }).join('');
    }
  }
}

function openCyclesModal() {
  const modal = document.getElementById('cyclesModal');
  if (!modal) return;
  modals.captureLastFocus();
  document.getElementById('newCycleWizard')?.classList.add('hidden');
  renderCyclesModal();
  openAnimatedModal(modal);
  renderLucideIcons(modal);
}

function closeCyclesModal() {
  const modal = document.getElementById('cyclesModal');
  if (!modal || !isLayerOpen(modal)) return;
  closeAnimatedModal(modal);
  modals.restoreLastFocus();
}

function openCycleDetailModal(cycle) {
  const modal = document.getElementById('cycleDetailModal');
  if (!modal || !cycle) return;
  activeDetailCycle = cycle;
  modals.captureLastFocus();
  document.getElementById('cycleDetailTitle').textContent = cycle.name || 'Ciclo encerrado';
  document.getElementById('cycleDetailSubtitle').textContent = `${cycle.ruleSummary ? `${cycleRuleName(cycle)}, de` : 'De'} ${formatDateBR(cycle.startedAt)} até ${formatDateBR(cycle.closedAt)}`;
  const bal = Number(cycle.finalBalanceMinutes) || 0;
  const balEl = document.getElementById('cycleDetailBalance');
  balEl.textContent = formatVisibleHHMM(bal, true);
  balEl.className = bal < 0
    ? 'font-mono text-lg font-extrabold tabular-nums text-rose-600 dark:text-rose-400'
    : 'font-mono text-lg font-extrabold tabular-nums text-emerald-600 dark:text-emerald-400';
  const cycleCount = cycle.entriesCount || cycle.entries?.length || 0;
  document.getElementById('cycleDetailCount').textContent = `${cycleCount} ${cycleCount === 1 ? 'anotação' : 'anotações'}`;

  const listEl = document.getElementById('cycleDetailEntriesList');
  if (listEl) {
    const rows = Array.isArray(cycle.entries) ? cycle.entries : [];
    if (!rows.length) {
      listEl.innerHTML = '<div class="p-6 text-center text-xs text-slate-500 dark:text-slate-400">Nada anotado neste ciclo.</div>';
    } else {
      listEl.innerHTML = rows.map((item) => {
        const isCredit = item.type === 'credit';
        const delta = isCredit ? Number(item.minutes) : -Number(item.minutes);
        return `
          <div class="px-3.5 py-2.5 flex items-center justify-between gap-3">
            <div class="min-w-0 flex-1">
              <p class="text-xs font-semibold text-slate-900 dark:text-white truncate">${escapeHtml(getMobileCompactTitle(item))}</p>
              <p class="text-xs font-mono text-slate-500 dark:text-slate-400">${formatDateBR(item.date)}</p>
            </div>
            <span class="font-mono text-xs font-bold tabular-nums shrink-0 ${isCredit ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}">${formatVisibleHHMM(delta, true)}</span>
          </div>
        `;
      }).join('');
    }
  }
  openAnimatedModal(modal);
  renderLucideIcons(modal);
}

function closeCycleDetailModal() {
  const modal = document.getElementById('cycleDetailModal');
  if (!modal || !isLayerOpen(modal)) return;
  closeAnimatedModal(modal);
  activeDetailCycle = null;
  modals.restoreLastFocus();
}

let rolloverBusy = false;

async function handleExecuteCycleRollover(mode) {
  if (!hasActiveWorkspace() || rolloverBusy) return;
  rolloverBusy = true;
  try {
    await runCycleRollover(mode);
  } finally {
    rolloverBusy = false;
  }
}

async function runCycleRollover(mode) {
  const activeStorageKey = currentUser?.id || 'guest';
  const { summary } = computeChronologicalAndFIFO(entries);
  const rawName = document.getElementById('newCycleNameInput')?.value.trim() || '';
  const actionTitle = mode === 'carry' ? 'Continuar com minhas horas?' : 'Começar do zero?';
  const plannedCount = entries.filter((e) => e.status === 'planned').length;
  const afterProjected = mode === 'carry' ? summary.projectedMinutes : summary.projectedMinutes - summary.realizedMinutes;
  const plannedNote = plannedCount
    ? ` O que está marcado para depois passa para o ciclo novo (${plannedCount}). Contando isso, o saldo fica em ${formatHHMM(afterProjected, true)}.`
    : '';
  const actionMsg = (mode === 'carry'
    ? `O ciclo “${rawName || 'atual'}” vai para os encerrados. Seu saldo de ${formatHHMM(summary.realizedMinutes, true)} continua valendo, com os mesmos prazos.`
    : `O ciclo “${rawName || 'atual'}” vai para os encerrados. O novo começa com saldo 00:00.`) + plannedNote;

  const confirmed = await modals.confirmDialog({
    title: actionTitle,
    message: actionMsg,
    confirmText: 'Encerrar o ciclo',
    cancelText: 'Voltar',
    variant: 'warning'
  });
  if (!confirmed) return;
  if (currentUser && !(await ensureCurrentWithCloud())) return;

  const { archivedCycle, nextEntries, newEntries, removedIds } = computeCycleCarryOver(entries, settings, {
    mode,
    cycleName: rawName,
    closingDate: getLocalDateISO()
  });

  const prevEntries = [...entries];
  const prevCycles = [...archivedCycles];
  archivedCycles = [archivedCycle, ...archivedCycles.filter((c) => c.id !== archivedCycle.id)];
  const isGuest = isGuestMode && !currentUser;
  const restoreCycle = () => {
    archivedCycles = prevCycles;
    saveArchivedCycles(activeStorageKey, prevCycles);
    entries = prevEntries;
  };
  // Sem conta não há outra cópia: sem guardar o histórico, o ciclo não é virado
  if (!saveArchivedCycles(activeStorageKey, archivedCycles) && isGuest) return void warnNotStored(restoreCycle);
  entries = nextEntries;
  if (!persistCurrentUserSnapshot() && isGuest) return void warnNotStored(restoreCycle);

  const versions = new Map(prevEntries.map((entry) => [entry.id, entry.updatedAt]));
  const removed = removedIds.map((id) => ({ id, base: versions.get(id) }));

  // Histórico e troca dos lançamentos vão num passo só, conferido pelo banco
  const enqueueRollover = () => enqueueLocalSync(
    { kind: 'rollover', cycleId: archivedCycle.id, cycle: archivedCycle, entries: newEntries, removed }
  );

  if (isGuestMode && !currentUser) {
    setSyncStatus('local');
    renderAll();
    renderCyclesModal();
    document.getElementById('newCycleWizard')?.classList.add('hidden');
    showToast('Ciclo novo começado neste aparelho');
    return;
  }

  if (shouldQueueChange()) {
    if (!enqueueRollover()) return void warnNotStored(restoreCycle);
    dispatchQueuedChange();
    renderAll();
    renderCyclesModal();
    document.getElementById('newCycleWizard')?.classList.add('hidden');
    showToast('Ciclo novo começado neste aparelho');
    return;
  }

  let atomic = null; // 'unsupported': banco sem a migração 009, segue em etapas
  try {
    atomic = await cloud.rolloverInCloud(currentUser.id, newEntries, removed, archivedCycle, setSyncStatus);
    if (atomic.status === 'conflict') { // nada foi gravado: volta a tela e traz o que o outro aparelho fez
      restoreCycle();
      persistCurrentUserSnapshot();
      try {
        applyCloudData(await withTimeout(loadUserDataFromCloud(currentUser), 20000));
      } catch { /* a próxima conferência atualiza */ }
      renderAll();
      renderCyclesModal();
      showToast('O ciclo não foi encerrado, porque algo mudou em outro aparelho. Confira o saldo e tente de novo.', { duration: 9000 });
      return;
    }
    let cycleCloudRes = null;
    let deletesPending = false;
    if (atomic.status === 'unsupported') {
      ({ cycleResult: cycleCloudRes, deletesPending } = await commitCycleRollover({
        saveCycles: () => saveArchivedCyclesToCloud(currentUser.id, archivedCycles, setSyncStatus),
        insertNext: () => upsertEntriesBatchToCloud(currentUser.id, newEntries, setSyncStatus),
        deletePrevious: () => deleteEntriesFromCloud(currentUser.id, removedIds, setSyncStatus)
      }));
    } else {
      adoptVersions(atomic.versions);
      // Ciclos antigos que só existiam neste aparelho também sobem; se não der agora, ficam na fila
      try {
        cycleCloudRes = await saveArchivedCyclesToCloud(currentUser.id, archivedCycles, setSyncStatus);
      } catch {
        enqueueLocalSync({ kind: 'cycles', cycles: archivedCycles });
      }
    }
    let cleanupStored = true;
    if (deletesPending) {
      cleanupStored = enqueueLocalSync(...removedIds.map((id) => ({ kind: 'delete', id, guarded: true })));
      dispatchQueuedChange();
    }
    renderAll();
    renderCyclesModal();
    document.getElementById('newCycleWizard')?.classList.add('hidden');
    showToast(cycleCloudRes?.schemaPending
      ? 'Ciclo encerrado e salvo neste aparelho. A lista de ciclos encerrados ainda não foi para a sua conta.'
      : (deletesPending ? 'Ciclo encerrado. Terminando de salvar na sua conta.' : 'Ciclo encerrado'));
    if (!cleanupStored) showToast('O aparelho está sem espaço. Confira a lista: pode haver anotações repetidas.', { duration: 9000 });
  } catch (err) {
    if (isLikelyNetworkError(err)) {
      if (!enqueueRollover()) return void warnNotStored(restoreCycle);
      setSyncStatus('offline');
      renderAll();
      renderCyclesModal();
      document.getElementById('newCycleWizard')?.classList.add('hidden');
      showToast('Ciclo novo começado neste aparelho');
      return;
    }
    archivedCycles = prevCycles;
    saveArchivedCycles(currentUser.id, prevCycles);
    entries = prevEntries;
    // Só o caminho em etapas pode ter gravado parte na nuvem (no passo único, nada foi gravado):
    // desfaz; os lançamentos antigos seguem lá
    if (atomic?.status === 'unsupported') {
      enqueueLocalSync(
        { kind: 'cycles', cycles: prevCycles, removeIds: [archivedCycle.id] },
        ...newEntries.map((entry) => ({ kind: 'delete', id: entry.id }))
      );
      dispatchQueuedChange();
    } else {
      persistCurrentUserSnapshot();
    }
    renderAll();
    showToast('Não deu para encerrar o ciclo. Nada mudou.');
  }
}

modals.registerExternalModal('cyclesModal', closeCyclesModal);
modals.registerExternalModal('cycleDetailModal', closeCycleDetailModal);
document.getElementById('openCyclesBtn')?.addEventListener('click', () => {
  openCyclesModal();
});
document.getElementById('closeCyclesModalBtn')?.addEventListener('click', closeCyclesModal);
document.getElementById('cyclesModal')?.addEventListener('click', (e) => {
  if (e.target.id === 'cyclesModal') closeCyclesModal();
});
document.getElementById('closeCycleDetailBtn')?.addEventListener('click', closeCycleDetailModal);
document.getElementById('cycleDetailModal')?.addEventListener('click', (e) => {
  if (e.target.id === 'cycleDetailModal') closeCycleDetailModal();
});
document.getElementById('startNewCycleBtn')?.addEventListener('click', () => {
  const wizard = document.getElementById('newCycleWizard');
  const nameInput = document.getElementById('newCycleNameInput');
  const carryBtn = document.getElementById('cycleModeCarryBtn');
  const carryTitle = document.getElementById('cycleModeCarryTitle');
  const { summary } = computeChronologicalAndFIFO(entries);
  const now = new Date();
  const monthShort = now.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '');
  const capMonth = monthShort.charAt(0).toUpperCase() + monthShort.slice(1);
  if (nameInput) nameInput.value = `${getRuleNameForScreen(settings)} até ${capMonth}/${now.getFullYear()}`;
  const hasBalance = summary.realizedMinutes !== 0;
  carryBtn?.classList.toggle('hidden', !hasBalance);
  if (carryTitle) {
    carryTitle.textContent = `Continuar com minhas horas (${formatHHMM(summary.realizedMinutes, true)})`;
  }
  wizard?.classList.toggle('hidden');
});
document.getElementById('cycleModeCarryBtn')?.addEventListener('click', () => handleExecuteCycleRollover('carry'));
document.getElementById('cycleModeZeroBtn')?.addEventListener('click', () => handleExecuteCycleRollover('zero'));
document.getElementById('archivedCyclesList')?.addEventListener('click', (e) => {
  const itemBtn = e.target.closest('[data-cycle-id]');
  if (!itemBtn) return;
  const target = archivedCycles.find((c) => c.id === itemBtn.dataset.cycleId);
  if (target) openCycleDetailModal(target);
});
function getCycleReport(c) {
  const rows = withDeltaMinutes(Array.isArray(c.entries) ? c.entries : []);
  return {
    rows,
    reportSettings: { ...settings, ...(c.settingsSnapshot || {}) },
    remainingMap: computeChronologicalAndFIFO(rows, c.closedAt).remainingMap
  };
}
document.getElementById('cycleDetailPdfBtn')?.addEventListener('click', () => {
  if (!activeDetailCycle) return;
  const c = activeDetailCycle;
  const { rows, reportSettings, remainingMap } = getCycleReport(c);
  void savePdfReport(rows, reportSettings, {
    scopeLabel: `Ciclo encerrado “${c.name}”, de ${formatDateBR(c.startedAt)} até ${formatDateBR(c.closedAt)}`,
    globalChrono: rows,
    remainingMap,
    doneMessage: 'PDF do ciclo baixado'
  });
});
document.getElementById('cycleDetailExcelBtn')?.addEventListener('click', async () => {
  if (!activeDetailCycle) return;
  const c = activeDetailCycle;
  const { rows, reportSettings, remainingMap } = getCycleReport(c);
  try {
    (await loadExporter()).exportExcelXLSX(rows, remainingMap, reportSettings, {
      userEmail: currentUser?.email,
      scopeLabel: `Ciclo encerrado “${c.name}”`,
      globalChrono: rows
    });
    showToast('Excel do ciclo baixado');
  } catch (err) {
    showToast(err.message || 'Não deu para fazer o Excel. Tente de novo.');
  }
});

function syncGuestModeUI() {
  const isGuest = isGuestMode && !currentUser;
  const hasDemo = entries.some((e) => Boolean(e.isDemo));

  document.getElementById('maisGuestCard').classList.toggle('hidden', !isGuest);
  document.getElementById('guestResetToAuthBtn')?.classList.toggle('hidden', !isGuest);
  document.getElementById('openProfileBtn').classList.toggle('hidden', isGuest);
  document.getElementById('logoutBtn')?.classList.toggle('hidden', isGuest);
  document.getElementById('loadDemoExamplesBtn')?.classList.toggle('hidden', !isGuest);
  document.getElementById('demoModeBanner')?.classList.toggle('hidden', !(isGuest && hasDemo));

  const guestBanner = document.getElementById('guestLocalBanner');
  if (guestBanner) {
    guestBanner.classList.toggle('hidden', !isGuest || isGuestBannerDismissed());
    // Fora do app instalado, o iPhone apaga o que o site guardou depois de 7 dias sem uso
    document.getElementById('guestBannerIosNote').classList.toggle('hidden', window.navigator.standalone !== false);
  }

  if (isGuest) {
    const avatarEl = document.getElementById('headerProfileAvatar');
    const menuFullName = document.getElementById('userMenuFullName');
    const menuSubInfo = document.getElementById('userMenuSubInfo');
    // Uma pessoa no lugar das iniciais: "?" parecia o botão de ajuda
    if (avatarEl && !avatarEl.querySelector('svg')) {
      avatarEl.innerHTML = '<i data-lucide="user" class="s-ic"></i>';
      renderLucideIcons(avatarEl);
    }
    if (menuFullName) menuFullName.textContent = 'Sem conta';
    if (menuSubInfo) menuSubInfo.textContent = 'Salvo só neste aparelho';
  }
}

function consumePendingUrlShortcut() {
  if (!pendingUrlShortcut) return false;
  const target = pendingUrlShortcut;
  pendingUrlShortcut = null;
  if (target === 'ganho') {
    modals.openEntryModal({ type: 'credit' }, false, { source: 'intent' });
    return true;
  }
  if (target === 'folga') {
    modals.openEntryModal({ type: 'debit', category: 'time_off' }, false, { source: 'intent' });
    return true;
  }
  return false;
}

function syncAuthPresetNoticeUI({ mode = 'login' } = {}) {
  const noticeEl = document.getElementById('authPresetNotice');
  if (!noticeEl) return;
  warnInvalidRuleLink();
  const pendingPreset = loadPendingRulePreset();
  const linkNotice = (loadPendingRule() && 'Um colega passou uma regra para você. Entre, crie a conta ou experimente sem conta para ver.')
    || (pendingSimulatorEntry?.date && 'As horas que você informou já aparecem quando você entrar, criar a conta ou experimentar sem conta.');
  const shouldShow = Boolean((linkNotice || pendingPreset?.label) && (mode === 'login' || mode === 'signup'));
  noticeEl.classList.toggle('hidden', !shouldShow);
  if (shouldShow) {
    noticeEl.textContent = linkNotice || `Regra escolhida: ${pendingPreset.label}. Ela já vem marcada quando você entrar.`;
  }
}

function consumePendingSimulatorEntry() {
  if (!pendingSimulatorEntry || (!pendingSimulatorEntry.minutes && !pendingSimulatorEntry.date)) return false;
  const sim = pendingSimulatorEntry;
  pendingSimulatorEntry = null;
  if (sim.date) clearPendingEntry();
  modals.openEntryModal(
    sim.date ? linkEntryToForm(sim) : { type: 'credit', category: sim.category || 'holiday', minutes: sim.minutes },
    false,
    { source: 'intent' }
  );
  return true;
}

function warnInvalidRuleLink() {
  if (!hasInvalidRuleLink) return;
  hasInvalidRuleLink = false;
  showToast('Este link não funciona. Peça outro a quem enviou.', { duration: 8000 });
}

/** Regra passada por um colega, se houver. Quem está começando segue para a configuração depois de escolher. */
function offerLinkRule(isNew, continueSetup) {
  warnInvalidRuleLink();
  return ruleLink.offer({
    isNew,
    onChoice(used) {
      if (!hasActiveWorkspace()) return;
      if (isNew) continueSetup(used);
      else openLinkEntry();
    }
  });
}

/** Horas vindas da página de prazo: abre o formulário preenchido, para conferir e salvar. */
function openLinkEntry() {
  return Boolean(pendingSimulatorEntry?.date) && !modals.hasOpenModal() && consumePendingSimulatorEntry();
}

function enterGuestMode({ restoring = false } = {}) {
  currentUser = null;
  isGuestMode = true;
  setGuestModeActive(true);
  const hasExistingGuest = (() => {
    try {
      return Boolean(localStorage.getItem(STORAGE_KEYS.GUEST_STATE));
    } catch {
      return false;
    }
  })();
  const saved = loadGuestState();
  settings = saved.settings;
  entries = saved.entries;
  const pendingPreset = loadPendingRulePreset();
  if (!hasExistingGuest && pendingPreset) {
    const u = pendingPreset?.unionCode ? findUnionByCode(pendingPreset.unionCode) : null;
    if (u) {
      settings = {
        ...settings,
        unionMode: 'union',
        unionCode: u.code,
        companySector: u.sector || settings.companySector,
        dailyMinutes: u.dailyMinutes,
        overtimeMultiplier: u.overtimeMultiplier,
        holidayMultiplier: u.holidayMultiplier,
        expiryDays: u.expiryDays,
        stateUf: u.stateUf || settings.stateUf
      };
      saveGuestState({ settings, entries });
    }
  }
  // Reabrir o app no modo sem conta não descarta a escolha do simulador: o cadastro pode estar no meio do caminho
  if (!restoring) clearPendingRulePreset();
  archivedCycles = loadArchivedCycles('guest');
  try {
    if (settings.stateUf) localStorage.setItem(STORAGE_KEYS.HOLIDAY_UF, settings.stateUf);
  } catch { /* ignore */ }
  syncGuestModeUI();
  updateHeaderUserInfo();
  setSyncStatus('local');
  renderAll();
  authController?.revealLoadingOverlay?.();
  // "Lançar isso sem cadastro" abre o formulário preenchido mesmo para quem já tem lançamentos
  const fromSimulator = initialAppLaunch.mode === 'guest' && (initialAppLaunch.hours !== null || initialAppLaunch.minutes !== null);
  const openedShortcut = consumePendingUrlShortcut();
  const isNew = !pendingPreset && entries.length === 0 && !hasCompletedOnboarding('guest');
  const startSetup = () => secondScreens.openInitialSetupModal({ startStep: 1, ruleOnly: true });
  const openedLink = !openedShortcut && !modals.hasOpenModal()
    && (offerLinkRule(isNew, (used) => (used ? modalContext.onOnboardingCompleted() : startSetup())) || (!isNew && openLinkEntry()));
  if (!openedShortcut && !openedLink && !restoring && pendingSimulatorEntry && !pendingSimulatorEntry.date && (entries.length === 0 || fromSimulator) && !modals.hasOpenModal()) {
    consumePendingSimulatorEntry();
  }
  // Quem começa sem conta também escolhe a regra (a não ser que já tenha escolhido no simulador)
  if (pendingPreset) markOnboardingCompleted('guest');
  else if (!openedShortcut && !openedLink && isNew && !modals.hasOpenModal()) startSetup();
}

// Sem conta, várias abas dividem os mesmos dados: cada uma relê quando outra grava
function reloadGuestFromStorage() {
  if (!isGuestMode || currentUser) return;
  const saved = loadGuestState();
  const cycles = loadArchivedCycles('guest');
  if (JSON.stringify([saved.settings, saved.entries, cycles]) === JSON.stringify([settings, entries, archivedCycles])) return;
  settings = saved.settings;
  entries = saved.entries;
  archivedCycles = cycles;
  updateHeaderUserInfo();
  syncGuestModeUI();
  renderAll();
  if (isLayerOpen(document.getElementById('cyclesModal'))) renderCyclesModal();
}

window.addEventListener('storage', (event) => {
  const guestKeys = [null, STORAGE_KEYS.GUEST_STATE, `${STORAGE_KEYS.CYCLES_PREFIX}guest`];
  if (guestKeys.includes(event.key)) reloadGuestFromStorage();
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') reloadGuestFromStorage();
});
window.addEventListener('pageshow', reloadGuestFromStorage);

let pendingMigrationState = null;
function closeGuestMigrationModal() {
  const modal = document.getElementById('guestMigrationModal');
  if (!modal || !isLayerOpen(modal)) return;
  closeAnimatedModal(modal);
  pendingMigrationState = null;
  modals.restoreLastFocus();
  window.setTimeout(() => {
    if (currentUser && !modals.hasOpenModal() && !offerLinkRule(false)) openLinkEntry();
  }, 220);
}

/** "3 anotações e 1 ciclo encerrado" */
function guestDataLabel(entryCount) {
  const cycles = loadArchivedCycles('guest').length;
  return [
    entryCount || !cycles ? `${entryCount} ${entryCount === 1 ? 'anotação' : 'anotações'}` : '',
    cycles ? `${cycles} ${cycles === 1 ? 'ciclo encerrado' : 'ciclos encerrados'}` : ''
  ].filter(Boolean).join(' e ');
}

function openGuestMigrationModal(plan, user, guestState, cloudData) {
  const modal = document.getElementById('guestMigrationModal');
  if (!modal) return;
  pendingMigrationState = { plan, user, guestState, cloudData };
  const titleEl = document.getElementById('guestMigrationTitle');
  const bodyEl = document.getElementById('guestMigrationBody');
  const primaryBtn = document.getElementById('guestMigrationPrimaryBtn');
  const secondaryBtn = document.getElementById('guestMigrationSecondaryBtn');

  const count = plan.realEntries.length;
  const countLabel = guestDataLabel(count);
  const balFormatted = formatHHMM(plan.balanceMinutes, true);

  if (plan.action === 'merge_prompt') {
    if (titleEl) titleEl.textContent = 'Sua conta já tem anotações';
    if (bodyEl) {
      bodyEl.innerHTML = `Neste aparelho há <strong>${escapeHtml(countLabel)}</strong>, com saldo de <strong class="font-mono">${escapeHtml(balFormatted)}</strong>. Na sua conta há <strong>${plan.cloudCount}</strong>. O que quer fazer?`;
    }
    if (primaryBtn) primaryBtn.textContent = 'Juntar os dois';
    if (secondaryBtn) secondaryBtn.textContent = 'Ficar só com as da conta';
  } else {
    if (titleEl) titleEl.textContent = 'Levar para a conta o que você anotou?';
    if (bodyEl) {
      bodyEl.innerHTML = `Neste aparelho há <strong>${escapeHtml(countLabel)}</strong>, com saldo de <strong class="font-mono">${escapeHtml(balFormatted)}</strong>. Quer levar para a sua conta?`;
    }
    if (primaryBtn) primaryBtn.textContent = 'Levar para a conta';
    if (secondaryBtn) secondaryBtn.textContent = 'Apagar deste aparelho';
  }

  modals.captureLastFocus();
  openAnimatedModal(modal);
  renderLucideIcons(modal);
}

modals.registerExternalModal('guestMigrationModal', closeGuestMigrationModal);

document.getElementById('guestMigrationPrimaryBtn')?.addEventListener('click', async () => {
  if (!pendingMigrationState) return;
  const { plan, user, guestState, cloudData } = pendingMigrationState;
  const primaryBtn = document.getElementById('guestMigrationPrimaryBtn');
  if (primaryBtn) primaryBtn.disabled = true;

  try {
    const guestCycles = loadArchivedCycles('guest');
    const knownIds = new Set(archivedCycles.map((cycle) => cycle.id));
    const { relation } = cloud.compareClosedCycles(
      guestCycles.filter((cycle) => !knownIds.has(cycle.id)), plan.realEntries, cloudData.entries, archivedCycles, user.id
    );
    if (relation !== 'none') {
      showToast('Nada foi levado. A conta já tem horas do ciclo que você encerrou aqui, e elas contariam duas vezes. O que está neste aparelho continua guardado.', { duration: 9000 });
      return;
    }
    const candidates = plan.action === 'merge_prompt'
      ? mergeGuestWithCloudEntries(cloudData.entries, plan.realEntries)
      : plan.realEntries.map(({ isDemo: _drop, ...clean }) => clean);
    // Dados sem conta podem ter vindo do backup de outra conta: os ids precisam ser desta
    const toInsert = cloud.selectBackupEntries(candidates, [], archivedCycles, user.id).incoming;

    // Meta e conferência feitas sem conta só entram onde a conta ainda não tem as suas
    const guestExtras = { ...guestState?.settings?.extras, ...settings.extras };
    if (plan.action === 'new_account_prompt' && guestState?.settings) {
      settings = {
        ...cloudData.settings, ...guestState.settings, userName: settings.userName || guestState.settings.userName, extras: guestExtras
      };
      await saveSettingsToCloud(user.id, settings, setSyncStatus);
    } else if (!sameExtras(guestExtras, settings.extras)) {
      settings = { ...settings, extras: guestExtras };
      await saveSettingsToCloud(user.id, settings, setSyncStatus);
    }
    if (toInsert.length > 0) {
      const versions = await upsertEntriesBatchToCloud(user.id, toInsert, setSyncStatus);
      const insertedIds = new Set(toInsert.map((entry) => entry.id));
      entries = [...entries.filter((entry) => !insertedIds.has(entry.id)), ...toInsert];
      adoptVersions(versions);
    }
    if (guestCycles.length > 0) {
      archivedCycles = mergeArchivedCycles(guestCycles, archivedCycles);
      saveArchivedCycles(user.id, archivedCycles);
      // Garante que a linha da conta existe, senão a atualização não grava nada
      await saveSettingsToCloud(user.id, settings, setSyncStatus);
      const { cloudSynced } = await saveArchivedCyclesToCloud(user.id, archivedCycles);
      // Sem confirmação da nuvem, a cópia do aparelho fica
      if (cloudSynced) saveArchivedCycles('guest', []);
    }
    clearGuestState();
    isGuestMode = false;
    syncGuestModeUI();
    persistCurrentUserSnapshot();
    updateHeaderUserInfo();
    renderAll();
    closeGuestMigrationModal();
    showToast('Suas anotações já estão na conta');
  } catch {
    showToast('Não deu para levar para a conta. Tente de novo.');
  } finally {
    if (primaryBtn) primaryBtn.disabled = false;
  }
});

document.getElementById('guestMigrationSecondaryBtn')?.addEventListener('click', async () => {
  if (!pendingMigrationState) return;
  const count = pendingMigrationState.plan.realEntries.length;
  const confirmed = await modals.confirmDialog({
    title: `Apagar ${guestDataLabel(count)} deste aparelho?`,
    message: 'Nada disso vai para a sua conta, e não dá para desfazer.',
    confirmText: 'Apagar',
    cancelText: 'Voltar',
    variant: 'danger'
  });
  if (!confirmed || !pendingMigrationState) return;
  clearGuestState();
  saveArchivedCycles('guest', []);
  isGuestMode = false;
  syncGuestModeUI();
  closeGuestMigrationModal();
  showToast('Apagado deste aparelho');
});

document.getElementById('guestActivateCloudBtn')?.addEventListener('click', () => {
  goHome();
  authController?.openAuthModal('signup');
});
document.getElementById('guestBannerCtaBtn')?.addEventListener('click', () => {
  authController?.openAuthModal('signup');
});
document.getElementById('dismissGuestBannerBtn')?.addEventListener('click', () => {
  setGuestBannerDismissed(true);
  document.getElementById('guestLocalBanner')?.classList.add('hidden');
});
// "Feriados, Simular e RH agora ficam em Mais": só para quem já usava o app, até fechar ou abrir o Mais
function dismissMoreMoved() {
  document.getElementById('moreMovedBanner').classList.add('hidden');
  try {
    localStorage.setItem(STORAGE_KEYS.MORE_MOVED_SEEN, '1');
  } catch { /* sem espaço: o aviso volta na próxima vez */ }
}

function initMoreMovedBanner() {
  try {
    if (localStorage.getItem(STORAGE_KEYS.MORE_MOVED_SEEN)) return;
    const usedBefore = Object.keys(localStorage).some((key) => key === STORAGE_KEYS.GUEST_STATE
      || key.startsWith(STORAGE_KEYS.CACHE_PREFIX) || key.startsWith(STORAGE_KEYS.ONBOARDING_PREFIX));
    if (!usedBefore) return void dismissMoreMoved();
  } catch {
    return;
  }
  document.getElementById('moreMovedBanner').classList.remove('hidden');
  document.getElementById('dismissMoreMovedBtn').addEventListener('click', dismissMoreMoved);
  onScreenOpen('tabPanel-mais', dismissMoreMoved);
}
initMoreMovedBanner();

document.getElementById('guestResetToAuthBtn')?.addEventListener('click', () => {
  goHome();
  isGuestMode = false;
  setGuestModeActive(false);
  authController?.openAuthModal('login');
});
document.getElementById('loadDemoExamplesBtn')?.addEventListener('click', () => {
  if (!isGuestMode) return;
  const previous = entries;
  entries = createDemoEntries(settings);
  if (!persistCurrentUserSnapshot()) return void warnNotStored(() => { entries = previous; });
  syncGuestModeUI();
  renderAll();
  showToast('Exemplo aberto');
});
document.getElementById('clearDemoExamplesBtn')?.addEventListener('click', () => {
  const previous = entries;
  entries = entries.filter((e) => !e.isDemo);
  if (!persistCurrentUserSnapshot()) return void warnNotStored(() => { entries = previous; });
  syncGuestModeUI();
  renderAll();
  showToast('Exemplo apagado');
});

authController = setupAuth({
  onToast: showToast,
  initialMode: pendingAuthMode,
  onAuthModalOpen: (info) => syncAuthPresetNoticeUI(info),
  shouldRestoreGuest: () => isGuestModeActive(),
  onEnterGuestMode: (options) => enterGuestMode(options),
  canOpenOffline: (userId) => Boolean(loadUserCache(userId)),
  onSessionRestored(user) {
    currentUser = user;
    updateHeaderUserInfo();
    lastCloudRefresh = 0;
    void flushPendingSyncQueue({ showSyncedToast: true }).then(() => refreshFromCloud());
  },
  onConfirmLinkAccount: (email) => modals.confirmDialog({
    title: 'Entrar nesta conta?',
    message: `Este link abre a conta ${email}. Continue só se essa conta é sua e se foi você que pediu o link.`,
    confirmText: 'Entrar nesta conta',
    cancelText: 'Cancelar',
    variant: 'warning'
  }),
  onUserUpdated(user) {
    currentUser = user;
    updateHeaderUserInfo();
    profile.syncProfileHeaderSummary();
  },
  async onBeforeLogout() {
    if (!currentUser?.id) return true;
    const pendingCount = countStoredPendingOps();
    const confirmed = !pendingCount || await modals.confirmDialog({
      title: 'Falta enviar o que você anotou',
      message: formatPendingLogoutWarning(pendingCount),
      confirmText: 'Sair mesmo assim',
      cancelText: 'Cancelar',
      variant: 'danger'
    });
    if (confirmed) await pushNotices.stopForSignOut();
    return confirmed;
  },
  async onDiscardPending() {
    const count = countStoredPendingOps();
    const confirmed = await modals.confirmDialog({
      title: count === 1 ? 'Apagar 1 mudança que não foi enviada?' : `Apagar ${count} mudanças que não foram enviadas?`,
      message: count === 1 ? 'Ela nunca chegou à conta e não dá para recuperar. Apague só se a conta não existe mais.' : 'Elas nunca chegaram à conta e não dá para recuperar. Apague só se a conta não existe mais.',
      confirmText: 'Apagar',
      cancelText: 'Voltar',
      variant: 'danger'
    });
    if (confirmed) discardStoredPendingOps();
    return confirmed;
  },
  async onSignedOut({ clearStorage = true, keepPendingSync = false, deletedUserId = '' } = {}) {
    if (deletedUserId) {
      hideToast();
      pwa.clearDeletedAccount(deletedUserId);
    } else if (clearStorage) {
      clearPendingRulePreset();
      // Sessão que venceu sozinha não descarta a regra ou as horas que acabaram de chegar por link
      if (!keepPendingSync) {
        clearPendingLink();
        if (pendingSimulatorEntry?.date) pendingSimulatorEntry = null;
      }
      await clearClientUserStorage({ keepPendingSync });
    }
    currentUser = null;
    isGuestMode = false;
    privacyMode = false;
    settings = createDefaultSettings();
    entries = [];
    archivedCycles = [];
    activeDetailCycle = null;
    pendingMigrationState = null;
    quickFilter = 'all';
    sortAscending = false;
    document.getElementById('sortOrderSelect').value = 'desc';
    entriesVisibleLimit = ENTRIES_PAGE_SIZE;
    lastRenderedRealizedMinutes = null;
    activeFlushRun = null;
    syncAlertDismissedState = null;
    secondScreens.reset();
    renderedChronoById = new Map();
    renderedRemainingMap = new Map();
    activeDetailEntryId = null;

    const searchEl = document.getElementById('searchInput');
    if (searchEl) searchEl.value = '';
    profile.resetForSignOut();
    removeAdminMenuItem();
    syncPushNoticesUI();
    trash.reset();
    accountDeletion.reset();
    modals.closeAllModals();
    destroyCharts();
    syncPrivacyButtonsUI();
    syncGuestModeUI();
    updateHeaderUserInfo();
    setSyncStatus('ok');
    renderAll();

    const avatarEl = document.getElementById('headerProfileAvatar');
    const menuFullName = document.getElementById('userMenuFullName');
    const menuSubInfo = document.getElementById('userMenuSubInfo');
    if (avatarEl) avatarEl.textContent = 'SH';
    if (menuFullName) menuFullName.textContent = 'Minha conta';
    if (menuSubInfo) menuSubInfo.textContent = 'Salvo na sua conta';
    return { pendingCount: countStoredPendingOps() };
  },
  async onSessionReady(user, meta = {}) {
    currentUser = user;
    removeAdminMenuItem();
    void trash.start().catch(() => null);
    void accountDeletion.start().catch(() => null);
    const storedGuest = loadGuestState();
    // Vale mesmo para quem saiu do modo teste por "Voltar para tela de login"
    const wasGuest = isGuestMode || isGuestModeActive() || storedGuest.entries.some((item) => !item.isDemo)
      || loadArchivedCycles('guest').length > 0;
    const guestStateSnapshot = wasGuest ? storedGuest : null;
    // Via namespace: um pwa.js antigo ainda em cache não impede o app de abrir
    pwa.removeOtherAccountsData?.(user.id);
    recoverInFlight(user.id);
    isGuestMode = false;
    setSyncStatus('saving');
    lastCloudRefresh = Date.now();
    const cachedAtStart = loadUserCache(user.id);
    let loadedSuccessfully = false;
    let cloudDataForMigration = null;
    try {
      // Sem rede, o aparelho responde na hora; com rede ruim, não espera a nuvem para sempre
      if (meta.offline || (cachedAtStart && isBrowserOffline())) throw new Error('offline');
      const data = await withTimeout(loadUserDataFromCloud(user), cachedAtStart ? 8000 : 45000);
      cloudDataForMigration = data;
      const pendingQueue = loadSyncQueue(user.id);
      const merged = pendingQueue.length > 0
        ? applyQueueToState({ settings: data.settings, entries: data.entries }, pendingQueue)
        : data;
      settings = withNewestExtras(merged.settings, data.settings, cachedAtStart?.settings);
      entries = merged.entries;
      const localCycles = loadArchivedCycles(user.id);
      const cloudCycles = Array.isArray(data.archivedCycles) ? data.archivedCycles : [];
      archivedCycles = mergeArchivedCycles(localCycles, cloudCycles);
      saveArchivedCycles(user.id, archivedCycles);
      if (archivedCycles.length > cloudCycles.length && navigator.onLine !== false) {
        void saveArchivedCyclesToCloud(user.id, archivedCycles).catch(() => null);
      }
      persistCurrentUserSnapshot();
      try {
        if (settings.stateUf) localStorage.setItem(STORAGE_KEYS.HOLIDAY_UF, settings.stateUf);
      } catch { /* ignore */ }
      syncGuestModeUI();
      updateHeaderUserInfo();
      renderAll();
      loadedSuccessfully = true;

      if (pendingQueue.length > 0 && navigator.onLine !== false) {
        await flushPendingSyncQueue({ showSyncedToast: true });
      } else {
        setSyncStatus('ok');
      }
      void syncAdminMenuItem(user.id).catch(() => null);
      void reportUsage(user.id).catch(() => null);
      void pushNotices.start().catch(() => null);
    } catch (err) {
      lastCloudRefresh = 0;
      const cached = loadUserCache(user.id);
      if (cached) {
        const merged = applyQueueToState(cached, loadSyncQueue(user.id));
        if (merged.settings) settings = merged.settings;
        if (Array.isArray(merged.entries)) entries = merged.entries;
        archivedCycles = loadArchivedCycles(user.id);
        try {
          if (settings.stateUf) localStorage.setItem(STORAGE_KEYS.HOLIDAY_UF, settings.stateUf);
        } catch { /* ignore */ }
        syncGuestModeUI();
        updateHeaderUserInfo();
        setSyncStatus(!isBrowserOffline() && loadSyncQueue(user.id).length ? 'pending' : 'offline');
        renderAll();
        loadedSuccessfully = true;
        showToast('Sem internet. Você está vendo o que está salvo neste aparelho.');
      } else {
        console.error('Erro ao carregar dados da nuvem:', err);
        setSyncStatus('error');
        showToast('Não deu para abrir suas anotações agora. Confira a internet e abra o app de novo.');
      }
    } finally {
      authController?.revealLoadingOverlay?.();
      let offeredMigration = false;
      if (wasGuest && guestStateSnapshot && cloudDataForMigration) {
        const plan = computeGuestMigrationPlan({
          guestEntries: guestStateSnapshot.entries,
          cloudEntries: cloudDataForMigration.entries,
          guestCycles: loadArchivedCycles('guest'),
          isNewAccount: meta?.event === 'SIGNED_IN' && cloudDataForMigration.entries.length === 0
        });
        if (plan.action === 'silent') {
          clearGuestState();
        } else {
          openGuestMigrationModal(plan, user, guestStateSnapshot, cloudDataForMigration);
          offeredMigration = true;
        }
      }
      // Sem migração a oferecer, segue o primeiro acesso (inclusive de quem só olhou o modo sem conta)
      const hasSimulatorChoice = Boolean(loadPendingRulePreset() || loadPendingRule() || pendingSimulatorEntry?.date || hasInvalidRuleLink);
      if (!offeredMigration && loadedSuccessfully && (!wasGuest || !cloudDataForMigration || hasSimulatorChoice)) {
        // A regra do simulador só vale para conta que ainda vai ser configurada
        const isNew = entries.length === 0 && !hasCompletedOnboarding(user.id);
        if (!isNew) {
          clearPendingRulePreset();
          if (!pendingSimulatorEntry?.date) pendingSimulatorEntry = null;
        }
        const openedShortcut = consumePendingUrlShortcut();
        if (!openedShortcut && !modals.hasOpenModal()) {
          const startSetup = (startStep) => {
            secondScreens.openInitialSetupModal({ startStep, adjustOnly: false });
            // A regra já foi escolhida: voltar ao passo 1 trocaria os números do colega pelos da lista
            if (startStep === 2) document.getElementById('initBackToStep1Btn')?.classList.add('hidden');
          };
          const openedRule = offerLinkRule(isNew, (used) => startSetup(used ? 2 : 1));
          if (!openedRule && isNew) startSetup(1);
          else if (!openedRule) openLinkEntry();
        }
      }
    }
    return loadedSuccessfully;
  }
});

// ==================== INSTALAÇÃO PWA & STATUS DE REDE ====================
let deferredInstallPrompt = null;
const installAppMenuBtn = document.getElementById('installAppMenuBtn');
const iosInstallModal = document.getElementById('iosInstallModal');

function isStandaloneApp() {
  if (typeof window === 'undefined') return false;
  return Boolean(
    window.matchMedia?.('(display-mode: standalone)').matches
    || window.navigator?.standalone === true
  );
}

function syncInstallAppMenuVisibility() {
  if (!installAppMenuBtn) return;
  installAppMenuBtn.classList.toggle('hidden', isStandaloneApp());
}

function openIosInstallModal() {
  if (!iosInstallModal) return;
  // No iPhone, o app instalado tem armazenamento próprio e abre vazio
  const losesEntries = isGuestMode && entries.some((e) => !e.isDemo) && window.navigator.standalone === false;
  const android = /Android/i.test(window.navigator.userAgent);
  document.getElementById('installStepsIphone').classList.toggle('hidden', android);
  document.getElementById('installStepsAndroid').classList.toggle('hidden', !android);
  document.getElementById('iosInstallGuestNote').classList.toggle('hidden', !losesEntries);
  modals.captureLastFocus();
  openAnimatedModal(iosInstallModal);
  renderLucideIcons(iosInstallModal);
}

function closeIosInstallModal() {
  if (!iosInstallModal || !isLayerOpen(iosInstallModal)) return;
  closeAnimatedModal(iosInstallModal);
  modals.restoreLastFocus();
}

modals.registerExternalModal('iosInstallModal', closeIosInstallModal);
document.getElementById('closeIosInstallBtn')?.addEventListener('click', closeIosInstallModal);
document.getElementById('confirmIosInstallBtn')?.addEventListener('click', closeIosInstallModal);
iosInstallModal?.addEventListener('click', (e) => {
  if (e.target.id === 'iosInstallModal') closeIosInstallModal();
});

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  syncInstallAppMenuVisibility();
});

window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  syncInstallAppMenuVisibility();
  showToast('SaldoHoras instalado');
});

installAppMenuBtn?.addEventListener('click', async () => {
  if (isStandaloneApp()) {
    syncInstallAppMenuVisibility();
    return;
  }
  if (deferredInstallPrompt) {
    deferredInstallPrompt.prompt();
    const choice = await deferredInstallPrompt.userChoice;
    if (choice.outcome === 'accepted') {
      showToast('SaldoHoras instalado');
    }
    deferredInstallPrompt = null;
    syncInstallAppMenuVisibility();
    return;
  }
  openIosInstallModal();
});

syncInstallAppMenuVisibility();

// ==================== AVISO NO CELULAR ANTES DE VENCER ====================
const PUSH_NOTICE_TOASTS = {
  on: 'Aviso de prazo ligado. Chega 15 e 3 dias antes de vencer.',
  off: 'Aviso de prazo desligado neste aparelho',
  blocked: 'Os avisos deste app estão bloqueados no aparelho. Libere nas configurações do celular e tente de novo.',
  dismissed: 'O aviso de prazo continua desligado',
  failed: 'Não deu para mudar agora. Confira a internet e tente de novo.'
};

pushNotices = createPushNotices({
  rpc: (name, params) => cloud.supabaseClient.rpc(name, params),
  getUserId: () => currentUser?.id || null,
  getDates: () => getExpiryDates([...renderedChronoById.values()], renderedRemainingMap),
  onChange: syncPushNoticesUI
});

function syncPushNoticesUI() {
  const btn = document.getElementById('pushNoticesMenuBtn');
  if (!btn) return;
  const on = Boolean(pushNotices?.isOn());
  btn.classList.toggle('hidden', !pushNotices?.isAvailable());
  btn.setAttribute('aria-checked', String(on));
  document.getElementById('pushNoticesBadge').textContent = on ? 'Ligado' : 'Desligado';
  reminderPanel?.syncMenu();
  const hasNotices = [btn, document.getElementById('reminderMenuBtn')].some((item) => !item.classList.contains('hidden'));
  document.getElementById('noticesList').classList.toggle('hidden', !hasNotices);
  document.getElementById('noticesUnavailable').classList.toggle('hidden', hasNotices);
}

document.getElementById('pushNoticesMenuBtn')?.addEventListener('click', async () => {
  const change = pushNotices.toggle();
  const result = await change;
  if (result === 'install') {
    openIosInstallModal();
    showToast('No iPhone, o aviso só chega com o app instalado. Instale primeiro e ligue por lá.');
  } else if (PUSH_NOTICE_TOASTS[result]) {
    showToast(PUSH_NOTICE_TOASTS[result]);
  }
});

reminderPanel = createReminderPanel({ push: pushNotices, modals, showToast, openInstallGuide: openIosInstallModal });
document.getElementById('reminderMenuBtn')?.addEventListener('click', () => {
  reminderPanel.open();
});

// Toque na notificação com o app já aberto: vai para o lançamento, sem atropelar uma janela em uso
navigator.serviceWorker?.addEventListener('message', ({ data }) => {
  if (data?.type !== 'ATALHO' || modals.hasOpenWindow()) return;
  pendingUrlShortcut = data.shortcut;
  if (hasActiveWorkspace()) consumePendingUrlShortcut();
});

// ==================== LIXEIRA ====================
trash = createTrash({
  client: cloud.supabaseClient,
  modals,
  showToast,
  getUserId: () => currentUser?.id || null,
  getEntries: () => entries,
  getKnownEntries: () => [...entries, ...archivedCycles.flatMap((cycle) => cycle.entries || [])],
  isArchivedId: isArchivedEntryId,
  isNetworkError: isLikelyNetworkError,
  refresh: () => refreshFromCloud({ force: true }),
  describe: (entry) => describeEntry({ ...entry, title: '' }),
  formatHours: (minutes) => formatVisibleHHMM(minutes),
  confirm: modals.confirmDialog,
  recreate: restoreDeletedEntry,
  saveEdit: modalContext.saveEntry
});
setScreenOpener('trashModal', () => trash.open());

// ==================== EXCLUIR A CONTA ====================
async function leaveDeletedAccount(userId, message) {
  if (currentUser?.id !== userId) return;
  await pushNotices.stopForSignOut();
  await authController.leaveDeletedAccount(userId, message);
}

accountDeletion = createAccountDeletion({
  client: cloud.supabaseClient,
  registerExternalModal: modals.registerExternalModal,
  getUser: () => currentUser,
  isNetworkError: isLikelyNetworkError,
  onDeleted: leaveDeletedAccount,
  async downloadCopy() {
    try {
      (await loadExporter()).exportJSONBackup(settings, entries);
      showToast('Cópia baixada');
    } catch (err) {
      showToast(err.message);
    }
  }
});

// Conta excluída em outro aparelho: o banco recusa a gravação, e só o serviço de login confirma o motivo
let accountCheck = null;
cloud.watchMissingOwner(() => {
  const userId = currentUser?.id;
  if (!userId || accountCheck || accountDeletion.isBusy()) return;
  accountCheck = checkAccount(cloud.supabaseClient, userId)
    .then((answer) => (answer === 'gone' ? leaveDeletedAccount(userId, ACCOUNT_DELETED_ELSEWHERE) : null))
    .finally(() => { accountCheck = null; });
});

window.addEventListener('online', async () => {
  lastCloudRefresh = 0;
  if (authController?.isOfflineSession?.()) return; // o envio sai quando a sessão for renovada
  const synced = await flushPendingSyncQueue({ showSyncedToast: true });
  void refreshFromCloud();
  if (synced === 0) {
    const hasPending = currentUser?.id ? loadSyncQueue(currentUser.id).length > 0 : false;
    setSyncStatus(hasPending ? 'pending' : 'ok');
    if (!hasPending) showToast('A internet voltou. Tudo salvo na sua conta.');
  }
});

window.addEventListener('offline', () => {
  setSyncStatus('offline');
  showToast('Sem internet. O que você anotar fica salvo aqui.');
});

if (typeof navigator !== 'undefined' && navigator.onLine === false) {
  setSyncStatus('offline');
}

// Registro e atualizações controladas do Service Worker PWA com caminho relativo
const checkUpdatesMenuBtn = document.getElementById('checkUpdatesMenuBtn');
if (checkUpdatesMenuBtn) {
  document.getElementById('appVersionText').textContent = `Versão ${APP_VERSION}`;
}

const swUpdater = initServiceWorkerUpdates({
  onToast: showToast,
  swUrl: './sw.js',
  scope: './',
  version: APP_VERSION,
  isIdle: () => isStandaloneApp()
    && !pendingUrlShortcut
    && !modals.hasOpenModal()
    && !cloud.getPendingWrites()
    && !secondScreens.hasEditedText()
    && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)
});

checkUpdatesMenuBtn?.addEventListener('click', async () => {
  await swUpdater.checkForUpdatesManual();
});

// ==================== AJUDA RÁPIDA, FEEDBACK E COMPARTILHAR ====================
async function copyTextToClipboardSafe(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* fallback */ }
  try {
    const tmp = document.createElement('textarea');
    tmp.value = text;
    tmp.setAttribute('readonly', 'readonly');
    tmp.style.position = 'fixed';
    tmp.style.opacity = '0';
    document.body.appendChild(tmp);
    tmp.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(tmp);
    return Boolean(ok);
  } catch {
    return false;
  }
}

const ruleLink = setupRuleLink({
  modals,
  getSettings: () => settings,
  saveSettings: (next) => persistSettings(next),
  showToast,
  copyText: copyTextToClipboardSafe
});

document.getElementById('shareAppMenuBtn')?.addEventListener('click', async () => {
  const sharePayload = {
    title: 'SaldoHoras',
    text: 'Acompanhe seu banco de horas, folgas e prazos no celular ou computador.',
    url: APP_PUBLIC_URL
  };
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share(sharePayload);
      return;
    } catch (err) {
      if (err?.name === 'AbortError') return;
    }
  }
  const copied = await copyTextToClipboardSafe(APP_PUBLIC_URL);
  showToast(copied ? 'Link copiado para compartilhar' : APP_PUBLIC_URL);
});

initTheme();
syncPrivacyButtonsUI();
initAccordions(document);
renderLucideIcons();
