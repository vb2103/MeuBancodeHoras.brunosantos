import { STORAGE_KEYS } from './config.js';
import { newestExtras } from './extras.js';

function getSafeStorage(storageOverride) {
  if (storageOverride) return storageOverride;
  return typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null;
}

/**
 * Enfileira uma alteração pendente mesclando de forma idempotente por entidade.
 */
export function enqueueSyncOp(queue = [], op) {
  const list = Array.isArray(queue) ? [...queue] : [];
  if (!op || !op.kind) return list;

  if (op.kind === 'settings') {
    const filtered = list.filter((item) => item.kind !== 'settings');
    filtered.push({ kind: 'settings', settings: op.settings, ts: op.ts || Date.now() });
    return filtered;
  }

  if (op.kind === 'cycles') {
    const filtered = list.filter((item) => item.kind !== 'cycles');
    const removeIds = [...new Set([...list.filter((item) => item.kind === 'cycles').flatMap((item) => item.removeIds || []), ...(op.removeIds || [])])];
    filtered.push({ kind: 'cycles', cycles: op.cycles, ts: op.ts || Date.now(), ...(removeIds.length ? { removeIds } : {}) });
    return filtered;
  }

  if (op.kind === 'rollover' && op.cycleId) {
    const filtered = list.filter((item) => !(item.kind === 'rollover' && item.cycleId === op.cycleId));
    filtered.push({
      kind: 'rollover', cycleId: op.cycleId, cycle: op.cycle, entries: op.entries || [], removed: op.removed || [], ts: op.ts || Date.now()
    });
    return filtered;
  }

  const sameEntry = (item) => (item.kind === 'upsert' || item.kind === 'delete')
    && (item.id === op.id || item.id === op.entry?.id || (op.id && item.entry?.id === op.id));

  if (op.kind === 'upsert' && op.entry?.id) {
    const prior = list.find(sameEntry);
    // Vale a versão de partida da primeira alteração que ainda não saiu do aparelho
    let { mode, base } = op;
    // (fila gravada pela versão anterior do app não tem mode: segue do jeito antigo)
    if (prior?.kind === 'upsert') ({ mode, base } = prior);
    else if (prior?.kind === 'delete' && mode) {
      // Desfez uma exclusão: se ela pode ter chegado à nuvem, o lançamento precisa ser recriado
      mode = prior.unsent ? 'create' : (prior.maybeSent ? 'restore' : 'edit');
      base = prior.base;
    }
    const tried = [...(prior?.tried || []), ...(op.tried || [])].slice(-5);
    const filtered = list.filter((item) => !sameEntry(item));
    filtered.push({
      kind: 'upsert', id: op.entry.id, entry: op.entry, ts: op.ts || Date.now(),
      ...(op.insertOnly ? { insertOnly: true } : {}),
      ...(mode ? { mode } : {}),
      ...(base ? { base } : {}),
      ...(tried.length ? { tried } : {})
    });
    return filtered;
  }

  if (op.kind === 'delete' && op.id) {
    const prior = list.find(sameEntry);
    const unsent = prior?.kind === 'upsert' && prior.mode === 'create';
    const base = prior ? prior.base : op.base;
    const was = op.was || prior?.entry || prior?.was;
    const tried = [...(prior?.tried || []), ...(op.tried || [])].slice(-5);
    const filtered = list.filter((item) => !sameEntry(item));
    filtered.push({
      kind: 'delete', id: op.id, ts: op.ts || Date.now(),
      ...(op.guarded ? { guarded: true } : {}),
      ...(base ? { base } : {}),
      ...(unsent ? { unsent: true } : {}),
      ...(op.maybeSent || (prior?.kind === 'delete' && prior.maybeSent) ? { maybeSent: true } : {}),
      ...(was ? { was } : {}),
      ...(tried.length ? { tried } : {})
    });
    return filtered;
  }

  return list;
}

/**
 * Aplica alterações locais ainda não sincronizadas sobre os dados base da nuvem/cache.
 */
