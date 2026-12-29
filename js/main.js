import { setupAuth } from './auth.js';
import * as pwa from './pwa.js';
import { destroyCharts, renderCharts } from './charts.js';
import { APP_PUBLIC_URL, APP_VERSION, ENTRY_CATEGORIES, LEAVE_STAGES, STORAGE_KEYS, escapeHtml, formatDateBR, getLeaveStage, getLocalDateISO } from './config.js';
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
  submitFeedbackToCloud,
  upsertEntriesBatchToCloud,
  upsertEntryToCloud,
  validateAndNormalizeImportedEntries
} from './db.js';
import { buildCommunicationTemplates, copyElementText, getOwnerName, normalizeWhatsAppNumber } from './messages.js';
import { createModalManager } from './modals.js';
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
import { findUnionByCode, getActiveRuleSummary } from './rules-catalog.js';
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
  formatDaysFromMinutes,
  formatExpiringQuickPillLabel,
  formatHHMM,
  formatMultiplier,
  formatUrgentExpiryCardNote,
  getExpiryBadge,
  isHolidayEntry,
  isInitialBalanceEntry,
  isWriteOffEntry,
  getDebitsLabel,
  maskPrivacyDays,
  maskPrivacyHours,
  maskPrivacyTemplateText,
  suggestLeaveForUrgentHours
} from './time.js';
import {
  clearAllInlineErrors,
  closeAnimatedDropdown,
  closeAnimatedModal,
  initAccordions,
  initBackButtonClosesLayers,
  initSlidingTabsGroup,
  isLayerOpen,
  openAnimatedDropdown,
  openAnimatedModal,
  prefersReducedMotion,
  readCssMs,
  renderLucideIcons,
  setSubtleNumberValue,
  syncSlidingTabs,
  triggerInlineFieldError
} from './ui-motion.js';
import { ensureChartJs, ensureJsPdf } from './vendor-loader.js';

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
let activeMainTab = 'extrato'; // 'extrato' | 'graficos' | 'comunicacao'
let activeAnalyticsSubTab = 'simulador'; // 'simulador' | 'graficos'
let analyticsBalanceScope = 'all'; // 'all' | 'realized'
let analyticsRatioMode = 'composition'; // 'composition' | 'origin'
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
let defaultTemplatesCache = { emailTemplate: '', whatsappTemplate: '' };
let editedTemplates = {}; // textos do RH mudados pela pessoa: { text, base }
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

function formatVisibleDays(mins, dailyMins, withSuffix = false) {
  const base = formatDaysFromMinutes(mins, dailyMins);
  if (privacyMode) return maskPrivacyDays(base, withSuffix && mins >= 0);
  return withSuffix && mins >= 0 ? `${base} de folga` : base;
}

function syncPrivacyButtonsUI() {
  const iconState = privacyMode ? 'b' : 'a';
  const labelText = privacyMode ? 'Exibir valores ocultos' : 'Ocultar valores';
  const swapIds = {
    mobilePrivacyToggleBtn: 'mobilePrivacyIconSwap',
    desktopPrivacyToggleBtn: 'desktopPrivacyIconSwap'
  };
  ['mobilePrivacyToggleBtn', 'desktopPrivacyToggleBtn'].forEach((id) => {
    const btn = document.getElementById(id);
    if (!btn) return;
    btn.setAttribute('aria-pressed', String(privacyMode));
    btn.setAttribute('aria-label', labelText);
    btn.title = privacyMode ? 'Modo privacidade ativo (clique para exibir)' : 'Modo privacidade (ocultar horas)';
    const swapEl = document.getElementById(swapIds[id]);
    if (swapEl) swapEl.setAttribute('data-state', iconState);
  });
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
  showToast('Não foi possível guardar: o aparelho está sem espaço. Libere espaço e tente de novo.', { duration: 8000 });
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
  return isBrowserOffline() ? offlineMessage : 'Salvo no aparelho — enviando para a nuvem';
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

const CHANGED_ELSEWHERE = 'Este lançamento mudou em outro aparelho. Feche para manter a outra versão ou salve de novo para ficar com a sua.';
const DELETED_ELSEWHERE = 'Este lançamento foi excluído em outro aparelho. Feche para manter assim ou salve de novo para recriá-lo.';
const ARCHIVED_ELSEWHERE = 'Este lançamento já foi arquivado num ciclo encerrado e as horas dele estão no ciclo novo. Feche sem salvar; se precisar corrigir, lance só a diferença.';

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
    entry.title,
    `${sign}${formatVisibleHHMM(entry.minutes)}`,
    entry.status === 'planned' ? 'previsto' : '',
    LEAVE_STAGES[getLeaveStage(entry)]?.label.toLowerCase() || '',
    entry.type === 'credit' && entry.expiry ? `vence em ${formatDateBR(entry.expiry)}` : '',
    entry.notes ? `observação: ${entry.notes}` : ''
  ].filter(Boolean).join(' · ');
}

function describeConflict({ kind, reason, typed, current }) {
  if (kind === 'rollover') {
    return { text: 'O encerramento de ciclo feito sem internet não foi aplicado, porque houve mudanças em outro aparelho. Nenhum lançamento foi apagado. Confira o saldo e encerre o ciclo de novo.', lines: [] };
  }
  const name = `“${(current || typed)?.title || 'Lançamento'}”`;
  const text = kind === 'delete'
    ? (reason === 'changed'
      ? `${name} não foi excluído, porque foi alterado em outro aparelho. Se ainda quiser, exclua de novo.`
      : `${name} já tinha sido arquivado num ciclo encerrado em outro aparelho. Excluir não mudou o saldo do ciclo novo; veja se precisa de um ajuste.`)
    : {
      changed: `${name} foi alterado em outro aparelho, então a sua alteração não foi aplicada.`,
      deleted: `${name} foi excluído em outro aparelho, então a sua alteração não foi aplicada.`,
      archived: `${name} já tinha sido arquivado num ciclo encerrado em outro aparelho. As horas dele estão no ciclo novo, e a sua alteração não foi aplicada para não contar em dobro.`
    }[reason];
  return {
    text,
    lines: [
      current ? `Ficou assim: ${describeEntry(current)}` : '',
      typed ? `${kind === 'delete' ? 'O que você excluiu' : 'O que você tinha digitado'}: ${describeEntry(typed)}` : ''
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
    return `<li><p class="font-medium">${escapeHtml(text)}</p>${lines.map((line) => `<p>${escapeHtml(line)}</p>`).join('')}</li>`;
  }).join('');
}

document.getElementById('dismissSyncConflictBtn')?.addEventListener('click', () => {
  if (currentUser?.id) clearConflicts(currentUser.id);
  renderConflictBanner();
});

function announceConflicts() {
  renderConflictBanner();
  showToast('Uma alteração não foi aplicada: outro aparelho tinha mudado antes. Veja o aviso no topo.', { duration: 8000 });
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
  if (isBrowserOffline()) return refuse('Para virar o ciclo é preciso internet, para nada ser contado duas vezes.');
  await flushPendingSyncQueue();
  if (activeFlushRun || loadSyncQueue(user.id).length) {
    return refuse('Ainda há alterações aguardando envio. Espere a sincronização e vire o ciclo de novo.');
  }
  let data;
  try {
    if (!(await cloud.hasLiveSession())) throw new Error('sem sessão');
    data = await withTimeout(loadUserDataFromCloud(user), 20000);
  } catch {
    return refuse('Não foi possível conferir a nuvem. O ciclo não foi virado; tente de novo.');
  }
  if (currentUser?.id !== user.id) return false;
  const outdated = entriesFingerprint(data.entries) !== entriesFingerprint(entries);
  applyCloudData(data);
  if (outdated) return refuse('Havia novidades de outro aparelho. Atualizamos a tela: confira o saldo e vire o ciclo de novo.');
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
      showToast('Tudo salvo na conta', { duration: 3000 });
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
    text: 'Sincronizando...',
    dot: 'bg-amber-500',
    badge: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800/70'
  },
  pending: {
    text: 'Aguardando envio',
    dot: 'bg-amber-500',
    badge: 'bg-amber-50/90 text-amber-800 border-amber-200/80 dark:bg-amber-950/35 dark:text-amber-200 dark:border-amber-800/60'
  },
  offline: {
    text: 'Offline — dados salvos no aparelho',
    dot: 'bg-amber-500',
    badge: 'bg-amber-50/90 text-amber-800 border-amber-200/80 dark:bg-amber-950/35 dark:text-amber-200 dark:border-amber-800/60'
  },
  local: {
    text: 'Salvo neste aparelho',
    dot: 'bg-indigo-500',
    badge: 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800/70'
  },
  error: {
    text: 'Sem conexão com a nuvem',
    dot: 'bg-rose-500',
    badge: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800/70'
  },
  ok: {
    text: 'Sincronizado agora',
    dot: 'bg-emerald-500',
    badge: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/70'
  }
};

function setSyncStatus(state) {
  const pendingCount = currentUser?.id ? loadSyncQueue(currentUser.id).length : 0;
  const resolvedState = (state === 'ok' && pendingCount > 0) ? 'pending' : state;
  lastSyncState = resolvedState;
  if (resolvedState === 'ok') {
    syncAlertDismissedState = null;
  }

  const badge = document.getElementById('syncBadge');
  const dot = document.getElementById('syncDot');
  const text = document.getElementById('syncText');
  const cfg = SYNC_STATUS_STYLES[resolvedState] || SYNC_STATUS_STYLES.ok;
  const pendingSuffix = pendingCount > 0
    ? ` • ${pendingCount} ${pendingCount === 1 ? 'pendente' : 'pendentes'}`
    : '';
  const statusLabel = resolvedState === 'pending'
    ? `${pendingCount} ${pendingCount === 1 ? 'alteração pendente' : 'alterações pendentes'}`
    : `${cfg.text}${resolvedState === 'offline' ? pendingSuffix : ''}`;

  if (badge && text) {
    text.textContent = statusLabel;
    badge.title = statusLabel;
    badge.className = `sh-sync-badge sh-mobile-hide inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium border ${cfg.badge}`;
    if (dot) dot.className = `w-1.5 h-1.5 rounded-full ${cfg.dot}`;
  }

  const menuBadge = document.getElementById('userMenuSyncBadge');
  const menuDot = document.getElementById('userMenuSyncDot');
  const menuText = document.getElementById('userMenuSyncText');
  if (menuText) menuText.textContent = statusLabel;
  if (menuBadge) {
    menuBadge.className = `mt-1.5 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-medium border ${cfg.badge}`;
  }
  if (menuDot) menuDot.className = `w-1.5 h-1.5 rounded-full ${cfg.dot}`;

  const mobileAlert = document.getElementById('mobileSyncAlertBanner');
  const mobileAlertDot = document.getElementById('mobileSyncAlertDot');
  const mobileAlertText = document.getElementById('mobileSyncAlertText');
  if (mobileAlert && mobileAlertText) {
    const isAlertState = resolvedState === 'error' || resolvedState === 'offline' || resolvedState === 'pending';
    const shouldShow = isAlertState && syncAlertDismissedState !== resolvedState;
    mobileAlert.className = `sh-mobile-only px-3 py-1.5 rounded-xl border text-xs font-medium ${cfg.badge}${shouldShow ? '' : ' hidden'}`;
    mobileAlert.style.display = shouldShow ? '' : 'none';
    if (mobileAlertDot) mobileAlertDot.className = `w-1.5 h-1.5 rounded-full shrink-0 ${cfg.dot}`;
    mobileAlertText.textContent = shouldShow
      ? (resolvedState === 'error'
        ? 'Sem sincronização com a nuvem — tente novamente em instantes.'
        : resolvedState === 'pending'
          ? `${pendingCount} ${pendingCount === 1 ? 'alteração aguardando envio' : 'alterações aguardando envio'}.`
          : `Modo offline${pendingSuffix} — dados salvos no aparelho.`)
      : '';
  }
}

document.getElementById('dismissMobileSyncAlertBtn')?.addEventListener('click', () => {
  syncAlertDismissedState = lastSyncState;
  const mobileAlert = document.getElementById('mobileSyncAlertBanner');
  if (mobileAlert) {
    mobileAlert.classList.add('hidden');
    mobileAlert.style.display = 'none';
  }
});

// ==================== TEMA CLARO / ESCURO ====================
function syncThemeUiLabels() {
  const isDark = document.documentElement.classList.contains('dark');
  const menuBadge = document.getElementById('userMenuThemeBadge');
  if (menuBadge) menuBadge.textContent = isDark ? 'Escuro' : 'Claro';
  const swapState = isDark ? 'b' : 'a';
  ['authThemeIconSwap', 'menuThemeIconSwap'].forEach((id) => {
    document.getElementById(id)?.setAttribute('data-state', swapState);
  });
}