export function applyQueueToState(baseState = {}, queue = []) {
  let nextSettings = baseState.settings ? { ...baseState.settings } : baseState.settings;
  let nextEntries = Array.isArray(baseState.entries) ? baseState.entries.map((e) => ({ ...e })) : [];

  for (const op of queue || []) {
    if (!op) continue;
    if (op.kind === 'settings' && op.settings) {
      nextSettings = {
        ...nextSettings,
        ...op.settings,
        // Conferência e meta: a nuvem pode ter uma mais nova que a da fila
        ...(op.settings.extras ? { extras: newestExtras(nextSettings?.extras, op.settings.extras) } : {})
      };
    } else if (op.kind === 'upsert' && op.entry?.id) {
      const idx = nextEntries.findIndex((e) => e.id === op.entry.id);
      if (idx >= 0) nextEntries[idx] = { ...op.entry };
      // Edição do que já não existe (excluído ou compactado em outro aparelho) não volta à tela
      else if (op.mode !== 'edit') nextEntries.push({ ...op.entry });
    } else if (op.kind === 'rollover') {
      const removed = new Set((op.removed || []).map((item) => item.id));
      const added = new Set((op.entries || []).map((item) => item.id));
      nextEntries = [
        ...nextEntries.filter((e) => !removed.has(e.id) && !added.has(e.id)),
        ...(op.entries || []).map((e) => ({ ...e }))
      ];
    } else if (op.kind === 'delete' && op.id) {
      nextEntries = nextEntries.filter((e) => e.id !== op.id);
    }
  }

  return { settings: nextSettings, entries: nextEntries };
}

/**
 * Detecta falhas prováveis de conectividade/offline para enfileirar em vez de descartar.
 */
export function isLikelyNetworkError(err) {
  if (typeof globalThis.navigator !== 'undefined' && globalThis.navigator.onLine === false) {
    return true;
  }
  const msg = String(err?.message || err || '').toLowerCase();
  return /failed to fetch|networkerror|network request failed|load failed|offline|timeout|fetch/i.test(msg);
}