function syncThemeDocumentChrome(isDark) {
  document.documentElement.style.backgroundColor = isDark ? '#090d16' : '#f8fafc';
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) {
    themeMeta.setAttribute('content', isDark ? '#090d16' : '#4f46e5');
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
  if (!document.getElementById('tabPanel-graficos').classList.contains('hidden')) {
    renderAnalyticsTab();
  }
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
    if (!silentToast) showToast('Configuração salva neste aparelho');
    return true;
  }

  if (shouldQueueChange()) {
    if (!enqueueLocalSync({ kind: 'settings', settings: nextSettings })) return warnNotStored(undo);
    updateHeaderUserInfo();
    dispatchQueuedChange();
    renderAll();
    if (!silentToast) showToast(queuedChangeMessage('Regra salva no aparelho. Vai para a conta quando a internet voltar'));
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
      if (!silentToast) showToast('Sem internet. Regra salva no aparelho');
      return true;
    }
    undo();
    persistCurrentUserSnapshot();
    updateHeaderUserInfo();
    renderAll();
    showToast('Não foi possível salvar a regra. Nada mudou');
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
    const clearedNote = clearedFilters ? ' Filtros limpos para ele aparecer.' : '';

    if (isGuestMode && !currentUser) {
      if (!stored) return warnNotStored(undo);
      setSyncStatus('local');
      renderAll();
      showToast(`Lançamento salvo neste aparelho!${clearedNote}`);
      return true;
    }

    if (shouldQueueChange()) {
      if (!enqueueLocalSync(upsertOp(entryObj, { mode, base }))) return warnNotStored(undo);
      dispatchQueuedChange();
      renderAll();
      showToast(queuedChangeMessage('Salvo no aparelho — será enviado ao reconectar'));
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
      showToast(`Lançamento salvo${clearedNote}`);
      void flushPendingSyncQueue({ showSyncedToast: false });
      return true;
    } catch (err) {
      if (isLikelyNetworkError(err)) {
        if (!enqueueLocalSync(upsertOp(entryObj, { mode, base, tried: [entryObj] }))) return warnNotStored(undo);
        setSyncStatus('offline');
        renderAll();
        showToast('Sem internet. Lançamento salvo no aparelho');
        return true;
      }
      revertEntries(snapshot, [entryObj.id]);
      persistCurrentUserSnapshot();
      renderAll();
      showToast('Falha ao salvar na nuvem — alteração revertida');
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
      showToast('Erro ao importar para a nuvem — revertido');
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
        showToast('Este lançamento mudou em outro aparelho e não foi removido. Confira e tente de novo.', { duration: 8000 });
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
const pastPlannedCard = createPastPlannedCard({
  getEntries: () => entries,
  getAccountKey,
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
  showToast
});

// ==================== CABEÇALHO & FILTROS ====================
function updateHeaderUserInfo() {
  const displayName = settings.userName || currentUser?.user_metadata?.full_name || currentUser?.email || 'Usuário';
  const ruleLabel = getActiveRuleSummary(settings);
  document.getElementById('headerSubtitle').textContent =
    `${displayName} • ${ruleLabel} (${settings.stateUf || 'SP'}) • Jornada ${formatHHMM(settings.dailyMinutes)}`;
  const mobileRuleEl = document.getElementById('mobileRuleSummary');
  if (mobileRuleEl) {
    mobileRuleEl.textContent = `${ruleLabel} (${settings.stateUf || 'SP'}) • Jornada ${formatHHMM(settings.dailyMinutes)}/dia`;
  }

  const mgrEmailEl = document.getElementById('settingManagerEmail');
  const mgrPhoneEl = document.getElementById('settingManagerPhone');
  const mgrSummaryEl = document.getElementById('commManagerSummaryText');
  const mgrBtnEl = document.getElementById('toggleCommManagerBtn');
  if (mgrEmailEl) mgrEmailEl.value = settings.managerEmail || '';
  if (mgrPhoneEl) mgrPhoneEl.value = settings.managerPhone || '';
  const mgrParts = [
    settings.managerEmail ? settings.managerEmail : '',
    settings.managerPhone ? `WhatsApp ${settings.managerPhone}` : ''
  ].filter(Boolean);
  if (mgrSummaryEl) {
    mgrSummaryEl.textContent = mgrParts.length ? mgrParts.join(' • ') : 'Não configurado';
  }
  if (mgrBtnEl) {
    mgrBtnEl.textContent = mgrParts.length ? 'Editar' : 'Configurar';
  }

  const avatarEl = document.getElementById('headerProfileAvatar');
  const labelEl = document.getElementById('headerProfileLabel');
  if (avatarEl) avatarEl.textContent = getUserInitials(displayName, currentUser?.email || '');
  if (labelEl) labelEl.textContent = String(displayName).split(/\s+/)[0] || 'Perfil';

  const menuFullName = document.getElementById('userMenuFullName');
  const menuSubInfo = document.getElementById('userMenuSubInfo');
  if (menuFullName) menuFullName.textContent = displayName;
  if (menuSubInfo) menuSubInfo.textContent = currentUser?.email || `${ruleLabel} (${settings.stateUf || 'SP'})`;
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

function formatSimulatedDaysLabel(simDays) {
  if (simDays === 0.5) return 'Meio dia';
  if (simDays === 1) return '1 dia';
  return `${String(simDays).replace('.', ',')} dias`;
}

async function renderAnalyticsTab() {
  const analyticsPanel = document.getElementById('tabPanel-graficos');
  const hasData = entries.length > 0;
  document.getElementById('analyticsEmptyState')?.classList.toggle('hidden', hasData);
  document.getElementById('analyticsSubTabs')?.classList.toggle('hidden', !hasData);
  document.getElementById('analyticsPanel-simulador')?.classList.toggle('hidden', !hasData);
  document.getElementById('analyticsPanel-graficos')?.classList.toggle('hidden', !hasData);
  if (!hasData) {
    destroyCharts();
    renderLucideIcons(analyticsPanel);
    return;
  }

  window.requestAnimationFrame(() => {
    const subTabs = document.getElementById('analyticsSubTabs');
    const activeBtn = document.getElementById(`analyticsTabBtn-${activeAnalyticsSubTab}`);
    if (subTabs && activeBtn) syncSlidingTabs(subTabs, activeBtn, { animate: false });
  });

  if (!window.Chart) {
    await ensureChartJs().catch(() => null);
    if (activeMainTab !== 'graficos' || entries.length === 0) return;
  }

  const { chrono, remainingMap } = computeChronologicalAndFIFO(entries);
  // Mesmo nome de feriado que aparece no extrato
  const titled = chrono.map((item) => ({ ...item, title: getMobileCompactTitle(item) }));
  renderCharts(titled, remainingMap, settings, {
    balanceScope: analyticsBalanceScope,
    ratioMode: analyticsRatioMode,
    privacyMode
  });
  renderLucideIcons(analyticsPanel);
}

function updateSimulator(cachedProjectedMins = null) {
  const projectedMins = cachedProjectedMins !== null
    ? cachedProjectedMins
    : entries.reduce((acc, item) => acc + (item.type === 'credit' ? Number(item.minutes) : -Number(item.minutes)), 0);

  const dailyMins = Math.max(60, Number(settings.dailyMinutes) || 480);
  const slider = document.getElementById('simDaysSlider');
  const maxSuggestedDays = Math.max(15, Math.min(60, Math.ceil(Math.max(0, projectedMins) / dailyMins) + 5));
  slider.max = String(maxSuggestedDays);
  if (!slider.dataset.touched) {
    // Valor inicial: 1 dia, ou meio período quando o saldo não cobre um dia inteiro
    slider.value = projectedMins >= dailyMins ? '1' : '0.5';
  }
  if (parseFloat(slider.value) > maxSuggestedDays) slider.value = String(maxSuggestedDays);

  const simDays = Math.max(0.5, parseFloat(slider.value) || 1);
  const simMins = Math.round(simDays * dailyMins);
  const remainingMins = projectedMins - simMins;

  document.getElementById('simDaysValue').textContent = `${formatSimulatedDaysLabel(simDays)} (${formatVisibleHHMM(-simMins)})`;
  document.getElementById('simRemainingResult').textContent =
    `${formatVisibleHHMM(remainingMins, true)} (${formatVisibleDays(remainingMins, dailyMins)})`;
  document.getElementById('simRemainingResult').classList.toggle('is-negative', remainingMins < 0);

  const negWarning = document.getElementById('simNegativeWarning');
  if (negWarning) {
    if (remainingMins < 0) {
      negWarning.textContent = `Atenção: com essa folga você ficaria devendo ${formatVisibleHHMM(Math.abs(remainingMins))} no banco de horas.`;
      negWarning.classList.remove('hidden');
    } else {
      negWarning.classList.add('hidden');
    }
  }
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
  const typeF = document.getElementById('typeFilter').value;
  const statusF = document.getElementById('statusFilter').value;

  const hasActiveFilters = Boolean(query) || yearF !== 'all' || typeF !== 'all' || statusF !== 'all' || quickFilter !== 'all';

  const filtered = chrono.filter((item) => {
    if (yearF !== 'all' && !item.date.startsWith(`${yearF}-`)) return false;
    if (typeF !== 'all' && item.type !== typeF) return false;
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

function buildCategoryBadgeHtml(item, extraClass = 'ml-1.5') {
  if (isInitialBalanceEntry(item)) {
    return `<span class="inline-block ${extraClass} px-1.5 py-0.5 rounded text-[11px] font-medium bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">Saldo inicial</span>`;
  }
  if (isWriteOffEntry(item)) {
    return `<span class="inline-block ${extraClass} px-1.5 py-0.5 rounded text-[11px] font-medium bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">Baixa de saldo</span>`;
  }
  if (!item.category || item.category === 'manual') return '';
  const label = ENTRY_CATEGORIES[item.category]?.label || item.category;
  return `<span class="inline-block ${extraClass} px-1.5 py-0.5 rounded text-[11px] font-medium bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">${escapeHtml(label)}</span>`;
}

function buildWorkedSubtextHtml(item) {
  if (item.type !== 'credit') return '';
  const worked = Number(item.workedMinutes);
  const mult = Number(item.multiplier || 1);
  if (!worked || (worked === Number(item.minutes) && mult === 1)) return '';
  return `<div class="text-[11px] font-normal text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">Trab. ${formatVisibleHHMM(worked)} × ${formatMultiplier(mult)}</div>`;
}

function buildActionButtonsHtml(item) {
  const safeId = escapeHtml(item.id);
  const safeTitle = escapeHtml(item.title);
  const quickConfirm = item.status === 'planned'
    ? `<button type="button" data-confirm-id="${safeId}" aria-label="Confirmar ${safeTitle} como realizado" title="Marcar como realizado" class="confirm-realized-btn inline-flex items-center justify-center w-9 h-9 rounded-lg text-emerald-600 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/50 transition"><i data-lucide="check" class="w-4 h-4"></i></button>`
    : '';
  const icsBtn = item.status === 'planned'
    ? `<button type="button" data-ics-id="${safeId}" aria-label="Adicionar ${safeTitle} na agenda (.ics)" title="Baixar evento .ICS" class="ics-entry-btn inline-flex items-center justify-center w-9 h-9 rounded-lg text-sky-600 hover:bg-sky-50 dark:text-sky-400 dark:hover:bg-sky-950/50 transition"><i data-lucide="calendar-plus" class="w-4 h-4"></i></button>`
    : '';
  return `
    ${quickConfirm}
    ${icsBtn}
    <button type="button" data-edit-id="${safeId}" aria-label="Editar lançamento ${safeTitle}" title="Editar" class="edit-entry-btn inline-flex items-center justify-center w-9 h-9 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 transition">
      <i data-lucide="pencil" class="w-4 h-4"></i>
    </button>
    <button type="button" data-delete-id="${safeId}" aria-label="Excluir lançamento ${safeTitle}" title="Excluir" class="delete-entry-btn inline-flex items-center justify-center w-9 h-9 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition">
      <i data-lucide="trash-2" class="w-4 h-4"></i>
    </button>
  `;
}

function getMobileCompactCategoryLabel(item) {
  if (isInitialBalanceEntry(item)) return 'Saldo inicial';
  if (isWriteOffEntry(item)) return 'Baixa de saldo';
  const map = {
    holiday: 'Feriado trabalhado',
    overtime: 'Hora extra',
    time_off: 'Folga',
    adjustment: 'Ajuste de saldo'
  };
  if (map[item.category]) return map[item.category];
  return item.type === 'credit' ? 'Crédito' : 'Folga';
}

function getMobileCompactTitle(item) {
  const raw = String(item.title || '').trim();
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

// Verde = ganho, vermelho = folga tirada, laranja = previsto
function getEntryAmountClass(item) {
  if (item.status !== 'realized') return 'text-amber-700 dark:text-amber-400';
  return item.type === 'credit' ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400';
}

function formatMonthHeading(isoDate) {
  const [year, month] = String(isoDate).split('-');
  return `${MONTH_NAMES[Number(month) - 1] || month} ${year}`;
}

function getWeekdayShort(isoDate) {
  const [year, month, day] = String(isoDate).split('-').map(Number);
  return WEEKDAY_SHORT[new Date(year, month - 1, day).getDay()] || '';
}

/** "Previsto" ou, na folga já combinada, "Prevista, pedida" / "Prevista, aprovada". */
function getPlannedLabel(item) {
  const stage = LEAVE_STAGES[getLeaveStage(item)];
  return stage ? `Prevista, ${stage.label.toLowerCase()}` : 'Previsto';
}

function buildEntryRowHtml(item, remainingMap, todayISO) {
  const isCredit = item.type === 'credit';
  const isRealized = item.status === 'realized';
  const urgentNote = isCredit ? formatUrgentExpiryCardNote(item, remainingMap.get(item.id) ?? item.minutes, todayISO) : null;
  const indicatorColor = !isRealized ? 'bg-amber-500' : isCredit ? 'bg-emerald-500' : 'bg-rose-500';
  const displayTitle = getMobileCompactTitle(item);
  const category = getMobileCompactCategoryLabel(item);
  const urgentText = urgentNote && privacyMode ? urgentNote.text.replace(/\d{2,}:\d{2}/g, '••:••') : urgentNote?.text;
  const meta = [
    // "Folga" embaixo de "Folga compensatória" só repete
    displayTitle.toLowerCase().startsWith(category.toLowerCase()) ? '' : `<span class="truncate">${escapeHtml(category)}</span>`,
    isRealized ? '' : `<span class="sh-tag is-planned">${getPlannedLabel(item)}</span>`,
    urgentNote?.isExpired ? '<span class="sh-tag is-expired">Vencida</span>' : '',
    item.isDemo ? '<span class="sh-tag">Exemplo</span>' : ''
  ].join('');

  return `
    <button type="button" data-entry-id="${escapeHtml(item.id)}" class="mobile-entry-card">
      <span aria-hidden="true" class="sh-entry-indicator ${indicatorColor}"></span>
      <span class="sr-only">${formatDateBR(item.date)}</span>
      <span aria-hidden="true" class="sh-entry-day"><strong>${escapeHtml(item.date.slice(8, 10))}</strong>${getWeekdayShort(item.date)}</span>
      <span class="sh-entry-body">
        <span class="sh-entry-title">${escapeHtml(displayTitle)}</span>
        ${meta ? `<span class="sh-entry-meta">${meta}</span>` : ''}
        ${urgentNote ? `<span class="sh-entry-expiry ${urgentNote.isExpired ? 'is-expired' : ''}">${escapeHtml(urgentText)}</span>` : ''}
      </span>
      <span class="sh-entry-amount ${getEntryAmountClass(item)}">${formatVisibleHHMM(item.deltaMinutes, true)}</span>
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
    <section class="sh-entry-month" aria-label="${escapeHtml(formatMonthHeading(key))}">
      <h3>${escapeHtml(formatMonthHeading(key))}</h3>
      <div class="sh-entry-group">${items.map((item) => buildEntryRowHtml(item, remainingMap, todayISO)).join('')}</div>
    </section>`).join('');
}

// Mesma ordem usada no desconto das folgas: o que vence antes sai primeiro
function renderAsideDeadlines(chrono, remainingMap, todayISO) {
  const section = document.getElementById('asideDeadlines');
  const list = document.getElementById('asideDeadlinesList');
  if (!section || !list) return;
  const open = chrono
    .filter((item) => item.type === 'credit' && item.expiry && (remainingMap.get(item.id) || 0) > 0)
    .sort((a, b) => a.expiry.localeCompare(b.expiry))
    .slice(0, 4);
  section.classList.toggle('hidden', open.length === 0);
  list.innerHTML = open.map((item) => {
    const isExpired = item.expiry < todayISO;
    return `
      <li>
        <span class="sh-entry-body">
          <span class="sh-entry-title">${escapeHtml(getMobileCompactTitle(item))}</span>
          <span class="sh-entry-expiry ${isExpired ? 'is-expired' : 'is-neutral'}">${isExpired ? 'Venceu' : 'Vence'} em ${formatDateBR(item.expiry)}</span>
        </span>
        <span class="sh-entry-amount text-slate-800 dark:text-slate-200">${formatVisibleHHMM(remainingMap.get(item.id))}</span>
      </li>`;
  }).join('');
}

function syncMobileFilterIndicators() {
  const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
  const fieldsToCheck = isMobile
    ? ['yearFilter']
    : ['yearFilter', 'typeFilter', 'statusFilter'];
  const activeCount = fieldsToCheck
    .filter((id) => (document.getElementById(id)?.value || 'all') !== 'all').length;
  const badge = document.getElementById('mobileFilterBadge');
  const toggleBtn = document.getElementById('mobileFilterToggleBtn');
  if (badge) {
    badge.textContent = String(activeCount);
    badge.classList.toggle('hidden', activeCount === 0);
  }
  if (toggleBtn) {
    toggleBtn.classList.toggle('border-indigo-400', activeCount > 0);
    toggleBtn.classList.toggle('bg-indigo-50/80', activeCount > 0);
    toggleBtn.classList.toggle('dark:border-indigo-700', activeCount > 0);
    toggleBtn.classList.toggle('dark:bg-indigo-950/40', activeCount > 0);
  }

  const searchRow = document.getElementById('mobileSearchRow');
  const searchBtn = document.getElementById('mobileSearchToggleBtn');
  const hasQuery = Boolean(document.getElementById('searchInput')?.value.trim());
  if (hasQuery && searchRow && isMobile) {
    searchRow.classList.add('is-open');
  }
  const searchActive = Boolean(searchRow?.classList.contains('is-open')) || hasQuery;
  if (searchBtn) {
    searchBtn.setAttribute('aria-expanded', String(Boolean(searchRow?.classList.contains('is-open'))));
    searchBtn.classList.toggle('border-indigo-400', searchActive);
    searchBtn.classList.toggle('bg-indigo-50/80', searchActive);
    searchBtn.classList.toggle('dark:border-indigo-700', searchActive);
    searchBtn.classList.toggle('dark:bg-indigo-950/40', searchActive);
  }
}

function syncSearchClearBtnUI() {
  const input = document.getElementById('searchInput');
  const btn = document.getElementById('clearSearchBtn');
  if (!input || !btn) return;
  btn.classList.toggle('is-visible', Boolean(input.value));
}

function syncSearchPlaceholder() {
  const input = document.getElementById('searchInput');
  if (!input) return;
  input.placeholder = window.innerWidth < 768
    ? 'Buscar...'
    : 'Buscar lançamento';
}

// ==================== RENDERIZAÇÃO PRINCIPAL ====================
function renderAll() {
  populateYearFilterOptions();
  syncSearchClearBtnUI();
  syncMobileFilterIndicators();
  const { chrono, remainingMap, urgentItems, summary, filtered, hasActiveFilters } = getFilteredEntriesState();
  const todayISO = getLocalDateISO();
  renderedDay = todayISO;
  renderedChronoById = new Map(chrono.map((item) => [item.id, item]));
  renderedRemainingMap = remainingMap;
  pushNotices?.scheduleSync();

  const prevRealizedMins = lastRenderedRealizedMinutes;
  const nextRealizedText = formatVisibleHHMM(summary.realizedMinutes, true);
  const realizedEl = document.getElementById('kpiRealizedHours');
  if (summary.realizedMinutes > 0) {
    realizedEl.className = 'sh-kpi-value t-subtle-number text-2xl sm:text-3xl font-extrabold font-mono tabular-nums text-emerald-600 dark:text-emerald-400';
  } else if (summary.realizedMinutes < 0) {
    realizedEl.className = 'sh-kpi-value t-subtle-number text-2xl sm:text-3xl font-extrabold font-mono tabular-nums text-rose-600 dark:text-rose-400';
  } else {
    realizedEl.className = 'sh-kpi-value t-subtle-number text-2xl sm:text-3xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white';
  }
  setSubtleNumberValue(realizedEl, nextRealizedText, prevRealizedMins, summary.realizedMinutes);
  document.getElementById('kpiRealizedDays').textContent = formatVisibleDays(summary.realizedMinutes, settings.dailyMinutes);

  const projEl = document.getElementById('kpiProjectedHours');
  projEl.textContent = formatVisibleHHMM(summary.projectedMinutes, true);
  if (summary.projectedMinutes < 0) {
    projEl.className = 'sh-kpi-value text-2xl sm:text-3xl font-extrabold font-mono tabular-nums text-rose-600 dark:text-rose-400';
  } else if (summary.projectedMinutes > 0) {
    projEl.className = 'sh-kpi-value text-2xl sm:text-3xl font-extrabold font-mono tabular-nums text-indigo-600 dark:text-indigo-400';
  } else {
    projEl.className = 'sh-kpi-value text-2xl sm:text-3xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white';
  }
  document.getElementById('kpiProjectedDays').textContent = formatVisibleDays(summary.projectedMinutes, settings.dailyMinutes);
  const plannedCreditsKpi = summary.creditsMinutes - summary.realizedCreditsMinutes;
  const plannedDebitsKpi = summary.debitsMinutes - summary.realizedDebitsMinutes;
  document.getElementById('kpiCreditsHours').textContent = formatVisibleHHMM(summary.realizedCreditsMinutes, true);
  document.getElementById('kpiCreditsCount').textContent = plannedCreditsKpi > 0
    ? `${formatVisibleHHMM(plannedCreditsKpi, true)} previsto`
    : `${summary.creditsCount} ${summary.creditsCount === 1 ? 'lançamento' : 'lançamentos'}`;
  document.getElementById('kpiDebitsHours').textContent = formatVisibleHHMM(-summary.realizedDebitsMinutes, false);
  document.getElementById('kpiDebitsCount').textContent = plannedDebitsKpi > 0
    ? `${formatVisibleHHMM(-plannedDebitsKpi, false)} previsto`
    : `${summary.debitsCount} ${summary.debitsCount === 1 ? 'lançamento' : 'lançamentos'}`;
  const debitsLabel = getDebitsLabel(entries);
  document.getElementById('kpiDebitsLabel').textContent = debitsLabel;
  document.getElementById('heroDebitsLabel').textContent = `${debitsLabel}:`;
  document.getElementById('kpiJourneyLabel').textContent = `${formatHHMM(settings.dailyMinutes)}/dia`;

  // Hero Card Unificado Mobile
  const heroRealizedEl = document.getElementById('heroRealizedHours');
  const heroDaysEl = document.getElementById('heroRealizedDays');
  if (heroRealizedEl) {
    if (summary.realizedMinutes > 0) {
      heroRealizedEl.className = 't-subtle-number sh-hero-value font-extrabold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 tracking-tight';
    } else if (summary.realizedMinutes < 0) {
      heroRealizedEl.className = 't-subtle-number sh-hero-value font-extrabold font-mono tabular-nums text-rose-600 dark:text-rose-400 tracking-tight';
    } else {
      heroRealizedEl.className = 't-subtle-number sh-hero-value font-extrabold font-mono tabular-nums text-slate-900 dark:text-white tracking-tight';
    }
    setSubtleNumberValue(heroRealizedEl, nextRealizedText, prevRealizedMins, summary.realizedMinutes);
  }
  lastRenderedRealizedMinutes = summary.realizedMinutes;
  if (heroDaysEl) {
    heroDaysEl.textContent = formatVisibleDays(summary.realizedMinutes, settings.dailyMinutes, true);
    heroDaysEl.className = summary.realizedMinutes < 0
      ? 'text-xs font-semibold px-2 py-0.5 rounded-md bg-rose-50 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300 tabular-nums'
      : 'text-xs font-semibold px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300 tabular-nums';
  }
  const heroProjHoursEl = document.getElementById('heroProjectedHours');
  if (heroProjHoursEl) heroProjHoursEl.textContent = formatVisibleHHMM(summary.projectedMinutes, true);
  const heroCreditsEl = document.getElementById('heroCreditsHours');
  const heroDebitsEl = document.getElementById('heroDebitsHours');
  if (heroCreditsEl) heroCreditsEl.textContent = formatVisibleHHMM(summary.realizedCreditsMinutes, true);
  if (heroDebitsEl) heroDebitsEl.textContent = formatVisibleHHMM(-summary.realizedDebitsMinutes, false);
  // Previstos ficam em linha própria para que entradas − folgas tiradas feche com o saldo atual
  const plannedCredits = summary.creditsMinutes - summary.realizedCreditsMinutes;
  const plannedDebits = summary.debitsMinutes - summary.realizedDebitsMinutes;
  document.getElementById('heroPlannedRow')?.classList.toggle('hidden', plannedCredits <= 0 && plannedDebits <= 0);
  const plannedCreditsEl = document.getElementById('heroPlannedCreditsHours');
  const plannedDebitsEl = document.getElementById('heroPlannedDebitsHours');
  if (plannedCreditsEl) {
    plannedCreditsEl.textContent = formatVisibleHHMM(plannedCredits, true);
    plannedCreditsEl.classList.toggle('hidden', plannedCredits <= 0);
  }
  if (plannedDebitsEl) {
    plannedDebitsEl.textContent = formatVisibleHHMM(-plannedDebits, false);
    plannedDebitsEl.classList.toggle('hidden', plannedDebits <= 0);
  }

  const secHoursEl = document.getElementById('mobileSecondaryBalanceHours');
  const secDaysEl = document.getElementById('mobileSecondaryBalanceDays');
  if (secHoursEl) {
    secHoursEl.textContent = formatVisibleHHMM(summary.realizedMinutes, true);
    secHoursEl.className = summary.realizedMinutes > 0
      ? 'font-mono font-bold text-emerald-700 dark:text-emerald-400'
      : summary.realizedMinutes < 0
        ? 'font-mono font-bold text-rose-600 dark:text-rose-400'
        : 'font-mono font-bold text-slate-900 dark:text-white';
  }
  if (secDaysEl) {
    secDaysEl.textContent = formatVisibleDays(summary.realizedMinutes, settings.dailyMinutes);
  }

  const alertSummary = buildExpiryAlertSummary(urgentItems, {
    isFilteredExpiring: quickFilter === 'expiring',
    summaryProjectedMinutes: summary.projectedMinutes,
    openMinutes: summary.openMinutes
  });
  const alertBanner = document.getElementById('expiryAlertBanner');
  if (alertSummary && alertBanner) {
    alertBanner.className = `sh-hero-alert is-${alertSummary.tone}`;
    alertBanner.setAttribute('aria-pressed', String(quickFilter === 'expiring'));

    const iconWrap = document.getElementById('expiryAlertIconWrap');
    if (iconWrap) {
      const iconName = alertSummary.tone === 'filtered' ? 'filter' : 'alert-triangle';
      iconWrap.innerHTML = `<i data-lucide="${iconName}" class="w-4 h-4"></i>`;
    }
    const textEl = document.getElementById('expiryAlertText');
    if (textEl) {
      textEl.textContent = privacyMode
        ? alertSummary.text.replace(/\d{2,}:\d{2}/g, '••:••')
        : alertSummary.text;
    }
    const actionEl = document.getElementById('expiryAlertActionLabel');
    if (actionEl) {
      actionEl.textContent = alertSummary.actionLabel;
    }
  } else if (alertBanner) {
    alertBanner.className = 'hidden';
  }
  suggestedLeave = alertSummary
    ? suggestLeaveForUrgentHours(urgentItems, chrono, {
      dailyMinutes: settings.dailyMinutes,
      todayISO,
      isHoliday: (iso) => Boolean(getHolidayNameForDate(iso, settings.stateUf || 'SP'))
    })
    : null;
  const scheduleBtn = document.getElementById('expiryScheduleBtn');
  if (scheduleBtn) scheduleBtn.className = suggestedLeave ? `sh-hero-alert-action is-${alertSummary.hasExpired ? 'expired' : 'warning'}` : 'hidden';

  syncExpiringQuickPill(alertSummary);
  pastPlannedCard.render();
  renderAsideDeadlines(chrono, remainingMap, todayISO);

  document.getElementById('clearFiltersBtn').classList.toggle('hidden', !hasActiveFilters);

  const visibleRows = sortAscending ? filtered : [...filtered].reverse();
  const pagedRows = visibleRows.slice(0, entriesVisibleLimit);
  const remainingHiddenCount = Math.max(0, visibleRows.length - pagedRows.length);
  const paginationBar = document.getElementById('entriesPaginationBar');
  const loadMoreBtn = document.getElementById('loadMoreEntriesBtn');

  document.getElementById('filterCounter').textContent =
    `${visibleRows.length} de ${chrono.length} ${chrono.length === 1 ? 'lançamento' : 'lançamentos'}`;
  const mobileCountEl = document.getElementById('mobileListCount');
  if (mobileCountEl) {
    mobileCountEl.textContent = hasActiveFilters
      ? `(${visibleRows.length}/${chrono.length})`
      : `(${visibleRows.length})`;
  }

  const tbody = document.getElementById('entriesTableBody');
  const mobileContainer = document.getElementById('mobileCardsContainer');
  const emptyState = document.getElementById('emptyState');
  const emptyOnboarding = document.getElementById('emptyOnboarding');
  const emptyFiltered = document.getElementById('emptyFiltered');

  // Sem lançamentos não há o que filtrar: mostra só as opções para começar
  document.getElementById('tabPanel-extrato')?.classList.toggle('sh-no-entries', chrono.length === 0 && !hasActiveFilters);

  if (visibleRows.length === 0) {
    tbody.innerHTML = '';
    mobileContainer.innerHTML = '';
    paginationBar?.classList.add('hidden');
    emptyState.classList.remove('hidden');
    if (emptyOnboarding && emptyFiltered) {
      emptyOnboarding.classList.toggle('hidden', chrono.length > 0);
      emptyFiltered.classList.toggle('hidden', chrono.length === 0);
    }
  } else {
    emptyState.classList.add('hidden');

    tbody.innerHTML = pagedRows.map((item) => {
      const isCredit = item.type === 'credit';
      const isRealized = item.status === 'realized';
      const remMins = remainingMap.get(item.id) ?? item.minutes;
      const expInfo = isCredit ? getExpiryBadge(item.expiry, remMins, todayISO, item.minutes) : { label: '—', badgeClass: 'text-slate-400' };
      const expLabel = privacyMode && item.expiry
        ? `${formatDateBR(item.expiry)}${expInfo.isExpired ? ' (Vencido)' : ''}`
        : expInfo.label;
      const multTag = isCredit && item.multiplier && Number(item.multiplier) !== 1
        ? `<span class="text-xs font-mono text-indigo-600 dark:text-indigo-400 ml-1">(${formatMultiplier(item.multiplier)})</span>`
        : '';
      const catBadge = buildCategoryBadgeHtml(item);
      const workedSub = buildWorkedSubtextHtml(item);

      return `
        <tr class="hover:bg-slate-50/90 dark:hover:bg-slate-800/40 transition group">
          <td class="py-3.5 px-4 font-mono text-xs font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap tabular-nums">${formatDateBR(item.date)}</td>
          <td class="py-3.5 px-4">
            <div class="font-semibold text-slate-900 dark:text-white flex items-center flex-wrap gap-y-1">
              <span>${escapeHtml(getMobileCompactTitle(item))}</span>${catBadge}
            </div>
            ${item.notes ? `<div class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">${escapeHtml(item.notes)}</div>` : ''}
          </td>
          <td class="py-3.5 px-4 whitespace-nowrap">
            <span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium ${isRealized ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300' : 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'}">
              <span class="w-1.5 h-1.5 rounded-full ${isRealized ? 'bg-emerald-500' : 'bg-amber-500'}"></span>
              ${isRealized ? 'Realizado' : getPlannedLabel(item)}
            </span>
          </td>
          <td class="py-3.5 px-4 text-right font-mono text-xs font-bold tabular-nums whitespace-nowrap ${getEntryAmountClass(item)}">
            <div>${formatVisibleHHMM(item.deltaMinutes, true)}${multTag}</div>
            ${workedSub}
          </td>
          <td class="py-3.5 px-4 text-right font-mono text-xs font-bold tabular-nums whitespace-nowrap text-slate-800 dark:text-slate-200">
            ${formatVisibleHHMM(item.runningMinutes, true)}
          </td>
          <td class="py-3.5 px-4 whitespace-nowrap">
            ${isCredit && item.expiry
          ? `<span class="inline-block px-2 py-0.5 rounded-md border text-xs font-medium tabular-nums ${expInfo.badgeClass}">${escapeHtml(expLabel)}</span>`
          : '<span class="text-xs text-slate-400">—</span>'}
          </td>
          <td class="py-3.5 px-4 text-right whitespace-nowrap">
            <div class="inline-flex items-center gap-1">
              ${buildActionButtonsHtml(item)}
            </div>
          </td>
        </tr>
      `;
    }).join('');

    mobileContainer.innerHTML = buildEntryMonthsHtml(pagedRows, remainingMap, todayISO);

    if (paginationBar && loadMoreBtn) {
      paginationBar.classList.toggle('hidden', remainingHiddenCount === 0);
      if (remainingHiddenCount > 0) {
        loadMoreBtn.textContent = `Ver mais lançamentos (restam ${remainingHiddenCount})`;
      }
    }
  }

  const hasAnyEntries = chrono.length > 0;
  document.getElementById('commEmptyState')?.classList.toggle('hidden', hasAnyEntries);
  document.getElementById('commChannelTabs')?.classList.toggle('hidden', !hasAnyEntries);
  document.getElementById('commChannelsGrid')?.classList.toggle('hidden', !hasAnyEntries);
  if (hasAnyEntries && activeMainTab === 'comunicacao') {
    window.requestAnimationFrame(() => syncCommChannelPill(false));
  }

  renderConflictBanner();
  extrasPanel?.render();
  updateSimulator(summary.projectedMinutes);
  const { emailText, whatsappText } = buildCommunicationTemplates(chrono, settings);
  defaultTemplatesCache = { emailTemplate: emailText, whatsappTemplate: whatsappText };
  showTemplateText('emailTemplate');
  showTemplateText('whatsappTemplate');

  if (!document.getElementById('tabPanel-graficos').classList.contains('hidden')) {
    renderAnalyticsTab();
  }
  renderLucideIcons(document.getElementById('tabPanel-extrato'));
}

function getCurrentTemplateRaw(templateId) {
  return editedTemplates[templateId]?.text ?? defaultTemplatesCache[templateId] ?? '';
}

function getVisibleTemplateText(templateId) {
  const raw = getCurrentTemplateRaw(templateId);
  return privacyMode ? maskPrivacyTemplateText(raw) : raw;
}

// Nunca troca o texto que a pessoa mudou; se o resumo mudou depois, avisa abaixo do campo
function showTemplateText(templateId) {
  const el = document.getElementById(templateId);
  if (!el) return;
  el.value = getVisibleTemplateText(templateId);
  // Com os valores ocultos o campo mostra "••", que não pode virar texto da mensagem
  el.readOnly = privacyMode;
  el.title = privacyMode ? 'Mostre os valores para editar o texto' : '';
  syncTemplateResetButton(templateId);
}

function getOutboundTemplateText(templateId) {
  const el = document.getElementById(templateId);
  if (!el) return '';
  if (privacyMode && el.value === getVisibleTemplateText(templateId)) {
    return getCurrentTemplateRaw(templateId) || el.value;
  }
  return el.value ?? '';
}

function syncTemplateResetButton(templateId) {
  const resetBtn = document.querySelector(`[data-for-template="${templateId}"]`);
  if (!resetBtn) return;
  const edited = editedTemplates[templateId];
  resetBtn.classList.toggle('hidden', !edited);
  resetBtn.classList.toggle('inline-flex', Boolean(edited));
  document.getElementById(`${templateId}Stale`)?.classList.toggle('hidden', !edited || edited.base === defaultTemplatesCache[templateId]);
}

// ==================== DELEGAÇÃO DE AÇÕES NO EXTRATO ====================
async function handleConfirmRealized(id, btn) {
  if (!btn || btn.dataset.busy === '1' || !hasActiveWorkspace()) return;
  const target = entries.find((e) => e.id === id);
  if (!target || target.status === 'realized') return;
  if (target.date > getLocalDateISO()) {
    const proceed = await modals.confirmDialog({
      title: 'Essa data ainda não chegou',
      message: `"${target.title}" está marcado para ${formatDateBR(target.date)}. Quer marcar como realizado mesmo assim?`,
      confirmText: 'Marcar mesmo assim',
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
    showToast('Este lançamento mudou em outro aparelho. Atualizamos a tela: confira antes de confirmar.', { duration: 7000 });
    return;
  }

  const snapshot = [...entries];
  const updated = { ...target, status: 'realized' };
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
    showToast(`"${updated.title}" marcado como realizado`);
    delete btn.dataset.busy;
    btn.disabled = false;
    return;
  }

  const change = { mode: 'edit', base: target.updatedAt };
  if (shouldQueueChange()) {
    if (!enqueueLocalSync(upsertOp(updated, change))) return warnNotStored(undo);
    dispatchQueuedChange();
    renderAll();
    showToast(`"${updated.title}" confirmado no aparelho`);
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
      showToast('Este lançamento mudou em outro aparelho. Atualizamos a tela: confira antes de confirmar.', { duration: 7000 });
      return;
    }
    adoptVersions({ [id]: result.version });
    clearSyncedQueueOps((op) => op.kind !== 'settings' && (op.id === updated.id || op.entry?.id === updated.id));
    showToast(`"${updated.title}" marcado como realizado`);
    void flushPendingSyncQueue({ showSyncedToast: false });
  } catch (err) {
    if (isLikelyNetworkError(err)) {
      if (!enqueueLocalSync(upsertOp(updated, { ...change, tried: [updated] }))) return warnNotStored(undo);
      setSyncStatus('offline');
      showToast('Sem internet. Confirmação salva no aparelho');
    } else {
      revertEntries(snapshot, [id]);
      persistCurrentUserSnapshot();
      renderAll();
      showToast('Erro ao confirmar na nuvem — alteração revertida');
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
    showToast('Restaurado só nesta tela: o aparelho está sem espaço. Libere espaço antes de fechar o app.', { duration: 8000 });
  };

  if (isGuestMode && !currentUser) {
    if (!stored) return warnOnlyOnScreen();
    setSyncStatus('local');
    renderAll();
    showToast('Lançamento restaurado');
    return;
  }

  if (shouldQueueChange()) {
    // O conteúdo de antes da exclusão identifica o lançamento mesmo sem a versão do banco
    if (!enqueueLocalSync(upsertOp(deletedItem, { ...change, tried: [deletedItem] }))) return warnOnlyOnScreen();
    dispatchQueuedChange();
    renderAll();
    showToast('Lançamento restaurado no aparelho');
    return;
  }

  renderAll();
  try {
    const result = await keepWhileSending([upsertOp(deletedItem, { ...change, tried: [deletedItem] })],
      () => cloud.saveEntryChecked(currentUser.id, deletedItem, setSyncStatus, change));
    if (result.archived) refreshSoon();
    if (result.status === 'conflict') {
      await syncAfterRefusal(deletedItem.id, result.current);
      showToast('Este lançamento mudou em outro aparelho. Atualizamos a tela.', { duration: 7000 });
      return;
    }
    adoptVersions({ [deletedItem.id]: result.version });
    clearSyncedQueueOps((op) => op.kind !== 'settings' && (op.id === deletedItem.id || op.entry?.id === deletedItem.id));
    showToast('Lançamento restaurado');
  } catch (err) {
    if (isLikelyNetworkError(err)) {
      if (!enqueueLocalSync(upsertOp(deletedItem, { ...change, tried: [deletedItem] }))) return warnOnlyOnScreen();
      setSyncStatus('offline');
      showToast('Sem internet. Lançamento restaurado no aparelho');
    } else {
      entries = entries.filter((x) => x.id !== deletedItem.id);
      persistCurrentUserSnapshot();
      renderAll();
      showToast('Erro ao restaurar lançamento na nuvem');
    }
  }
}

/** "Desfazer" de lançamentos recém-criados: mesma exclusão de sempre, sem perguntar. */
async function undoNewEntries(ids) {
  for (const id of ids) await handleDeleteEntry(id, { ask: false });
  const left = entries.filter((e) => ids.includes(e.id)).length;
  showToast(left ? `Não deu para desfazer ${left} de ${ids.length}. Tente excluir pelo extrato.` : 'Desfeito');
}

async function handleDeleteEntry(id, { ask = true } = {}) {
  const item = entries.find((e) => e.id === id);
  if (!item || !hasActiveWorkspace()) return;

  const confirmed = !ask || await modals.confirmDialog({
    title: 'Excluir lançamento?',
    message: `Deseja realmente excluir "${item.title}" (${formatDateBR(item.date)} • ${formatVisibleHHMM(item.minutes)})?`,
    confirmText: 'Sim, excluir',
    cancelText: 'Cancelar',
    variant: 'danger'
  });
  if (!confirmed) return;

  const deletedItem = { ...item };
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
    showToast(`"${deletedItem.title}" excluído`, undoToastOpts);
    return;
  }

  if (shouldQueueChange()) {
    if (!enqueueLocalSync(op)) return warnNotStored(undo);
    dispatchQueuedChange();
    renderAll();
    showToast(`"${deletedItem.title}" excluído${isBrowserOffline() ? ' (offline)' : ''}`, undoToastOpts);
    return;
  }

  renderAll();
  try {
    const result = await keepWhileSending([{ ...op, maybeSent: true }], () => cloud.deleteEntryChecked(currentUser.id, id, setSyncStatus, op));
    if (result.status === 'conflict') {
      revertEntries(snapshot, [id]);
      await syncAfterRefusal(id, result.current);
      showToast('Este lançamento mudou em outro aparelho e não foi excluído. Confira e, se ainda quiser, exclua de novo.', { duration: 9000 });
      return;
    }
    clearSyncedQueueOps((o) => o.kind !== 'settings' && (o.id === id || o.entry?.id === id));
    if (result.missing && (await cloud.fetchArchivedEntries(currentUser.id)).has(id)) {
      // Sem "Desfazer": recriar contaria em dobro
      await refreshFromCloud({ force: true });
      showToast('Este lançamento já estava arquivado num ciclo encerrado; as horas dele seguem no ciclo novo.', { duration: 9000 });
      return;
    }
    showToast(`"${deletedItem.title}" excluído`, undoToastOpts);
    void flushPendingSyncQueue({ showSyncedToast: false });
  } catch (err) {
    if (isLikelyNetworkError(err)) {
      if (!enqueueLocalSync({ ...op, maybeSent: true })) return warnNotStored(undo);
      setSyncStatus('offline');
      showToast(`"${deletedItem.title}" excluído no aparelho (sem internet)`, undoToastOpts);
    } else {
      revertEntries(snapshot, [id]);
      persistCurrentUserSnapshot();
      renderAll();
      showToast('Erro ao excluir — lançamento restaurado');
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
    throw new Error('Não foi possível abrir a exportação. Confira a internet e tente de novo.');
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
    showToast(err.message || 'Erro ao gerar PDF');
  }
}

/** Salva eventos na agenda. buildEvents recebe o módulo de exportação e devolve a lista. */
async function saveToCalendar(buildEvents, filename, doneMessage = 'Lembrete pronto para abrir na agenda') {
  try {
    const exporter = await loadExporter();
    const events = buildEvents(exporter);
    exporter.downloadIcsEvents(events, filename);
    showToast(typeof doneMessage === 'function' ? doneMessage(events) : doneMessage);
  } catch (err) {
    showToast(err.message || 'Não há folga prevista nem prazo em aberto para a agenda.');
  }
}

// O lembrete usa o que resta do crédito, não o total ganho
async function saveEntryToCalendar(entry) {
  await saveToCalendar((exporter) => {
    const events = exporter.buildCalendarEventsFromEntries([entry], renderedRemainingMap, settings);
    if (!events.length) throw new Error('Essas horas já foram usadas ou venceram. Não há o que lembrar.');
    return events;
  }, `saldohoras-${entry.date}.ics`);
}

function handleEntryActionClick(e) {
  const confirmBtn = e.target.closest('.confirm-realized-btn');
  if (confirmBtn) {
    handleConfirmRealized(confirmBtn.dataset.confirmId, confirmBtn);
    return;
  }
  const icsBtn = e.target.closest('.ics-entry-btn');
  if (icsBtn) {
    const target = entries.find((item) => item.id === icsBtn.dataset.icsId);
    if (target) {
      saveEntryToCalendar(target);
    }
    return;
  }
  const editBtn = e.target.closest('.edit-entry-btn');
  if (editBtn) {
    const target = entries.find((item) => item.id === editBtn.dataset.editId);
    if (target) modals.openEntryModal(target, true);
    return;
  }
  const delBtn = e.target.closest('.delete-entry-btn');
  if (delBtn) {
    handleDeleteEntry(delBtn.dataset.deleteId);
  }
}

function closeEntryDetailModal() {
  const modal = document.getElementById('entryDetailModal');
  if (!modal || !isLayerOpen(modal)) return;
  closeAnimatedModal(modal);
  activeDetailEntryId = null;
  modals.restoreLastFocus();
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
  document.getElementById('entryDetailStatusBadge').textContent = current.status === 'realized' ? 'Realizado' : getPlannedLabel(current);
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
  const fullCategory = ENTRY_CATEGORIES[item.category]?.label || ENTRY_CATEGORIES.manual.label;
  const remMins = renderedRemainingMap.get(item.id) ?? item.minutes;

  document.getElementById('entryDetailTitle').textContent = getMobileCompactTitle(item) || 'Detalhes do lançamento';
  document.getElementById('entryDetailSubtitle').textContent = `${getMobileCompactCategoryLabel(item)} • ${formatDateBR(item.date)}`;

  const statusBadge = document.getElementById('entryDetailStatusBadge');
  statusBadge.textContent = isRealized ? 'Realizado' : getPlannedLabel(item);
  statusBadge.className = isRealized
    ? 'px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
    : 'px-2 py-0.5 rounded-full text-xs font-semibold bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300';

  document.getElementById('entryDetailTypeLabel').textContent = isCredit ? 'Crédito no banco' : 'Folga / saída';
  const deltaEl = document.getElementById('entryDetailDelta');
  deltaEl.textContent = formatVisibleHHMM(deltaMins, true);
  deltaEl.className = `text-2xl font-extrabold font-mono tabular-nums ${isCredit ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`;

  document.getElementById('entryDetailRunning').textContent = formatVisibleHHMM(item.runningMinutes ?? 0, true);
  document.getElementById('entryDetailDate').textContent = formatDateBR(item.date);
  document.getElementById('entryDetailCategory').textContent = fullCategory;

  const calcTextEl = document.getElementById('entryDetailCalcText');
  const calcRowEl = document.getElementById('entryDetailCalcRow');
  calcRowEl.classList.toggle('hidden', !isCredit);
  calcRowEl.classList.toggle('flex', isCredit);
  if (isCredit) {
    const worked = Number(item.workedMinutes) > 0 ? Number(item.workedMinutes) : Number(item.minutes);
    const mult = Number(item.multiplier || 1);
    calcTextEl.textContent = `Trabalhado ${formatVisibleHHMM(worked)} × ${formatMultiplier(mult)}`;
  }

  const expiryRow = document.getElementById('entryDetailExpiryRow');
  const expiryText = document.getElementById('entryDetailExpiryText');
  const showExpiry = isCredit && Boolean(item.expiry);
  const expInfo = showExpiry ? getExpiryBadge(item.expiry, remMins, todayISO, item.minutes) : null;
  expiryRow.classList.toggle('hidden', !showExpiry);
  expiryRow.classList.toggle('flex', showExpiry);
  if (showExpiry && expInfo) {
    const expBadgeLabel = privacyMode
      ? (expInfo.isExpired ? 'Vencido' : 'Prazo ativo')
      : expInfo.label;
    expiryText.textContent = `${formatDateBR(item.expiry)} (${expBadgeLabel})`;
  }

  const notesRow = document.getElementById('entryDetailNotesRow');
  const notesText = document.getElementById('entryDetailNotesText');
  const hasNotes = Boolean(item.notes && String(item.notes).trim());
  notesRow.classList.toggle('hidden', !hasNotes);
  notesText.textContent = hasNotes ? item.notes : '';

  syncDetailLeaveStage(item);

  const plannedBox = document.getElementById('entryDetailPlannedActions');
  plannedBox.classList.toggle('hidden', isRealized);
  plannedBox.classList.toggle('grid', !isRealized);

  const canWriteOff = Boolean(isCredit && remMins > 0 && (expInfo?.isExpired || expInfo?.isAlert));
  const writeOffBtn = document.getElementById('entryDetailWriteOffBtn');
  if (writeOffBtn) {
    writeOffBtn.classList.toggle('hidden', !canWriteOff);
    writeOffBtn.classList.toggle('flex', canWriteOff);
  }

  openAnimatedModal(modal);
  renderLucideIcons(modal);
}

document.getElementById('entriesTableBody').addEventListener('click', handleEntryActionClick);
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
function syncExpiringQuickPill(alertSummary) {
  const expPill = document.getElementById('pill-expiring');
  const allPill = document.getElementById('pill-all');
  const clearBtn = document.getElementById('clearFiltersBtn');
  const labelEl = document.getElementById('pillExpiringLabel');
  const dotEl = document.getElementById('pillExpiringDot');
  if (!expPill) return;

  const hasUrgent = Boolean(alertSummary && alertSummary.count > 0);
  if (hasUrgent) {
    if (labelEl) labelEl.textContent = formatExpiringQuickPillLabel(alertSummary);
    expPill.classList.remove('hidden');
    expPill.classList.add('inline-flex');
    if (allPill && expPill.previousElementSibling !== allPill) {
      allPill.after(expPill);
    }
    if (dotEl) {
      const isActive = quickFilter === 'expiring';
      dotEl.className = alertSummary.hasExpired
        ? `w-1.5 h-1.5 rounded-full shrink-0 ${isActive ? 'bg-rose-200' : 'bg-rose-500'}`
        : `w-1.5 h-1.5 rounded-full shrink-0 ${isActive ? 'bg-amber-200' : 'bg-amber-500'}`;
    }
  } else {
    expPill.classList.add('hidden');
    expPill.classList.remove('inline-flex');
    if (clearBtn && expPill.nextElementSibling !== clearBtn) {
      clearBtn.before(expPill);
    }
  }
}

function setQuickPillVisual(filterName) {
  const inactiveClasses = ['bg-slate-100', 'text-slate-600', 'hover:bg-slate-200', 'dark:bg-slate-800', 'dark:text-slate-300', 'dark:hover:bg-slate-700'];
  const activeClasses = ['bg-indigo-600', 'text-white'];
  document.querySelectorAll('.quick-pill').forEach((btn) => {
    const isSelected = btn.id === `pill-${filterName}`;
    btn.classList.remove(...(isSelected ? inactiveClasses : activeClasses));
    btn.classList.add(...(isSelected ? activeClasses : inactiveClasses));
  });
}

function applyQuickFilter(filterName) {
  quickFilter = filterName;
  entriesVisibleLimit = ENTRIES_PAGE_SIZE;
  if (filterName !== 'all') {
    const tf = document.getElementById('typeFilter');
    const sf = document.getElementById('statusFilter');
    if (tf) tf.value = 'all';
    if (sf) sf.value = 'all';
  }
  setQuickPillVisual(filterName);
  renderAll();
  const activePill = document.getElementById(`pill-${filterName}`);
  if (activePill && !activePill.classList.contains('hidden')) {
    activePill.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', inline: 'nearest', block: 'nearest' });
  }
}

function switchAnalyticsSubTab(subTab, { animate = true } = {}) {
  activeAnalyticsSubTab = subTab === 'graficos' ? 'graficos' : 'simulador';
  const tabsBar = document.getElementById('analyticsSubTabs');
  const simPanel = document.getElementById('analyticsPanel-simulador');
  const chartPanel = document.getElementById('analyticsPanel-graficos');
  const simBtn = document.getElementById('analyticsTabBtn-simulador');
  const chartBtn = document.getElementById('analyticsTabBtn-graficos');
  const activeCls = 't-tab sh-touch-h44 px-3 py-2 text-xs font-semibold rounded-lg text-slate-900 dark:text-white';
  const inactiveCls = 't-tab sh-touch-h44 px-3 py-2 text-xs font-medium rounded-lg text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white';

  const showCharts = activeAnalyticsSubTab === 'graficos';
  simPanel?.classList.toggle('sh-mobile-hidden-panel', showCharts);
  chartPanel?.classList.toggle('sh-mobile-hidden-panel', !showCharts);
  if (simBtn) {
    simBtn.className = showCharts ? inactiveCls : activeCls;
    simBtn.setAttribute('aria-selected', String(!showCharts));
  }
  if (chartBtn) {
    chartBtn.className = showCharts ? activeCls : inactiveCls;
    chartBtn.setAttribute('aria-selected', String(showCharts));
  }
  if (tabsBar) {
    const activeBtn = showCharts ? chartBtn : simBtn;
    if (activeBtn) syncSlidingTabs(tabsBar, activeBtn, { animate });
  }
  if (showCharts && activeMainTab === 'graficos') {
    window.requestAnimationFrame(() => renderAnalyticsTab());
  }
}

document.querySelectorAll('[data-analytics-subtab]').forEach((btn) => {
  btn.addEventListener('click', () => switchAnalyticsSubTab(btn.dataset.analyticsSubtab));
});

function switchMainTab(tabName, { animate = true } = {}) {
  activeMainTab = tabName;
  const tabsBar = document.getElementById('mainTabsBar');
  let activeDesktopBtn = null;
  ['extrato', 'graficos', 'comunicacao'].forEach((t) => {
    document.getElementById(`tabPanel-${t}`).classList.toggle('hidden', t !== tabName);
    const btn = document.getElementById(`tabBtn-${t}`);
    if (btn) {
      const isSelected = t === tabName;
      btn.setAttribute('aria-selected', String(isSelected));
      btn.className = isSelected
        ? 'main-tab-btn t-tab px-4 py-3 text-xs sm:text-sm font-semibold text-indigo-600 dark:text-indigo-400 whitespace-nowrap flex items-center gap-2'
        : 'main-tab-btn t-tab px-4 py-3 text-xs sm:text-sm font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 whitespace-nowrap flex items-center gap-2';
      if (isSelected) activeDesktopBtn = btn;
    }
    const mobBtn = document.getElementById(`mobileNavBtn-${t}`);
    if (mobBtn) {
      mobBtn.className = t === tabName
        ? 'mobile-nav-tab-btn flex flex-col items-center justify-center gap-1 py-1 text-xs font-semibold text-indigo-600 dark:text-indigo-400 min-w-0'
        : 'mobile-nav-tab-btn flex flex-col items-center justify-center gap-1 py-1 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 min-w-0';
      const pill = mobBtn.querySelector('.mobile-nav-pill');
      if (pill) {
        pill.className = t === tabName
          ? 'mobile-nav-pill h-7 px-3.5 rounded-full bg-indigo-50 dark:bg-indigo-950/70 flex items-center justify-center transition'
          : 'mobile-nav-pill h-7 px-3.5 rounded-full flex items-center justify-center transition';
      }
    }
    const deskNavBtn = document.getElementById(`desktopNavBtn-${t}`);
    if (deskNavBtn) {
      const isSelected = t === tabName;
      deskNavBtn.classList.toggle('is-active', isSelected);
      if (isSelected) deskNavBtn.setAttribute('aria-current', 'page');
      else deskNavBtn.removeAttribute('aria-current');
    }
  });

  if (tabsBar && activeDesktopBtn) {
    syncSlidingTabs(tabsBar, activeDesktopBtn, { animate });
  }

  const secBar = document.getElementById('mobileSecondarySummaryBar');
  const secTitle = document.getElementById('mobileSecondaryTabTitle');
  if (secBar) {
    const showSecondary = tabName === 'graficos' || tabName === 'comunicacao';
    secBar.classList.toggle('hidden', !showSecondary);
    if (secTitle && showSecondary) {
      secTitle.textContent = tabName === 'graficos' ? 'Simular' : 'Mensagem ao RH';
    }
  }

  if (tabName === 'graficos') {
    window.requestAnimationFrame(() => renderAnalyticsTab());
  } else if (tabName === 'comunicacao') {
    window.requestAnimationFrame(() => syncCommChannelPill(false));
  }
}

document.querySelectorAll('.balance-scope-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    analyticsBalanceScope = btn.dataset.balanceScope || 'all';
    document.querySelectorAll('.balance-scope-btn').forEach((b) => {
      const active = b.dataset.balanceScope === analyticsBalanceScope;
      b.className = active
        ? 'balance-scope-btn min-h-[36px] px-2.5 py-1 rounded-md bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm transition'
        : 'balance-scope-btn min-h-[36px] px-2.5 py-1 rounded-md text-slate-600 dark:text-slate-400 transition';
    });
    renderAnalyticsTab();
  });
});

document.querySelectorAll('.ratio-mode-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    analyticsRatioMode = btn.dataset.ratioMode || 'composition';
    document.querySelectorAll('.ratio-mode-btn').forEach((b) => {
      const active = b.dataset.ratioMode === analyticsRatioMode;
      b.className = active
        ? 'ratio-mode-btn min-h-[36px] px-2 py-1 rounded-md bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm transition'
        : 'ratio-mode-btn min-h-[36px] px-2 py-1 rounded-md text-slate-600 dark:text-slate-400 transition';
    });
    renderAnalyticsTab();
  });
});

document.getElementById('expiryBreakdownContainer')?.addEventListener('click', (e) => {
  const woBtn = e.target.closest('.writeoff-bucket-btn');
  if (woBtn) {
    const bucketId = woBtn.dataset.bucketId;
    const target = entries.find((item) => item.id === bucketId);
    const rem = renderedRemainingMap.get(bucketId) ?? (target ? target.minutes : 0);
    if (target) modals.openWriteOffModal(target, rem);
    return;
  }

  const btn = e.target.closest('.sim-from-bucket-btn');
  if (!btn) return;
  const remMins = Number(btn.dataset.simMinutes) || 0;
  const dailyMins = Math.max(60, Number(settings.dailyMinutes) || 480);
  const suggestedDays = Math.max(0.5, Math.ceil((remMins / dailyMins) * 2) / 2);
  const slider = document.getElementById('simDaysSlider');
  if (Number(slider.max) < suggestedDays) slider.max = String(Math.ceil(suggestedDays));
  slider.value = String(suggestedDays);
  slider.dataset.touched = 'true';
  updateSimulator();
  slider.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'center' });
  showToast(`Simulador ajustado para ${formatSimulatedDaysLabel(suggestedDays)} (${formatVisibleHHMM(remMins)} a vencer)`);
});

function resetAllFilters() {
  clearTimeout(searchDebounceTimer);
  entriesVisibleLimit = ENTRIES_PAGE_SIZE;
  document.getElementById('searchInput').value = '';
  document.getElementById('yearFilter').value = 'all';
  document.getElementById('typeFilter').value = 'all';
  document.getElementById('statusFilter').value = 'all';
  document.getElementById('mobileSearchRow')?.classList.remove('is-open');
  syncSearchClearBtnUI();
  applyQuickFilter('all');
}

document.querySelectorAll('.quick-pill').forEach((btn) => {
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
  applyQuickFilter(quickFilter === 'expiring' ? 'all' : 'expiring');
});
document.getElementById('clearFiltersBtn').addEventListener('click', resetAllFilters);
document.getElementById('emptyClearFiltersBtn')?.addEventListener('click', resetAllFilters);
document.getElementById('onboardingNewEntryBtn')?.addEventListener('click', () => modals.openEntryIntentModal());
document.getElementById('mobilePrivacyToggleBtn')?.addEventListener('click', togglePrivacyMode);
document.getElementById('desktopPrivacyToggleBtn')?.addEventListener('click', togglePrivacyMode);
document.getElementById('openInitialBalanceBtn')?.addEventListener('click', () => {
  closeUserMenu();
  modals.openInitialSetupModal({ startStep: 2, adjustOnly: true });
});
document.getElementById('emptySetInitialBalanceBtn')?.addEventListener('click', () => {
  modals.openInitialSetupModal({ startStep: 2, adjustOnly: true });
});
document.getElementById('analyticsEmptyInitialBtn')?.addEventListener('click', () => {
  modals.openInitialSetupModal({ startStep: 2, adjustOnly: true });
});
document.getElementById('analyticsEmptyNewBtn')?.addEventListener('click', () => modals.openEntryIntentModal());
document.getElementById('commEmptyNewBtn')?.addEventListener('click', () => modals.openEntryIntentModal());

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
document.getElementById('typeFilter').addEventListener('change', () => {
  entriesVisibleLimit = ENTRIES_PAGE_SIZE;
  quickFilter = 'all';
  setQuickPillVisual('all');
  renderAll();
});
document.getElementById('statusFilter').addEventListener('change', () => {
  entriesVisibleLimit = ENTRIES_PAGE_SIZE;
  quickFilter = 'all';
  setQuickPillVisual('all');
  renderAll();
});

function syncSortOrderUI() {
  const label = sortAscending ? 'Mais antigos' : 'Mais recentes';
  document.getElementById('sortOrderLabel').textContent = label;
  const mirrorBtn = document.getElementById('mobileSortMirrorBtn');
  if (mirrorBtn) {
    mirrorBtn.title = label;
    mirrorBtn.setAttribute('aria-label', `Ordenação: ${label}`);
  }
}

function toggleSortOrder() {
  sortAscending = !sortAscending;
  entriesVisibleLimit = ENTRIES_PAGE_SIZE;
  syncSortOrderUI();
  renderAll();
}

document.getElementById('sortOrderBtn').addEventListener('click', toggleSortOrder);
document.getElementById('mobileSortMirrorBtn')?.addEventListener('click', toggleSortOrder);
document.getElementById('heroRuleEditBtn')?.addEventListener('click', () => modals.openSettingsModal());
document.getElementById('mobileSearchToggleBtn')?.addEventListener('click', () => {
  const searchRow = document.getElementById('mobileSearchRow');
  const searchInput = document.getElementById('searchInput');
  if (!searchRow) return;
  const isOpen = searchRow.classList.toggle('is-open');
  syncMobileFilterIndicators();
  if (isOpen && searchInput) {
    setTimeout(() => searchInput.focus(), 40);
  }
});
document.getElementById('mobileFilterToggleBtn')?.addEventListener('click', () => {
  const drawer = document.getElementById('filterSelectsGroup');
  const btn = document.getElementById('mobileFilterToggleBtn');
  if (!drawer) return;
  const isOpen = drawer.classList.toggle('is-open');
  btn?.setAttribute('aria-expanded', String(isOpen));
});

document.querySelectorAll('.main-tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => switchMainTab(btn.dataset.mainTab));
});

document.querySelectorAll('.mobile-nav-tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    switchMainTab(btn.dataset.mobileNav);
    window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  });
});

// Botões de abertura de modais
document.getElementById('openNewEntryBtn').addEventListener('click', () => modals.openEntryIntentModal());
document.getElementById('mobileNavNewEntryBtn')?.addEventListener('click', () => modals.openEntryIntentModal());
document.getElementById('openSettingsBtn').addEventListener('click', () => {
  closeUserMenu();
  modals.openSettingsModal();
});
document.getElementById('openHolidaysBtn').addEventListener('click', () => modals.openHolidaysModal());
document.getElementById('mobileNavHolidaysBtn')?.addEventListener('click', () => modals.openHolidaysModal());

// Simulador
document.getElementById('simDaysSlider').addEventListener('input', (e) => {
  e.currentTarget.dataset.touched = 'true';
  updateSimulator();
});
document.getElementById('scheduleFromSimBtn').addEventListener('click', () => {
  const simDays = Math.max(0.5, parseFloat(document.getElementById('simDaysSlider').value) || 1);
  const dailyMins = Number(settings.dailyMinutes) || 480;
  const simMins = Math.round(simDays * dailyMins);
  const targetDate = document.getElementById('simTargetDate')?.value || getLocalDateISO();
  modals.openEntryModal({
    type: 'debit',
    category: 'time_off',
    date: targetDate,
    minutes: simMins,
    title: `Folga (${formatSimulatedDaysLabel(simDays)})`,
    status: 'planned'
  }, false, { source: 'simulator' });
});

document.getElementById('downloadSimIcsBtn')?.addEventListener('click', () => {
  const simDays = Math.max(0.5, parseFloat(document.getElementById('simDaysSlider').value) || 1);
  const dailyMins = Number(settings.dailyMinutes) || 480;
  const simMins = Math.round(simDays * dailyMins);
  const targetDate = document.getElementById('simTargetDate')?.value || getLocalDateISO();
  const label = formatSimulatedDaysLabel(simDays);
  void saveToCalendar(() => [
    {
      uid: `sim-${targetDate}-${simMins}`,
      date: targetDate,
      summary: `Folga (${label})`,
      description: `${formatHHMM(simMins)} do banco de horas.`,
      alarmDaysBefore: 1
    }
  ], `saldohoras-folga-${targetDate}.ics`);
});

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
  // O simulador já sabe montar a folga: recebe os dias e a data da meta
  scheduleGoal(goal) {
    const slider = document.getElementById('simDaysSlider');
    slider.dataset.touched = 'true';
    slider.max = String(Math.max(Number(slider.max), Math.ceil(goal.dias)));
    slider.value = String(goal.dias);
    document.getElementById('simTargetDate').value = goal.quando >= getLocalDateISO() ? goal.quando : '';
    updateSimulator();
    document.getElementById('scheduleFromSimBtn').click();
  },
  showGoal() {
    switchMainTab('graficos');
    switchAnalyticsSubTab('simulador');
    document.getElementById('goalCard').scrollIntoView({ block: 'center', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  },
  showToast,
  confirmDialog: (options) => modals.confirmDialog(options),
  copyText: (text) => copyTextToClipboardSafe(text)
});

// Comunicação RH / WhatsApp
['emailTemplate', 'whatsappTemplate'].forEach((templateId) => {
  document.getElementById(templateId)?.addEventListener('input', (e) => {
    const base = editedTemplates[templateId]?.base ?? defaultTemplatesCache[templateId] ?? '';
    const text = e.target.value;
    if (text === base) delete editedTemplates[templateId];
    else editedTemplates[templateId] = { text, base };
    syncTemplateResetButton(templateId);
  });
});

document.querySelectorAll('[data-action="regen-messages"]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const { chrono } = computeChronologicalAndFIFO(entries);
    const { emailText, whatsappText } = buildCommunicationTemplates(chrono, settings);
    defaultTemplatesCache = { emailTemplate: emailText, whatsappTemplate: whatsappText };
    const targetId = btn.dataset.forTemplate;
    const ids = targetId === 'emailTemplate' || targetId === 'whatsappTemplate' ? [targetId] : ['emailTemplate', 'whatsappTemplate'];
    ids.forEach((id) => {
      delete editedTemplates[id];
      showTemplateText(id);
    });
    showToast('Texto restaurado para o padrão');
  });
});

document.querySelectorAll('[data-copy-target]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const targetId = btn.dataset.copyTarget;
    let copied = false;
    if ((targetId === 'emailTemplate' || targetId === 'whatsappTemplate') && privacyMode) {
      const outbound = getOutboundTemplateText(targetId);
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(outbound);
          copied = true;
        }
      } catch { /* fallback below */ }
    }
    if (!copied) {
      copied = await copyElementText(targetId);
    }
    showToast(copied ? (btn.dataset.copyToast || 'Copiado') : 'Não foi possível copiar automaticamente');
  });
});

document.getElementById('openMailClientBtn').addEventListener('click', () => {
  const body = getOutboundTemplateText('emailTemplate');
  const to = settings.managerEmail || '';
  const subject = encodeURIComponent(`Banco de horas: ${getOwnerName(settings) || getLocalDateISO().slice(0, 4)}`);
  window.open(`mailto:${to}?subject=${subject}&body=${encodeURIComponent(body)}`, '_blank');
});

function syncCommChannelPill(animate = false) {
  const tabsBar = document.getElementById('commChannelTabs');
  const activeBtn = tabsBar?.querySelector('[aria-selected="true"]');
  if (tabsBar && activeBtn) syncSlidingTabs(tabsBar, activeBtn, { animate });
}

function switchCommChannel(channel, { animate = true } = {}) {
  const tabsBar = document.getElementById('commChannelTabs');
  const emailCard = document.getElementById('commCardEmail');
  const waCard = document.getElementById('commCardWhatsapp');
  const emailBtn = document.getElementById('commTabBtn-email');
  const waBtn = document.getElementById('commTabBtn-whatsapp');
  const activeCls = 't-tab sh-touch-h44 px-3 py-2 text-xs font-semibold rounded-lg text-slate-900 dark:text-white';
  const inactiveCls = 't-tab sh-touch-h44 px-3 py-2 text-xs font-medium rounded-lg text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white';

  const isEmail = channel === 'email';
  emailCard?.classList.toggle('sh-mobile-hidden-panel', !isEmail);
  waCard?.classList.toggle('sh-mobile-hidden-panel', isEmail);
  if (emailBtn) {
    emailBtn.className = isEmail ? activeCls : inactiveCls;
    emailBtn.setAttribute('aria-selected', String(isEmail));
  }
  if (waBtn) {
    waBtn.className = isEmail ? inactiveCls : activeCls;
    waBtn.setAttribute('aria-selected', String(!isEmail));
  }
  if (tabsBar) {
    const activeBtn = isEmail ? emailBtn : waBtn;
    if (activeBtn) syncSlidingTabs(tabsBar, activeBtn, { animate });
  }
}

document.getElementById('commTabBtn-whatsapp')?.addEventListener('click', () => switchCommChannel('whatsapp'));
document.getElementById('commTabBtn-email')?.addEventListener('click', () => switchCommChannel('email'));

document.getElementById('toggleCommManagerBtn')?.addEventListener('click', () => {
  const form = document.getElementById('commManagerForm');
  const btn = document.getElementById('toggleCommManagerBtn');
  if (!form) return;
  const willOpen = form.classList.contains('hidden');
  clearAllInlineErrors(form);
  form.classList.toggle('hidden', !willOpen);
  btn?.setAttribute('aria-expanded', String(willOpen));
});

document.getElementById('commManagerForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.currentTarget;
  clearAllInlineErrors(form);
  const rawEmail = document.getElementById('settingManagerEmail')?.value.trim() || '';
  if (rawEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
    triggerInlineFieldError('commManagerEmailWrap', 'settingManagerEmail', 'Informe um e-mail válido (ou deixe vazio).');
    return;
  }
  const phone = normalizeWhatsAppNumber(document.getElementById('settingManagerPhone')?.value);
  if (phone === null) {
    triggerInlineFieldError('commManagerPhoneWrap', 'settingManagerPhone', 'Informe o número com DDD, ex.: (11) 98765-4321 (ou deixe vazio).');
    return;
  }
  const nextSettings = {
    ...settings,
    managerEmail: rawEmail,
    managerPhone: phone
  };
  const ok = await persistSettings(nextSettings, { silentToast: true });
  if (ok) {
    document.getElementById('commManagerForm')?.classList.add('hidden');
    document.getElementById('toggleCommManagerBtn')?.setAttribute('aria-expanded', 'false');
    showToast('Contato do gestor atualizado');
  }
});

document.getElementById('openWhatsAppBtn').addEventListener('click', () => {
  const text = encodeURIComponent(getOutboundTemplateText('whatsappTemplate'));
  // Números salvos antes ficaram sem o 55; só completa o que tem formato de telefone brasileiro
  const saved = String(settings.managerPhone || '').replace(/\D/g, '');
  const phone = /^[1-9]{2}(9\d{8}|[2-8]\d{7})$/.test(saved) ? `55${saved}` : saved;
  window.open(`https://wa.me/${phone}?text=${text}`, '_blank');
});

// Exportações, Menu da Conta & Backup JSON
function closeUserMenu() {
  const dd = document.getElementById('userDropdown');
  const backdrop = document.getElementById('userMenuBackdrop');
  // Se o foco estava no menu, volta para o botão que o abriu em vez de se perder
  if (dd?.contains(document.activeElement)) document.getElementById('userMenuBtn')?.focus();
  if (isLayerOpen(dd)) closeAnimatedDropdown(dd);
  if (backdrop && !backdrop.classList.contains('hidden')) {
    backdrop.classList.remove('is-open');
    const closeMs = readCssMs('--modal-close-dur', 150) + 16;
    clearTimeout(backdrop._hideTimer);
    backdrop._hideTimer = setTimeout(() => {
      if (!backdrop.classList.contains('is-open')) backdrop.classList.add('hidden');
    }, closeMs);
  }
  document.getElementById('userMenuBtn')?.setAttribute('aria-expanded', 'false');
}

function openUserMenu() {
  const dd = document.getElementById('userDropdown');
  const backdrop = document.getElementById('userMenuBackdrop');
  if (!dd) return;
  syncInstallAppMenuVisibility();
  openAnimatedDropdown(dd);
  if (backdrop && window.innerWidth < 768) {
    clearTimeout(backdrop._hideTimer);
    backdrop.classList.remove('hidden');
    void backdrop.offsetWidth;
    backdrop.classList.add('is-open');
  }
  document.getElementById('userMenuBtn')?.setAttribute('aria-expanded', 'true');
}

document.getElementById('userMenuBtn')?.addEventListener('click', (e) => {
  e.stopPropagation();
  const dd = document.getElementById('userDropdown');
  if (!dd) return;
  const opening = !isLayerOpen(dd);
  if (opening) openUserMenu();
  else closeUserMenu();
});

document.getElementById('userMenuBackdrop')?.addEventListener('click', closeUserMenu);

document.addEventListener('click', (e) => {
  if (!document.getElementById('userMenuWrapper')?.contains(e.target)) closeUserMenu();
});

document.getElementById('commDownloadRealizedPdfBtn')?.addEventListener('click', () => {
  const { chrono, remainingMap } = computeChronologicalAndFIFO(entries);
  const realizedRows = chrono.filter((e) => e.status === 'realized');
  void savePdfReport(realizedRows, settings, {
    scopeLabel: `Só realizados (${realizedRows.length} de ${chrono.length} lançamentos)`,
    globalChrono: chrono,
    remainingMap,
    doneMessage: 'PDF de realizados baixado para o RH'
  });
});

document.getElementById('commDownloadIcsBtn')?.addEventListener('click', () => {
  const { chrono, remainingMap } = computeChronologicalAndFIFO(entries);
  void saveToCalendar(
    (exporter) => exporter.buildCalendarEventsFromEntries(chrono, remainingMap, settings),
    undefined,
    (events) => `${events.length} ${events.length === 1 ? 'lembrete exportado' : 'lembretes exportados'} para a agenda`
  );
});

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
  return [changed('meta') ? 'meta de folga' : '', changed('conferencia') ? 'última conferência com a empresa' : ''].filter(Boolean).join(' e ');
}

const CLOSED_ELSEWHERE = 'Nada foi importado: este arquivo tem um ciclo encerrado com lançamentos que já estão aqui, e as horas contariam duas vezes. Se faltar algo, lance à mão.';

async function importBackup(parsed) {
  const isDemo = (raw) => Boolean(raw?.isDemo);
  const rawEntries = Array.isArray(parsed.entries) ? parsed.entries.filter((raw) => !isDemo(raw)) : parsed.entries;
  const demoCount = Array.isArray(parsed.entries) ? parsed.entries.length - rawEntries.length : 0;
  const { validEntries, skippedCount } = validateAndNormalizeImportedEntries(rawEntries);
  const savedCycles = cloud.normalizeImportedCycles(parsed.archivedCycles);
  if (validEntries.length === 0 && savedCycles.length === 0) {
    showToast(demoCount ? 'Este arquivo só tem lançamentos de exemplo.' : 'Nenhum lançamento válido neste arquivo.');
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
    showToast('Nada a importar: tudo deste arquivo já está aqui.');
    return;
  }

  const notes = [
    alreadyHere > 0 ? `Já estão aqui e ficam como estão: ${alreadyHere}.` : '',
    archivedCount > 0 ? `Já estão num ciclo encerrado e não contam de novo: ${archivedCount}.` : '',
    closedCount > 0 ? `Passam para um ciclo encerrado: ${closedCount}.` : '',
    demoCount > 0 ? `Exemplos que ficam de fora: ${demoCount}.` : '',
    skippedCount > 0 ? `Com erro e ignorados: ${skippedCount}.` : '',
    newCycles.length ? `Ciclos que voltam ao histórico: ${newCycles.length}.` : '',
    changesRules ? 'A jornada, as regras e o contato salvos no arquivo substituem os atuais.' : '',
    changesExtras ? `Também volta: ${describeExtras(nextSettings.extras, settings.extras)}.` : ''
  ].filter(Boolean).join(' ');
  const ok = await modals.confirmDialog({
    title: 'Importar cópia de segurança?',
    message: `Lançamentos que entram: ${incoming.length}. ${notes}`.trim(),
    confirmText: 'Importar',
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

  const countLabel = incoming.length ? `${incoming.length} ${incoming.length === 1 ? 'lançamento' : 'lançamentos'}` : 'regras e ciclos';
  const finish = (message) => {
    updateHeaderUserInfo();
    modals.closeSettingsModal();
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
    finish(`Cópia importada (${countLabel})`);
    return;
  }

  if (shouldQueueChange()) {
    if (!enqueueImport()) return void warnNotStored(undo);
    dispatchQueuedChange();
    finish(`Cópia importada neste aparelho (${countLabel})`);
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
    finish(`Cópia importada (${countLabel})`);
    void refreshFromCloud({ force: true });
  } catch (err) {
    if (isLikelyNetworkError(err)) {
      if (!enqueueImport()) return void warnNotStored(undo);
      setSyncStatus('offline');
      finish(`Sem internet: cópia salva neste aparelho e enviada depois (${countLabel})`);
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
      ? 'Lançamentos importados, mas as regras do arquivo não foram salvas.'
      : 'Erro ao importar na nuvem — nada foi alterado');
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
      showToast('Este arquivo não é um backup do SaldoHoras');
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
    showToast('Não foi possível abrir a exportação. Confira a internet e tente de novo.');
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

document.getElementById('exportMenuBtn')?.addEventListener('click', openExportModal);
modals.registerExternalModal('entryDetailModal', closeEntryDetailModal);
document.getElementById('commOpenExportBtn')?.addEventListener('click', openExportModal);

// Navegação superior desktop (>= 1024px)
document.querySelectorAll('[data-desktop-nav]').forEach((btn) => {
  btn.addEventListener('click', () => {
    switchMainTab(btn.dataset.desktopNav, { animate: false });
  });
});
document.getElementById('desktopNavHolidaysBtn')?.addEventListener('click', () => modals.openHolidaysModal());

// Atalhos de teclado globais
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (modals.handleEscapeKey()) return;
    closeUserMenu();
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
  if (modals.hasOpenModal()) return;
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
    modals.openHolidaysModal();
  } else if (key === 'p') {
    e.preventDefault();
    profile.openProfileModal('perfil');
  } else if (key === 's') {
    e.preventDefault();
    modals.openSettingsModal();
  } else if (e.key === '?' || (e.shiftKey && e.key === '?')) {
    e.preventDefault();
    modals.openShortcutsModal();
  } else if (e.key === '/') {
    e.preventDefault();
    switchMainTab('extrato');
    document.getElementById('searchInput').focus();
  }
});

initBackButtonClosesLayers();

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
  openSettingsModal: () => modals.openSettingsModal(),
  confirmDialog: (opts) => modals.confirmDialog(opts),
  showToast,
  onLogout: (scope) => authController?.performLogout(scope),
  registerExternalModal: modals.registerExternalModal,
  captureLastFocus: modals.captureLastFocus,
  restoreLastFocus: modals.restoreLastFocus
});

document.getElementById('openProfileBtn')?.addEventListener('click', () => {
  closeUserMenu();
  profile.openProfileModal('perfil');
});
document.getElementById('openShortcutsBtn')?.addEventListener('click', () => closeUserMenu());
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
  closeUserMenu();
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
  const profileItem = document.getElementById('openProfileBtn');
  const item = document.createElement('button');
  item.type = 'button';
  item.id = 'openAdminPanelBtn';
  item.setAttribute('role', 'menuitem');
  item.className = profileItem.className;
  item.innerHTML = '<i data-lucide="bar-chart-3" class="w-4 h-4 text-indigo-500 shrink-0"></i><span class="truncate">Painel</span>';
  item.addEventListener('click', openAdminPanel);
  profileItem.after(item);
  renderLucideIcons(item);
}

watchErrors(() => currentUser?.id);
document.getElementById('logoutBtn')?.addEventListener('click', () => closeUserMenu());

// ==================== CICLOS E HISTÓRICO ====================
function renderCyclesModal() {
  const { chrono, summary } = computeChronologicalAndFIFO(entries);
  const firstDate = chrono.length > 0 ? chrono[0].date : getLocalDateISO();
  const ruleText = document.getElementById('currentCycleRuleText');
  const periodText = document.getElementById('currentCyclePeriodText');
  const balText = document.getElementById('currentCycleBalanceText');
  if (ruleText) ruleText.textContent = `${getActiveRuleSummary(settings)} (${settings.stateUf || 'SP'})`;
  if (periodText) periodText.textContent = chrono.length > 0
    ? `Desde ${formatDateBR(firstDate)} • ${chrono.length} ${chrono.length === 1 ? 'lançamento' : 'lançamentos'}`
    : 'Nenhum lançamento no ciclo atual';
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
      ? `Saldo previsto (com o que está marcado): ${formatVisibleHHMM(summary.projectedMinutes, true)}`
      : '';
    plannedEl.classList.toggle('hidden', !hasPlanned);
  }

  const listEl = document.getElementById('archivedCyclesList');
  if (listEl) {
    if (archivedCycles.length === 0) {
      listEl.innerHTML = '<div class="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 text-center text-xs text-slate-500 dark:text-slate-400">Nenhum ciclo arquivado ainda.</div>';
    } else {
      listEl.innerHTML = archivedCycles.map((c) => {
        const bal = Number(c.finalBalanceMinutes) || 0;
        const balCls = bal < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400';
        return `
          <button type="button" data-cycle-id="${escapeHtml(c.id)}" class="cycle-history-item w-full min-h-[56px] p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/70 flex items-center justify-between gap-3 text-left transition">
            <div class="min-w-0 flex-1">
              <p class="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">${escapeHtml(c.name)}</p>
              <p class="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">${escapeHtml(c.ruleSummary || '')} • Encerrado em ${formatDateBR(c.closedAt)}</p>
            </div>
            <div class="shrink-0 text-right">
              <span class="font-mono text-xs sm:text-sm font-extrabold tabular-nums ${balCls}">${formatVisibleHHMM(bal, true)}</span>
              <span class="block text-[11px] text-slate-400">${Number(c.entriesCount) || 0} reg.</span>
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
  document.getElementById('cycleDetailTitle').textContent = cycle.name || 'Ciclo arquivado';
  document.getElementById('cycleDetailSubtitle').textContent = `${cycle.ruleSummary || ''} • ${formatDateBR(cycle.startedAt)} até ${formatDateBR(cycle.closedAt)}`;
  const bal = Number(cycle.finalBalanceMinutes) || 0;
  const balEl = document.getElementById('cycleDetailBalance');
  balEl.textContent = formatVisibleHHMM(bal, true);
  balEl.className = bal < 0
    ? 'font-mono text-lg font-extrabold tabular-nums text-rose-600 dark:text-rose-400'
    : 'font-mono text-lg font-extrabold tabular-nums text-emerald-600 dark:text-emerald-400';
  document.getElementById('cycleDetailCount').textContent = `${cycle.entriesCount || cycle.entries?.length || 0} lançamentos`;

  const listEl = document.getElementById('cycleDetailEntriesList');
  if (listEl) {
    const rows = Array.isArray(cycle.entries) ? cycle.entries : [];
    if (!rows.length) {
      listEl.innerHTML = '<div class="p-6 text-center text-xs text-slate-500 dark:text-slate-400">Sem lançamentos registrados neste ciclo.</div>';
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
  const actionTitle = mode === 'carry' ? 'Continuar com minhas horas?' : 'Começar novo ciclo zerado?';
  const plannedCount = entries.filter((e) => e.status === 'planned').length;
  const afterProjected = mode === 'carry' ? summary.projectedMinutes : summary.projectedMinutes - summary.realizedMinutes;
  const plannedNote = plannedCount
    ? ` ${plannedCount === 1 ? 'O lançamento previsto não é arquivado: passa igual' : `Os ${plannedCount} lançamentos previstos não são arquivados: passam iguais`} para o ciclo novo (saldo projetado: ${formatHHMM(afterProjected, true)}).`
    : '';
  const actionMsg = (mode === 'carry'
    ? `O ciclo "${rawName || 'Atual'}" será arquivado no histórico e o saldo atual (${formatHHMM(summary.realizedMinutes, true)}) continuará valendo com seus prazos originais.`
    : `O ciclo "${rawName || 'Atual'}" será arquivado no histórico e o saldo atual do novo ciclo começará em 00:00.`) + plannedNote;

  const confirmed = await modals.confirmDialog({
    title: actionTitle,
    message: actionMsg,
    confirmText: 'Confirmar virada de ciclo',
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
    showToast('Ciclo arquivado neste aparelho');
    return;
  }

  if (shouldQueueChange()) {
    if (!enqueueRollover()) return void warnNotStored(restoreCycle);
    dispatchQueuedChange();
    renderAll();
    renderCyclesModal();
    document.getElementById('newCycleWizard')?.classList.add('hidden');
    showToast('Novo ciclo iniciado no aparelho');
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
      showToast('O ciclo não foi encerrado: houve mudanças em outro aparelho. Confira o saldo e tente de novo.', { duration: 9000 });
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
      ? 'Ciclo arquivado neste aparelho (execute o SQL archived_cycles para sincronizar histórico na nuvem).'
      : (deletesPending ? 'Ciclo arquivado. Terminando de salvar na conta' : 'Ciclo arquivado'));
    if (!cleanupStored) showToast('Aparelho sem espaço: confira o extrato, pode haver lançamentos antigos repetidos.', { duration: 9000 });
  } catch (err) {
    if (isLikelyNetworkError(err)) {
      if (!enqueueRollover()) return void warnNotStored(restoreCycle);
      setSyncStatus('offline');
      renderAll();
      renderCyclesModal();
      document.getElementById('newCycleWizard')?.classList.add('hidden');
      showToast('Novo ciclo salvo no aparelho');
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
    showToast('Erro ao sincronizar virada de ciclo — revertido');
  }
}

modals.registerExternalModal('cyclesModal', closeCyclesModal);
modals.registerExternalModal('cycleDetailModal', closeCycleDetailModal);
document.getElementById('openCyclesBtn')?.addEventListener('click', () => {
  closeUserMenu();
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
  if (nameInput) nameInput.value = `${getActiveRuleSummary(settings)} até ${capMonth}/${now.getFullYear()}`;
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
  const rows = Array.isArray(c.entries) ? c.entries : [];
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
    scopeLabel: `Arquivo: ${c.name} (${formatDateBR(c.startedAt)} a ${formatDateBR(c.closedAt)})`,
    globalChrono: rows,
    remainingMap,
    doneMessage: 'PDF do ciclo arquivado baixado'
  });
});
document.getElementById('cycleDetailExcelBtn')?.addEventListener('click', async () => {
  if (!activeDetailCycle) return;
  const c = activeDetailCycle;
  const { rows, reportSettings, remainingMap } = getCycleReport(c);
  try {
    (await loadExporter()).exportExcelXLSX(rows, remainingMap, reportSettings, {
      userEmail: currentUser?.email,
      scopeLabel: `Arquivo: ${c.name}`,
      globalChrono: rows
    });
    showToast('Excel do ciclo arquivado baixado');
  } catch (err) {
    showToast(err.message || 'Erro ao gerar planilha Excel');
  }
});

function syncGuestModeUI() {
  const isGuest = isGuestMode && !currentUser;
  const hasDemo = entries.some((e) => Boolean(e.isDemo));

  document.getElementById('guestActivateCloudBtn')?.classList.toggle('hidden', !isGuest);
  document.getElementById('guestResetToAuthBtn')?.classList.toggle('hidden', !isGuest);
  document.getElementById('userMenuProfileGroup')?.classList.toggle('hidden', isGuest);
  document.getElementById('logoutBtn')?.classList.toggle('hidden', isGuest);
  document.getElementById('loadDemoExamplesBtn')?.classList.toggle('hidden', !isGuest);
  document.getElementById('demoModeBanner')?.classList.toggle('hidden', !(isGuest && hasDemo));

  const guestBanner = document.getElementById('guestLocalBanner');
  if (guestBanner) {
    guestBanner.classList.toggle('hidden', !isGuest || isGuestBannerDismissed());
    // Fora do app instalado, o iPhone apaga o que o site guardou depois de 7 dias sem uso
    if (window.navigator.standalone === false) {
      document.getElementById('guestBannerCtaBtn').textContent = 'Este navegador pode apagar tudo após 7 dias sem uso. Criar conta\u00a0›';
    }
  }

  if (isGuest) {
    const avatarEl = document.getElementById('headerProfileAvatar');
    const labelEl = document.getElementById('headerProfileLabel');
    const menuFullName = document.getElementById('userMenuFullName');
    const menuSubInfo = document.getElementById('userMenuSubInfo');
    if (avatarEl) avatarEl.textContent = 'LC';
    if (labelEl) labelEl.textContent = 'Local';
    if (menuFullName) menuFullName.textContent = 'Sem conta';
    if (menuSubInfo) menuSubInfo.textContent = 'Salvo apenas neste aparelho';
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
  const linkNotice = (loadPendingRule() && 'Um colega passou uma regra para você. Entre, crie a conta ou use sem conta para ver e decidir.')
    || (pendingSimulatorEntry?.date && 'As horas que você informou já vêm preenchidas quando você entrar, criar a conta ou usar sem conta.');
  const shouldShow = Boolean((linkNotice || pendingPreset?.label) && (mode === 'login' || mode === 'signup'));
  noticeEl.classList.toggle('hidden', !shouldShow);
  if (shouldShow) {
    noticeEl.textContent = linkNotice || `Regra escolhida no simulador: ${pendingPreset.label}. Ela já vem marcada quando você configurar sua conta neste navegador.`;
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
  showToast('Este link de regra não funciona. Peça outro a quem enviou.', { duration: 8000 });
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
  const startSetup = () => modals.openInitialSetupModal({ startStep: 1, ruleOnly: true });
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

/** "3 lançamentos e 1 ciclo encerrado" */
function guestDataLabel(entryCount) {
  const cycles = loadArchivedCycles('guest').length;
  return [
    entryCount || !cycles ? `${entryCount} ${entryCount === 1 ? 'lançamento' : 'lançamentos'}` : '',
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
    if (titleEl) titleEl.textContent = 'Sua conta já tem lançamentos';
    if (bodyEl) {
      bodyEl.innerHTML = `Encontramos <strong>${escapeHtml(countLabel)}</strong> neste aparelho (Saldo: <strong class="font-mono">${escapeHtml(balFormatted)}</strong>) e <strong>${plan.cloudCount} ${plan.cloudCount === 1 ? 'lançamento' : 'lançamentos'}</strong> na sua conta. O que quer fazer?`;
    }
    if (primaryBtn) primaryBtn.textContent = 'Juntar os dois';
    if (secondaryBtn) secondaryBtn.textContent = 'Usar só os da conta';
  } else {
    if (titleEl) titleEl.textContent = 'Levar seus lançamentos para a conta?';
    if (bodyEl) {
      bodyEl.innerHTML = `Encontramos <strong>${escapeHtml(countLabel)}</strong> neste aparelho (Saldo: <strong class="font-mono">${escapeHtml(balFormatted)}</strong>). Quer levar para a sua conta?`;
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
      showToast('Nada foi levado: a conta já tem lançamentos do ciclo que você encerrou aqui, e as horas contariam duas vezes. Os dados deste aparelho continuam guardados.', { duration: 9000 });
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
    showToast('Dados importados');
  } catch {
    showToast('Erro ao importar dados para a nuvem. Tente novamente.');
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
  closeUserMenu();
  authController?.openAuthModal('signup');
});
document.getElementById('guestBannerCtaBtn')?.addEventListener('click', () => {
  authController?.openAuthModal('signup');
});
document.getElementById('dismissGuestBannerBtn')?.addEventListener('click', () => {
  setGuestBannerDismissed(true);
  document.getElementById('guestLocalBanner')?.classList.add('hidden');
});
document.getElementById('guestResetToAuthBtn')?.addEventListener('click', () => {
  closeUserMenu();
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
  showToast('Exemplos carregados');
});
document.getElementById('clearDemoExamplesBtn')?.addEventListener('click', () => {
  const previous = entries;
  entries = entries.filter((e) => !e.isDemo);
  if (!persistCurrentUserSnapshot()) return void warnNotStored(() => { entries = previous; });
  syncGuestModeUI();
  renderAll();
  showToast('Exemplos removidos');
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
    message: `Este link abre a conta ${email}. Continue somente se essa conta for sua e se foi você que pediu o link.`,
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
      title: 'Alterações ainda não enviadas',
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
      title: count === 1 ? 'Descartar 1 alteração?' : `Descartar ${count} alterações?`,
      message: 'Isso nunca chegou à conta e não dá para recuperar. Descarte só se a conta não existe mais.',
      confirmText: 'Descartar',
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
    syncSortOrderUI();
    entriesVisibleLimit = ENTRIES_PAGE_SIZE;
    lastRenderedRealizedMinutes = null;
    activeFlushRun = null;
    syncAlertDismissedState = null;
    defaultTemplatesCache = { emailTemplate: '', whatsappTemplate: '' };
    editedTemplates = {};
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
    closeUserMenu();
    syncPrivacyButtonsUI();
    syncGuestModeUI();
    updateHeaderUserInfo();
    setSyncStatus('ok');
    renderAll();

    const avatarEl = document.getElementById('headerProfileAvatar');
    const labelEl = document.getElementById('headerProfileLabel');
    const menuFullName = document.getElementById('userMenuFullName');
    const menuSubInfo = document.getElementById('userMenuSubInfo');
    if (avatarEl) avatarEl.textContent = 'SH';
    if (labelEl) labelEl.textContent = 'Perfil';
    if (menuFullName) menuFullName.textContent = 'Minha conta';
    if (menuSubInfo) menuSubInfo.textContent = 'Backup automático na nuvem';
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
        showToast('Modo offline — exibindo os dados salvos neste aparelho.');
      } else {
        console.error('Erro ao carregar dados da nuvem:', err);
        setSyncStatus('error');
        showToast('Erro ao sincronizar seus dados');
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
            modals.openInitialSetupModal({ startStep, adjustOnly: false });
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
  closeUserMenu();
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
  on: 'Aviso ligado neste aparelho: 15 e 3 dias antes de as horas vencerem.',
  off: 'Aviso desligado neste aparelho.',
  blocked: 'Os avisos deste app estão bloqueados no aparelho. Libere nas configurações e tente de novo.',
  dismissed: 'O aviso continua desligado.',
  failed: 'Não foi possível mudar o aviso agora. Verifique a internet e tente de novo.'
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
}

document.getElementById('pushNoticesMenuBtn')?.addEventListener('click', async () => {
  const change = pushNotices.toggle();
  closeUserMenu();
  const result = await change;
  if (result === 'install') {
    openIosInstallModal();
    showToast('No iPhone, o aviso só funciona com o app instalado. Instale e ligue por lá.');
  } else if (PUSH_NOTICE_TOASTS[result]) {
    showToast(PUSH_NOTICE_TOASTS[result]);
  }
});

reminderPanel = createReminderPanel({ push: pushNotices, modals, showToast, openInstallGuide: openIosInstallModal });
document.getElementById('reminderMenuBtn')?.addEventListener('click', () => {
  closeUserMenu();
  reminderPanel.open();
});

// Toque na notificação com o app já aberto: vai para o lançamento, sem atropelar uma janela em uso
navigator.serviceWorker?.addEventListener('message', ({ data }) => {
  if (data?.type !== 'ATALHO' || modals.hasOpenModal()) return;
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
document.getElementById('openTrashBtn')?.addEventListener('click', () => {
  closeUserMenu();
  trash.open();
});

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
    if (!hasPending) showToast('A internet voltou. Tudo salvo na conta');
  }
});

window.addEventListener('offline', () => {
  setSyncStatus('offline');
  showToast('Sem internet. Seus dados ficam salvos no aparelho');
});

if (typeof navigator !== 'undefined' && navigator.onLine === false) {
  setSyncStatus('offline');
}

// Registro e atualizações controladas do Service Worker PWA com caminho relativo
const checkUpdatesMenuBtn = document.getElementById('checkUpdatesMenuBtn');
if (checkUpdatesMenuBtn) {
  checkUpdatesMenuBtn.textContent = `SaldoHoras v${APP_VERSION} • Verificar atualizações`;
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
    && !Object.keys(editedTemplates).length
    && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)
});

checkUpdatesMenuBtn?.addEventListener('click', async () => {
  closeUserMenu();
  await swUpdater.checkForUpdatesManual();
});

// ==================== AJUDA RÁPIDA, FEEDBACK E COMPARTILHAR ====================
const helpFeedbackModal = document.getElementById('helpFeedbackModal');
let lastFeedbackFallbackText = '';

function setFeedbackType(typeVal) {
  const next = typeVal === 'problema' ? 'problema' : 'sugestao';
  const hidden = document.getElementById('feedbackTypeValue');
  if (hidden) hidden.value = next;
  const activeCls = 'sh-touch-h44 px-3 py-2 rounded-xl border border-indigo-500 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-200 text-xs font-semibold transition';
  const inactiveCls = 'sh-touch-h44 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 transition';
  const sugBtn = document.getElementById('feedbackTypeSugestaoBtn');
  const probBtn = document.getElementById('feedbackTypeProblemaBtn');
  if (sugBtn) {
    sugBtn.className = next === 'sugestao' ? activeCls : inactiveCls;
    sugBtn.setAttribute('aria-checked', String(next === 'sugestao'));
  }
  if (probBtn) {
    probBtn.className = next === 'problema' ? activeCls : inactiveCls;
    probBtn.setAttribute('aria-checked', String(next === 'problema'));
  }
}

function showFeedbackAlert(msg, tone = 'success') {
  const el = document.getElementById('feedbackAlert');
  if (!el) return;
  el.classList.remove(
    'hidden',
    'bg-emerald-50', 'text-emerald-800', 'border-emerald-200', 'dark:bg-emerald-950/60', 'dark:text-emerald-200', 'dark:border-emerald-800',
    'bg-rose-50', 'text-rose-800', 'border-rose-200', 'dark:bg-rose-950/60', 'dark:text-rose-200', 'dark:border-rose-800'
  );
  if (tone === 'error') {
    el.classList.add('bg-rose-50', 'text-rose-800', 'border-rose-200', 'dark:bg-rose-950/60', 'dark:text-rose-200', 'dark:border-rose-800');
  } else {
    el.classList.add('bg-emerald-50', 'text-emerald-800', 'border-emerald-200', 'dark:bg-emerald-950/60', 'dark:text-emerald-200', 'dark:border-emerald-800');
  }
  el.textContent = msg;
}

function openHelpFeedbackModal() {
  if (!helpFeedbackModal) return;
  modals.captureLastFocus();
  clearAllInlineErrors(helpFeedbackModal);
  document.getElementById('feedbackAlert')?.classList.add('hidden');
  document.getElementById('feedbackOfflineFallback')?.classList.add('hidden');
  setFeedbackType(document.getElementById('feedbackTypeValue')?.value || 'sugestao');
  openAnimatedModal(helpFeedbackModal);
  renderLucideIcons(helpFeedbackModal);
}

function closeHelpFeedbackModal() {
  if (!helpFeedbackModal || !isLayerOpen(helpFeedbackModal)) return;
  closeAnimatedModal(helpFeedbackModal);
  modals.restoreLastFocus();
}

modals.registerExternalModal('helpFeedbackModal', closeHelpFeedbackModal);
document.getElementById('openHelpFeedbackBtn')?.addEventListener('click', () => {
  closeUserMenu();
  openHelpFeedbackModal();
});
document.getElementById('closeHelpFeedbackBtn')?.addEventListener('click', closeHelpFeedbackModal);
helpFeedbackModal?.addEventListener('click', (e) => {
  if (e.target.id === 'helpFeedbackModal') closeHelpFeedbackModal();
});
document.getElementById('feedbackTypeSugestaoBtn')?.addEventListener('click', () => setFeedbackType('sugestao'));
document.getElementById('feedbackTypeProblemaBtn')?.addEventListener('click', () => setFeedbackType('problema'));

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

document.getElementById('feedbackForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const msgInput = document.getElementById('feedbackMessageInput');
  const msgWrap = document.getElementById('feedbackMessageWrap');
  const submitBtn = document.getElementById('feedbackSubmitBtn');
  const fallbackBox = document.getElementById('feedbackOfflineFallback');
  clearAllInlineErrors(helpFeedbackModal);
  document.getElementById('feedbackAlert')?.classList.add('hidden');
  fallbackBox?.classList.add('hidden');

  const rawMsg = msgInput?.value.trim() || '';
  if (rawMsg.length < 5) {
    triggerInlineFieldError(msgWrap, msgInput, 'Escreva pelo menos 5 caracteres para enviar.');
    return;
  }

  const feedbackType = document.getElementById('feedbackTypeValue')?.value === 'problema' ? 'problema' : 'sugestao';
  const platform = typeof window !== 'undefined' && window.innerWidth < 1024 ? 'mobile' : 'desktop';
  if (submitBtn) submitBtn.disabled = true;

  try {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new Error('OFFLINE');
    }
    await submitFeedbackToCloud({
      userId: currentUser?.id || null,
      type: feedbackType,
      message: rawMsg,
      appVersion: APP_VERSION,
      platform
    });
    if (msgInput) msgInput.value = '';
    showFeedbackAlert('Obrigado! Sua mensagem foi enviada.', 'success');
    showToast('Obrigado! Sua mensagem foi enviada.');
  } catch {
    const typeLabel = feedbackType === 'problema' ? 'Relato de problema' : 'Sugestão';
    lastFeedbackFallbackText = `[${typeLabel}] SaldoHoras v${APP_VERSION} (${platform})\n${rawMsg}`;
    // O Safari recusa a cópia quando a resposta demora: aí só o botão Copiar resolve
    const copied = await copyTextToClipboardSafe(lastFeedbackFallbackText);
    const mailLink = document.getElementById('feedbackMailFallbackLink');
    if (mailLink) {
      mailLink.href = `mailto:?subject=${encodeURIComponent(`Feedback SaldoHoras (${typeLabel})`)}&body=${encodeURIComponent(lastFeedbackFallbackText)}`;
    }
    fallbackBox?.classList.remove('hidden');
    showToast(copied ? 'Sem conexão — mensagem copiada para envio alternativo' : 'Não foi possível enviar agora. Toque em Copiar mensagem ou Enviar por e-mail.');
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
});

document.getElementById('feedbackCopyFallbackBtn')?.addEventListener('click', async () => {
  if (!lastFeedbackFallbackText) return;
  const ok = await copyTextToClipboardSafe(lastFeedbackFallbackText);
  showToast(ok ? 'Mensagem copiada' : 'Não foi possível copiar automaticamente');
});

const ruleLink = setupRuleLink({
  modals,
  getSettings: () => settings,
  saveSettings: (next) => persistSettings(next),
  showToast,
  copyText: copyTextToClipboardSafe
});

document.getElementById('shareAppMenuBtn')?.addEventListener('click', async () => {
  closeUserMenu();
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
syncSearchPlaceholder();
initAccordions(document);
initSlidingTabsGroup(
  document.getElementById('mainTabsBar'),
  '.main-tab-btn',
  (bar) => bar.querySelector(`[data-main-tab="${activeMainTab}"]`),
  { animate: false }
);
initSlidingTabsGroup(
  document.getElementById('analyticsSubTabs'),
  '[data-analytics-subtab]',
  (bar) => bar.querySelector(`[data-analytics-subtab="${activeAnalyticsSubTab}"]`),
  { animate: false }
);
initSlidingTabsGroup(
  document.getElementById('commChannelTabs'),
  '[data-comm-channel]',
  (bar) => bar.querySelector('[aria-selected="true"]'),
  { animate: false }
);
window.addEventListener('resize', () => {
  syncSearchPlaceholder();
  syncMobileFilterIndicators();
});
renderLucideIcons();