export function loadUserCache(userId, storageOverride) {
  const storage = getSafeStorage(storageOverride);
  if (!storage || !userId) return null;
  try {
    const raw = storage.getItem(`${STORAGE_KEYS.CACHE_PREFIX}${userId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function saveUserCache(userId, state, storageOverride) {
  const storage = getSafeStorage(storageOverride);
  if (!storage || !userId || !state) return false;
  try {
    storage.setItem(
      `${STORAGE_KEYS.CACHE_PREFIX}${userId}`,
      JSON.stringify({ settings: state.settings, entries: state.entries || [], updatedAt: Date.now() })
    );
    return true;
  } catch {
    return false; // sem espaço: quem chamou decide o que avisar
  }
}

export function loadSyncQueue(userId, storageOverride) {
  const storage = getSafeStorage(storageOverride);
  if (!storage || !userId) return [];
  try {
    const raw = storage.getItem(`${STORAGE_KEYS.QUEUE_PREFIX}${userId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveSyncQueue(userId, queue, storageOverride) {
  const storage = getSafeStorage(storageOverride);
  if (!storage || !userId) return false;
  try {
    if (!queue || queue.length === 0) {
      storage.removeItem(`${STORAGE_KEYS.QUEUE_PREFIX}${userId}`);
    } else {
      storage.setItem(`${STORAGE_KEYS.QUEUE_PREFIX}${userId}`, JSON.stringify(queue));
    }
    return true;
  } catch {
    return false;
  }
}

// A resposta pode ter se perdido com o envio já feito: guarda o conteúdo para não o tomar por de outro
function rememberSentContent(userId, sent, storage) {
  if (sent.kind === 'delete' && !sent.guarded) {
    // A exclusão pode ter valido mesmo sem resposta: quem desfizer agora precisa recriar
    saveSyncQueue(userId, loadSyncQueue(userId, storage).map((item) => {
      if (item.id !== sent.id) return item;
      if (item.kind === 'delete') return { ...item, maybeSent: true };
      return item.kind === 'upsert' && item.mode === 'edit' ? { ...item, mode: 'restore' } : item;
    }), storage);
    return;
  }
  if (sent.kind !== 'upsert' || !sent.mode) return;
  const queue = loadSyncQueue(userId, storage).map((item) => (
    item.id === sent.id && (item.kind === 'upsert' || item.kind === 'delete')
      ? { ...item, tried: [...(item.tried || []), sent.entry].slice(-5) }
      : item
  ));
  saveSyncQueue(userId, queue, storage);
}

// O que a pessoa alterou enquanto o envio estava no ar parte agora do que acabou de ser gravado
function rebaseOp(item, sent, { version, missing }) {
  if (item.id !== sent.id || (item.kind !== 'upsert' && item.kind !== 'delete')) return item;
  const { base: _base, tried: _tried, unsent: _unsent, ...rest } = item;
  // Desfazer só recria o que a própria exclusão apagou: se já não existia, a conferência continua
  if (sent.kind === 'delete') return item.kind === 'upsert' && item.mode && !missing ? { ...rest, mode: 'restore' } : item;
  if (sent.kind !== 'upsert') return item;
  return { ...rest, ...(item.kind === 'upsert' && item.mode ? { mode: 'edit' } : {}), ...(version ? { base: version } : {}) };
}

// ==================== ALTERAÇÕES QUE NÃO VALERAM (outro aparelho tinha uma versão mais nova) ====================
export function loadConflicts(userId, storageOverride) {
  const storage = getSafeStorage(storageOverride);
  if (!storage || !userId) return [];
  try {
    const parsed = JSON.parse(storage.getItem(`${STORAGE_KEYS.CONFLICTS_PREFIX}${userId}`) || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** Guarda o que a pessoa digitou até ela ver o aviso. Devolve false se o aparelho não conseguiu. */
export function addConflict(userId, conflict, storageOverride) {
  const storage = getSafeStorage(storageOverride);
  if (!storage || !userId) return false;
  const list = loadConflicts(userId, storage).filter((item) => item.key !== conflict.key);
  try {
    storage.setItem(`${STORAGE_KEYS.CONFLICTS_PREFIX}${userId}`, JSON.stringify([...list, conflict]));
    return true;
  } catch {
    return false;
  }
}

export function clearConflicts(userId, storageOverride) {
  getSafeStorage(storageOverride)?.removeItem(`${STORAGE_KEYS.CONFLICTS_PREFIX}${userId}`);
}

/**
 * Envia a fila item a item, relendo o armazenamento a cada passo para respeitar o que o usuário
 * alterou durante o envio (nunca reenvia uma versão que já foi substituída).
 * - Falha de rede interrompe; recusa do servidor mantém o item na fila e segue para os demais.
 * - Itens `guarded` (exclusões da virada de ciclo) só saem se nada falhou antes deles.
 */
export async function drainSyncQueue({ userId, send, isActive = () => true, storage } = {}) {
  const attempted = new Set();
  let synced = 0;
  let error = null;

  while (isActive()) {
    const op = loadSyncQueue(userId, storage).find(
      (item) => !attempted.has(JSON.stringify(item)) && !(error && item?.guarded)
    );
    if (!op) break;
    const fingerprint = JSON.stringify(op);
    attempted.add(fingerprint);

    let result;
    try {
      result = await send(op);
    } catch (err) {
      error = err;
      if (isLikelyNetworkError(err)) {
        rememberSentContent(userId, op, storage);
        break;
      }
      // O que vier depois de um encerramento de ciclo depende dele
      if (op.kind === 'rollover') break;
      continue;
    }

    const remaining = loadSyncQueue(userId, storage)
      .filter((item) => JSON.stringify(item) !== fingerprint)
      .map((item) => (result?.status === 'ok' ? rebaseOp(item, op, result) : item));
    saveSyncQueue(userId, remaining, storage);
    synced += 1;
  }

  return { synced, error };
}

/**
 * Conta alterações ainda não enviadas guardadas neste aparelho (qualquer conta).
 */
export function countStoredPendingOps(storageOverride) {
  const storage = getSafeStorage(storageOverride);
  if (!storage) return 0;
  let total = 0;
  try {
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key?.startsWith(STORAGE_KEYS.QUEUE_PREFIX)) {
        total += loadSyncQueue(key.slice(STORAGE_KEYS.QUEUE_PREFIX.length), storage).length;
      }
    }
  } catch { /* ignore */ }
  return total;
}

/** Descarta o que não foi enviado, de qualquer conta. Só depois de a pessoa confirmar. */
export function discardStoredPendingOps(storageOverride) {
  const storage = getSafeStorage(storageOverride);
  if (!storage) return;
  const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i));
  keys.filter((key) => key.startsWith(STORAGE_KEYS.QUEUE_PREFIX) || key.startsWith(STORAGE_KEYS.CONFLICTS_PREFIX))
    .forEach((key) => storage.removeItem(key));
}

export function hasCompletedOnboarding(userId, storageOverride) {
  const storage = getSafeStorage(storageOverride);
  if (!storage || !userId) return false;
  try {
    return storage.getItem(`${STORAGE_KEYS.ONBOARDING_PREFIX}${userId}`) === '1';
  } catch {
    return false;
  }
}

export function markOnboardingCompleted(userId, storageOverride) {
  const storage = getSafeStorage(storageOverride);
  if (!storage || !userId) return;
  try {
    storage.setItem(`${STORAGE_KEYS.ONBOARDING_PREFIX}${userId}`, '1');
  } catch { /* ignore */ }
}
