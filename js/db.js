import {
  ENTRY_CATEGORIES,
  LEAVE_STAGES,
  SUPABASE_ANON_KEY,
  SUPABASE_URL,
  deriveUUID,
  generateUUID,
  getLeaveStage,
  isValidISODate,
  isValidUUID
} from './config.js';
import { mergeArchivedCycles } from './cycles.js';
import { newestExtras, normalizeExtras } from './extras.js';
import { computeChronologicalAndFIFO, minutesToDecimalHours } from './time.js';

const DELETE_BATCH_SIZE = 100;
const FETCH_PAGE_SIZE = 1000;

// A sessão que chega pelo endereço é retirada antes de o Supabase a usar sozinho:
// só vale depois que a pessoa confirma de qual conta é (ver auth.js).
function takeSessionFromUrl() {
  const location = globalThis.window?.location;
  if (!location?.hash) return null;
  const params = new URLSearchParams(location.hash.slice(1));
  const accessToken = params.get('access_token');
  if (!accessToken) return null;
  globalThis.window.history.replaceState(globalThis.window.history.state, '', `${location.pathname}${location.search}`);
  const refreshToken = params.get('refresh_token');
  return refreshToken ? { accessToken, refreshToken, type: params.get('type') || '' } : null;
}

export const linkSession = takeSessionFromUrl();

const REQUEST_TIMEOUT_MS = 20000;

/** Sem isto, uma rede que não responde deixa o app em "Sincronizando" para sempre. */
function fetchWithTimeout(input, init = {}) {
  const controller = new AbortController();
  if (init.signal?.aborted) controller.abort(init.signal.reason);
  else init.signal?.addEventListener('abort', () => controller.abort(init.signal.reason));
  // O prazo vale também para o corpo: uma resposta que para no meio precisa terminar
  setTimeout(() => controller.abort(new DOMException('network timeout', 'AbortError')), REQUEST_TIMEOUT_MS);
  return fetch(input, { ...init, signal: controller.signal });
}

export const supabaseClient = globalThis.window?.supabase
  ? globalThis.window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { global: { fetch: fetchWithTimeout } })
  : null;

export function createDefaultSettings(userName = '') {
  return {
    userName,
    dailyMinutes: 480,
    expiryDays: 120,
    managerEmail: '',
    managerPhone: '',
    unionMode: 'sector',
    unionCode: 'sindpd_sp',
    companySector: 'tecnologia',
    overtimeMultiplier: 1.5,
    holidayMultiplier: 1.4,
    stateUf: 'SP'
  };
}

export function normalizeSettingsRow(row, fallbackName = '') {
  if (!row) return createDefaultSettings(fallbackName);
  const mins = (row.daily_minutes !== null && row.daily_minutes !== undefined)
    ? Math.round(Number(row.daily_minutes))
    : Math.round((Number(row.daily_hours) || 8) * 60);

  return {
    userName: row.user_name || fallbackName,
    dailyMinutes: mins > 0 ? mins : 480,
    expiryDays: Number(row.expiry_days) || 180,
    managerEmail: row.manager_email || '',
    managerPhone: row.manager_phone || '',
    unionMode: ['union', 'sector', 'custom'].includes(row.union_mode) ? row.union_mode : 'sector',
    unionCode: row.union_code || 'sindpd_sp',
    companySector: row.company_sector || 'tecnologia',
    overtimeMultiplier: Number(row.overtime_multiplier) > 0 ? Number(row.overtime_multiplier) : 1.5,
    holidayMultiplier: Number(row.holiday_multiplier) > 0 ? Number(row.holiday_multiplier) : 1.4,
    stateUf: (row.state_uf || 'SP').toUpperCase(),
    // Conferência com a empresa e meta de folga (migração 014); sem a coluna, o campo não existe
    ...('extras' in row ? { extras: normalizeExtras(row.extras) } : {})
  };
}

export function normalizeEntryRow(row) {
  const hasMinutes = row.minutes !== null && row.minutes !== undefined && Number.isFinite(Number(row.minutes));
  const minutes = hasMinutes
    ? Math.max(0, Math.round(Number(row.minutes)))
    : Math.max(0, Math.round((Number(row.hours) || 0) * 60));

  const workedMinutes = (row.worked_minutes !== null && row.worked_minutes !== undefined && Number.isFinite(Number(row.worked_minutes)))
    ? Math.max(0, Math.round(Number(row.worked_minutes)))
    : minutes;

  const validCategory = ENTRY_CATEGORIES[row.category] ? row.category : 'manual';

  return {
    id: row.id,
    date: row.date,
    title: row.title || '',
    type: row.type === 'debit' ? 'debit' : 'credit',
    minutes,
    workedMinutes,
    multiplier: Number(row.multiplier) > 0 ? Number(row.multiplier) : 1.0,
    category: validCategory,
    status: row.status === 'planned' ? 'planned' : 'realized',
    expiry: row.expiry || '',
    notes: row.notes || '',
    createdAt: row.created_at || '',
    // Andamento da folga (migração 010); sem a coluna, o campo não existe e não é enviado
    ...('leave_stage' in row ? { leaveStage: Object.hasOwn(LEAVE_STAGES, row.leave_stage || '') ? row.leave_stage : '' } : {}),
    // Versão definida pelo servidor (migração 009); sem a coluna, o campo não existe
    ...(row.updated_at ? { updatedAt: row.updated_at } : {})
  };
}

export function buildParamsPayload(settings, userId) {
  const dailyMinutes = Math.max(60, Math.round(Number(settings.dailyMinutes) || 480));
  return {
    user_id: userId,
    user_name: settings.userName || '',
    daily_hours: minutesToDecimalHours(dailyMinutes),
    daily_minutes: dailyMinutes,
    expiry_days: Math.max(15, Math.min(730, parseInt(settings.expiryDays, 10) || 180)),
    manager_email: settings.managerEmail || '',
    manager_phone: String(settings.managerPhone || '').replace(/\D/g, ''),
    union_mode: ['union', 'sector', 'custom'].includes(settings.unionMode) ? settings.unionMode : 'sector',
    union_code: settings.unionCode || 'sindpd_sp',
    company_sector: settings.companySector || 'tecnologia',
    overtime_multiplier: Number(settings.overtimeMultiplier) || 1.0,
    holiday_multiplier: Number(settings.holidayMultiplier) || 1.0,
    state_uf: (settings.stateUf || 'SP').toUpperCase()
  };
}

export function buildEntryPayload(entry, userId) {
  const minutes = Math.max(1, Math.round(Number(entry.minutes) || 0));
  const workedMinutes = Math.max(1, Math.round(Number(entry.workedMinutes ?? minutes)));
  return {
    id: isValidUUID(entry.id) ? entry.id : generateUUID(),
    user_id: userId,
    date: entry.date,
    title: String(entry.title || '').trim(),
    type: entry.type === 'debit' ? 'debit' : 'credit',
    hours: minutesToDecimalHours(minutes),
    minutes,
    worked_minutes: workedMinutes,
    multiplier: Number(entry.multiplier) > 0 ? Number(entry.multiplier) : 1.0,
    category: ENTRY_CATEGORIES[entry.category] ? entry.category : 'manual',
    status: entry.status === 'planned' ? 'planned' : 'realized',
    expiry: entry.type === 'credit' && isValidISODate(entry.expiry) ? entry.expiry : null,
    notes: String(entry.notes || '').trim(),
    ...(entry.leaveStage === undefined ? {} : { leave_stage: getLeaveStage(entry) || null })
  };
}

/**
 * Valida e normaliza uma lista de lançamentos vindos de backup JSON externo.
 */
export function validateAndNormalizeImportedEntries(rawList) {
  if (!Array.isArray(rawList)) {
    throw new Error('Estrutura de lançamentos inválida.');
  }

  const validEntries = [];
  let skippedCount = 0;

  for (const raw of rawList) {
    if (!raw || typeof raw !== 'object') {
      skippedCount += 1;
      continue;
    }

    const date = typeof raw.date === 'string' ? raw.date.trim() : '';
    const title = typeof raw.title === 'string' ? raw.title.trim() : '';
    const type = raw.type === 'credit' || raw.type === 'debit' ? raw.type : null;
    const status = raw.status === 'planned' ? 'planned' : (raw.status === 'realized' ? 'realized' : 'realized');

    let mins = null;
    if (raw.minutes !== undefined && raw.minutes !== null && Number.isFinite(Number(raw.minutes))) {
      mins = Math.round(Number(raw.minutes));
    } else if (raw.hours !== undefined && raw.hours !== null && Number.isFinite(Number(raw.hours))) {
      mins = Math.round(Number(raw.hours) * 60);
    }

    if (!isValidISODate(date) || !title || !type || !mins || mins <= 0) {
      skippedCount += 1;
      continue;
    }

    const id = isValidUUID(raw.id) ? raw.id : generateUUID();
    const expiry = type === 'credit' && isValidISODate(raw.expiry) ? raw.expiry : '';

    validEntries.push(normalizeEntryRow({
      id,
      date,
      title,
      type,
      minutes: mins,
      worked_minutes: raw.workedMinutes ?? raw.worked_minutes ?? mins,
      multiplier: raw.multiplier ?? 1.0,
      category: raw.category || 'manual',
      status,
      expiry,
      notes: typeof raw.notes === 'string' ? raw.notes : '',
      ...(Object.hasOwn(LEAVE_STAGES, String(raw.leaveStage || '')) ? { leave_stage: raw.leaveStage } : {}),
      created_at: typeof raw.createdAt === 'string' ? raw.createdAt : (typeof raw.created_at === 'string' ? raw.created_at : new Date().toISOString())
    }));
  }

  return { validEntries, skippedCount };
}

/** Ciclos arquivados vindos de um arquivo: só entram os que têm data de fechamento e lançamentos. */
export function normalizeImportedCycles(rawList) {
  if (!Array.isArray(rawList)) return [];
  const minutes = (value) => (Number.isFinite(Number(value)) ? Math.round(Number(value)) : 0);
  return rawList.flatMap((raw) => {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.entries) || !isValidISODate(raw.closedAt)) return [];
    const { validEntries } = validateAndNormalizeImportedEntries(raw.entries);
    return [{
      id: isValidUUID(raw.id) ? raw.id : deriveUUID(`cycle:${raw.closedAt}:${JSON.stringify(raw.entries)}`),
      name: String(raw.name || 'Ciclo arquivado').slice(0, 80),
      startedAt: isValidISODate(raw.startedAt) ? raw.startedAt : raw.closedAt,
      closedAt: raw.closedAt,
      ruleSummary: String(raw.ruleSummary || ''),
      settingsSnapshot: raw.settingsSnapshot && typeof raw.settingsSnapshot === 'object' ? raw.settingsSnapshot : {},
      finalBalanceMinutes: minutes(raw.finalBalanceMinutes),
      projectedBalanceMinutes: minutes(raw.projectedBalanceMinutes),
      entriesCount: validEntries.length,
      entries: computeChronologicalAndFIFO(validEntries, raw.closedAt).chrono
    }];
  });
}

/**
 * Ajusta o que veio de um backup ao que já existe aqui. Os ids do arquivo podem ser de outra conta
 * (o banco recusa): quem não é daqui ganha um id desta conta, sempre o mesmo para o mesmo arquivo.
 * Lançamento igual a um que já existe (um para um) não entra de novo.
 */
export function adaptImportedEntries(imported, current, ownerId = '') {
  const currentIds = new Set((current || []).map((e) => e.id));
  const contentKey = (e) => `${e.date}|${e.type}|${e.minutes}|${String(e.title || '').trim().toLowerCase()}`;
  const ownId = (e) => (ownerId ? deriveUUID(`import:${ownerId}:${e.id}`) : e.id);
  const result = new Map();
  const unknown = [];

  for (const entry of imported || []) {
    const id = currentIds.has(entry.id) ? entry.id : ownId(entry);
    if (currentIds.has(id)) result.set(id, { ...entry, id });
    else unknown.push(entry);
  }

  const free = new Map();
  for (const e of current || []) {
    if (!result.has(e.id)) free.set(contentKey(e), (free.get(contentKey(e)) || 0) + 1);
  }
  for (const entry of unknown) {
    const key = contentKey(entry);
    if (free.get(key) > 0) {
      free.set(key, free.get(key) - 1);
      continue;
    }
    const id = ownId(entry);
    result.set(id, { ...entry, id });
  }
  return [...result.values()];
}

/**
 * O que de um arquivo de cópia de segurança entra de fato:
 * - o que já foi para um ciclo encerrado fica de fora, senão as horas contariam duas vezes;
 * - o que ainda está na lista fica como está: o arquivo não desfaz alterações mais novas.
 */
export function selectBackupEntries(imported, current, cycles, ownerId = '') {
  const archivedIds = new Set((cycles || []).flatMap((cycle) => (cycle.entries || []).map((entry) => entry.id)));
  const currentIds = new Set((current || []).map((entry) => entry.id));
  const isArchived = ({ id }) => archivedIds.has(id) || Boolean(ownerId && archivedIds.has(deriveUUID(`import:${ownerId}:${id}`)));
  const open = (imported || []).filter((entry) => !isArchived(entry));
  return {
    incoming: adaptImportedEntries(open, current, ownerId).filter((entry) => !currentIds.has(entry.id)),
    archivedCount: (imported || []).length - open.length
  };
}

/**
 * O arquivo traz um ciclo encerrado com lançamentos que aqui seguem abertos, ou que já foram encerrados
 * aqui em outro ciclo? O que sobrou deles está no arquivo como lançamento novo: somar contaria em dobro.
 * 'none': não há relação. 'same': são exatamente os mesmos (ids em `ids`). 'mixed': não dá para juntar.
 */
export function compareClosedCycles(newCycles, openInFile, current, cycles, ownerId = '') {
  const contentKey = (e) => `${e.date}|${e.type}|${e.minutes}|${String(e.title || '').trim().toLowerCase()}`;
  const fullKey = (e) => `${contentKey(e)}|${e.expiry || ''}|${String(e.notes || '').trim()}`;
  const idsOf = (e) => (ownerId ? [e.id, deriveUUID(`import:${ownerId}:${e.id}`)] : [e.id]);
  const closed = (newCycles || []).flatMap((cycle) => cycle.entries || []);
  const archivedIds = new Set((cycles || []).flatMap((cycle) => (cycle.entries || []).map((e) => e.id)));
  if (closed.some((e) => idsOf(e).some((id) => archivedIds.has(id)))) return { relation: 'mixed', ids: new Set() };

  const open = new Map((current || []).map((e) => [e.id, e]));
  const ids = new Set();
  const unmatched = [];
  let changed = false;
  for (const entry of closed) {
    const id = idsOf(entry).find((candidate) => open.has(candidate));
    if (!id) {
      unmatched.push(entry);
      continue;
    }
    ids.add(id);
    changed ||= fullKey(open.get(id)) !== fullKey(entry);
  }

  // Mesmo lançamento com outro número (veio por outra conta): compara pelo conteúdo, um para um
  const free = new Map();
  const count = (key, step) => free.set(key, (free.get(key) || 0) + step);
  for (const e of current || []) if (!ids.has(e.id)) count(contentKey(e), 1);
  for (const e of openInFile || []) if (free.get(contentKey(e)) > 0) count(contentKey(e), -1);
  if (unmatched.some((e) => free.get(contentKey(e)) > 0)) return { relation: 'mixed', ids };
  if (!ids.size) return { relation: 'none', ids };
  return { relation: changed ? 'mixed' : 'same', ids };
}

function assertAuthenticatedUserId(userId) {
  if (!isValidUUID(userId)) {
    throw new Error('Sessão de usuário inválida ou não autenticada.');
  }
  return userId;
}

let pendingWrites = 0;
let onOwnerMissing = null;

/** Avisa quando o banco recusa gravar porque o dono da linha não existe (23503). É só um indício: quem ouve confere. */
export function watchMissingOwner(listener) {
  onOwnerMissing = listener;
}

function noticeMissingOwner(error) {
  if (error?.code === '23503') onOwnerMissing?.();
}

/** Gravações em andamento: enquanto houver, o que vier da nuvem pode estar atrasado. */
export function getPendingWrites() {
  return pendingWrites;
}

function tracked(write) {
  return async (...args) => {
    pendingWrites += 1;
    try {
      return await write(...args);
    } catch (error) {
      noticeMissingOwner(error);
      throw error;
    } finally {
      pendingWrites -= 1;
    }
  };
}

/** Versão atual de um lançamento na nuvem (null se foi excluído). */
export async function fetchEntryFromCloud(userId, entryId) {
  const uid = assertAuthenticatedUserId(userId);
  const { data, error } = await supabaseClient
    .from('bh_entries')
    .select('*')
    .eq('user_id', uid)
    .eq('id', entryId)
    .maybeSingle();
  if (error) throw error;
  return data ? normalizeEntryRow(data) : null;
}

/**
 * O Supabase devolve no máximo 1.000 linhas por consulta (ou menos, conforme o projeto):
 * busca em páginas até ter todas, senão os lançamentos mais novos somem do saldo.
 */
async function fetchAllEntryRows(userId) {
  const rows = new Map();
  let from = 0;
  for (;;) {
    const { data, error, count } = await supabaseClient
      .from('bh_entries')
      .select('*', { count: 'exact' })
      .eq('user_id', userId)
      .order('date', { ascending: true })
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(from, from + FETCH_PAGE_SIZE - 1);
    if (error) throw error;

    const before = rows.size;
    for (const row of data || []) rows.set(row.id, row);
    from += data?.length || 0;
    if (rows.size === before || (Number.isFinite(count) && rows.size >= count)) break;
  }
  return [...rows.values()];
}

/** Sem sessão válida o Supabase responde como visitante: listas vazias e exclusões que não apagam nada. */
export async function hasLiveSession() {
  try {
    const { data } = await supabaseClient.auth.getSession();
    return Boolean(data?.session);
  } catch {
    return false;
  }
}

export async function loadUserDataFromCloud(user) {
  const userId = assertAuthenticatedUserId(user?.id);
  const metaName = user.user_metadata?.full_name || user.email?.split('@')[0] || 'Colaborador';

  const { data: paramsData, error: paramsErr } = await supabaseClient
    .from('bh_params')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle();

  if (paramsErr) throw paramsErr;

  let settings;
  if (paramsData) {
    settings = normalizeSettingsRow(paramsData, metaName);
  } else {
    settings = createDefaultSettings(metaName);
    const { error: insertParamErr } = await supabaseClient
      .from('bh_params')
      .upsert(buildParamsPayload(settings, userId));
    if (insertParamErr) {
      noticeMissingOwner(insertParamErr);
      throw insertParamErr;
    }
  }

  const entries = (await fetchAllEntryRows(userId)).map(normalizeEntryRow);
  const archivedCycles = Array.isArray(paramsData?.archived_cycles) ? paramsData.archived_cycles : [];
  return { settings, entries, archivedCycles };
}

async function saveArchivedCyclesToCloudUntracked(userId, archivedCycles, onStatus, { removeIds = [] } = {}) {
  const uid = assertAuthenticatedUserId(userId);
  onStatus?.('saving');
  // Soma ao que já está na nuvem: outro aparelho pode ter arquivado ciclos que este não conhece
  let { data: row, error } = await supabaseClient
    .from('bh_params')
    .select('archived_cycles')
    .eq('user_id', uid)
    .maybeSingle();

  if (!error) {
    const removed = new Set(removeIds);
    const cloudCycles = Array.isArray(row?.archived_cycles) ? row.archived_cycles : [];
    const merged = mergeArchivedCycles(Array.isArray(archivedCycles) ? archivedCycles : [], cloudCycles)
      .filter((cycle) => !removed.has(cycle.id));
    ({ error } = await supabaseClient
      .from('bh_params')
      .update({ archived_cycles: merged })
      .eq('user_id', uid));
  }

  if (error) {
    const msg = String(error.message || '').toLowerCase();
    const code = String(error.code || '');
    if (code === '42703' || code === 'PGRST204' || msg.includes('archived_cycles')) {
      onStatus?.('ok');
      return { cloudSynced: false, schemaPending: true };
    }
    onStatus?.('error');
    throw error;
  }
  onStatus?.('ok');
  return { cloudSynced: true, schemaPending: false };
}
export const saveArchivedCyclesToCloud = tracked(saveArchivedCyclesToCloudUntracked);

/**
 * Conferência e meta junto do que já está na nuvem: outro aparelho pode ter gravado uma mais nova.
 * Sem a coluna (migração 014) nada é enviado e elas ficam só no aparelho.
 */
async function buildExtrasPayload(uid, extras) {
  if (!extras || !Object.keys(extras).length) return {};
  const { data, error } = await supabaseClient.from('bh_params').select('extras').eq('user_id', uid).maybeSingle();
  if (error && (error.code === '42703' || error.code === 'PGRST204')) return {};
  if (error) throw error;
  return { extras: { ...data?.extras, ...newestExtras(data?.extras, extras) } };
}

async function saveSettingsToCloudUntracked(userId, settings, onStatus) {
  const uid = assertAuthenticatedUserId(userId);
  onStatus?.('saving');
  let error;
  try {
    ({ error } = await supabaseClient
      .from('bh_params')
      .upsert({ ...buildParamsPayload(settings, uid), ...(await buildExtrasPayload(uid, settings.extras)) }));
  } catch (err) {
    error = err;
  }

  if (error) {
    onStatus?.('error');
    throw error;
  }
  onStatus?.('ok');
}
export const saveSettingsToCloud = tracked(saveSettingsToCloudUntracked);

/** { id: versão } das linhas devolvidas pelo banco (vazio antes da migração 009). */
function versionsOf(rows) {
  return Object.fromEntries((rows || []).filter((row) => row.updated_at).map((row) => [row.id, row.updated_at]));
}

async function upsertEntryToCloudUntracked(userId, entry, onStatus, { insertOnly = false } = {}) {
  const uid = assertAuthenticatedUserId(userId);
  onStatus?.('saving');
  const { data, error } = await supabaseClient
    .from('bh_entries')
    .upsert(buildEntryPayload(entry, uid), insertOnly ? { ignoreDuplicates: true } : undefined)
    .select();

  if (error) {
    onStatus?.('error');
    throw error;
  }
  onStatus?.('ok');
  return versionsOf(data);
}
export const upsertEntryToCloud = tracked(upsertEntryToCloudUntracked);

/**
 * Grava múltiplos lançamentos em uma única requisição HTTP (evita N+1).
 */
async function upsertEntriesBatchToCloudUntracked(userId, entriesList, onStatus, { insertOnly = false } = {}) {
  const uid = assertAuthenticatedUserId(userId);
  if (!entriesList || entriesList.length === 0) return {};
  onStatus?.('saving');
  const payloads = entriesList.map((entry) => buildEntryPayload(entry, uid));
  const { data, error } = await supabaseClient
    .from('bh_entries')
    .upsert(payloads, insertOnly ? { ignoreDuplicates: true } : undefined)
    .select();

  if (error) {
    onStatus?.('error');
    throw error;
  }
  onStatus?.('ok');
  return versionsOf(data);
}
export const upsertEntriesBatchToCloud = tracked(upsertEntriesBatchToCloudUntracked);

async function deleteEntryFromCloudUntracked(userId, entryId, onStatus) {
  const uid = assertAuthenticatedUserId(userId);
  onStatus?.('saving');
  const { error } = await supabaseClient
    .from('bh_entries')
    .delete()
    .eq('user_id', uid)
    .eq('id', entryId);

  if (error) {
    onStatus?.('error');
    throw error;
  }
  onStatus?.('ok');
}
export const deleteEntryFromCloud = tracked(deleteEntryFromCloudUntracked);

/**
 * Exclui somente os lançamentos informados, em lotes (o filtro viaja na URL).
 */
async function deleteEntriesFromCloudUntracked(userId, entryIds, onStatus) {
  const uid = assertAuthenticatedUserId(userId);
  const ids = (entryIds || []).filter(isValidUUID);
  onStatus?.('saving');
  for (let i = 0; i < ids.length; i += DELETE_BATCH_SIZE) {
    const { error } = await supabaseClient
      .from('bh_entries')
      .delete()
      .eq('user_id', uid)
      .in('id', ids.slice(i, i + DELETE_BATCH_SIZE));

    if (error) {
      onStatus?.('error');
      throw error;
    }
  }
  onStatus?.('ok');
}
export const deleteEntriesFromCloud = tracked(deleteEntriesFromCloudUntracked);

// ==================== GRAVAÇÃO SEM PASSAR POR CIMA DE OUTRO APARELHO ====================

/** O que um lançamento grava no banco, para comparar duas versões. */
export function entryContentKey(entry) {
  return JSON.stringify({ ...buildEntryPayload(entry, ''), leave_stage: getLeaveStage(entry) || null });
}

/** Grava só se a linha existir e, quando a versão é conhecida, ainda for aquela. */
async function updateEntryIfUnchanged(uid, payload, base) {
  let query = supabaseClient.from('bh_entries').update(payload).eq('user_id', uid).eq('id', payload.id);
  if (base) query = query.eq('updated_at', base);
  const { data, error } = await query.select();
  if (error) throw error;
  return data?.[0] || null;
}

async function writeEntry(uid, entry, { mode, base, tried = [] }) {
  const payload = buildEntryPayload(entry, uid);
  const saved = (row) => ({ status: 'ok', version: row.updated_at || '' });
  // archived: o ciclo encerrado já levou exatamente isto, então não há nada a avisar
  const checkArchived = async () => {
    const archived = (await fetchArchivedEntries(uid)).get(payload.id);
    if (!archived) return null;
    return entryContentKey(archived) === entryContentKey(entry)
      ? { status: 'ok', version: '', archived: true }
      : { status: 'conflict', current: null };
  };

  if (mode === 'edit') {
    const row = await updateEntryIfUnchanged(uid, payload, base);
    if (row) return saved(row);
  } else {
    // Envio sem resposta ou exclusão desfeita: pode já ter ido para um ciclo encerrado em outro aparelho
    if (tried.length || mode === 'restore') {
      const archived = await checkArchived();
      if (archived) return archived;
    }
    const { data, error } = await supabaseClient
      .from('bh_entries')
      .upsert(payload, { ignoreDuplicates: true })
      .select();
    if (error) throw error;
    if (data?.[0]) return saved(data[0]);
  }

  // Não gravou: excluído, compactado num ciclo ou alterado. Um lançamento que já existia não é recriado.
  const current = await fetchEntryFromCloud(uid, payload.id);
  if (!current) return (tried.length && (await checkArchived())) || { status: 'conflict', current: null };
  const currentKey = entryContentKey(current);
  if (currentKey === entryContentKey(entry)) return { status: 'ok', version: current.updatedAt || '' };
  // O que está lá foi este aparelho que gravou (a resposta se perdeu) ou é a versão de partida
  if ((base && current.updatedAt === base) || tried.some((sent) => entryContentKey(sent) === currentKey)) {
    const row = await updateEntryIfUnchanged(uid, payload, current.updatedAt);
    if (row) return saved(row);
  }
  return { status: 'conflict', current };
}

/**
 * mode: 'create' (nunca enviado), 'edit' (já existia) ou 'restore' (desfazer exclusão).
 * base: versão que a pessoa tinha na tela. tried: conteúdos já enviados sem resposta.
 * Devolve { status: 'ok', version } ou { status: 'conflict', current } (current null = não existe mais).
 */
async function saveEntryCheckedUntracked(userId, entry, onStatus, { mode, base, tried } = {}) {
  const uid = assertAuthenticatedUserId(userId);
  onStatus?.('saving');
  try {
    const result = await writeEntry(uid, entry, { mode, base, tried });
    onStatus?.('ok');
    return result;
  } catch (error) {
    onStatus?.('error');
    throw error;
  }
}
export const saveEntryChecked = tracked(saveEntryCheckedUntracked);

async function removeEntry(uid, entryId, { base, tried = [] }) {
  const attempt = async (version) => {
    let query = supabaseClient.from('bh_entries').delete().eq('user_id', uid).eq('id', entryId);
    if (version) query = query.eq('updated_at', version);
    const { data, error } = await query.select();
    if (error) throw error;
    return Boolean(data?.length);
  };
  const ours = (current) => tried.some((sent) => entryContentKey(sent) === entryContentKey(current));

  // Envio sem resposta e sem versão de partida: confere antes de apagar
  if (base || !tried.length) {
    if (await attempt(base)) return { status: 'ok' };
  }
  const current = await fetchEntryFromCloud(uid, entryId);
  if (!current) return { status: 'ok', missing: true };
  if (ours(current) && (await attempt(current.updatedAt))) return { status: 'ok' };
  return { status: 'conflict', current };
}

/** Exclui só se o lançamento ainda for o que a pessoa viu. */
async function deleteEntryCheckedUntracked(userId, entryId, onStatus, { base, tried } = {}) {
  const uid = assertAuthenticatedUserId(userId);
  onStatus?.('saving');
  try {
    const result = await removeEntry(uid, entryId, { base, tried });
    onStatus?.('ok');
    return result;
  } catch (error) {
    onStatus?.('error');
    throw error;
  }
}
export const deleteEntryChecked = tracked(deleteEntryCheckedUntracked);

/** Lançamentos (por id) já em ciclos arquivados na nuvem: as horas deles foram levadas para o ciclo novo. */
export async function fetchArchivedEntries(userId) {
  const uid = assertAuthenticatedUserId(userId);
  const { data, error } = await supabaseClient
    .from('bh_params')
    .select('archived_cycles')
    .eq('user_id', uid)
    .maybeSingle();
  if (error && error.code !== '42703') throw error;
  const cycles = Array.isArray(data?.archived_cycles) ? data.archived_cycles : [];
  return new Map(cycles.flatMap((cycle) => (cycle.entries || []).map((entry) => [entry.id, entry])));
}

/**
 * Encerra o ciclo em um passo só no banco (migração 009). removed: [{ id, base }]; cycle: o que vai ao histórico.
 * 'conflict': algo mudou em outro aparelho e nada foi gravado. 'unsupported': banco sem a migração.
 */
async function rolloverInCloudUntracked(userId, newEntries, removed, cycle, onStatus) {
  const uid = assertAuthenticatedUserId(userId);
  onStatus?.('saving');
  const { data, error } = await supabaseClient.rpc('bh_virar_ciclo', {
    p_novos: newEntries.map((entry) => buildEntryPayload(entry, uid)),
    p_remover: removed.map((item) => ({ id: item.id, versao: item.base || null })),
    p_ciclo: cycle || null
  });
  if (error) {
    if (error.code === 'PGRST202' || error.code === '42883') return { status: 'unsupported' };
    onStatus?.('error');
    throw error;
  }
  onStatus?.('ok');
  return data?.ok ? { status: 'ok', versions: data.versoes || {}, repeated: Boolean(data.repetido) } : { status: 'conflict' };
}
export const rolloverInCloud = tracked(rolloverInCloudUntracked);

/**
 * Envia feedback ou relato de problema para o Supabase (permite usuário autenticado ou anônimo).
 */
export async function submitFeedbackToCloud({
  userId = null,
  type = 'sugestao',
  message = '',
  appVersion = '1.0.0',
  platform = 'desktop'
}) {
  const cleanMsg = String(message || '').trim();
  if (cleanMsg.length < 5) {
    throw new Error('Escreva pelo menos 5 caracteres para enviar.');
  }
  if (!supabaseClient) {
    throw Object.assign(new Error('Serviço offline'), { code: 'OFFLINE' });
  }
  const normalizedType = type === 'problema' ? 'problema' : 'sugestao';
  const normalizedPlatform = platform === 'mobile' ? 'mobile' : 'desktop';
  const payload = {
    tipo: normalizedType,
    mensagem: cleanMsg.slice(0, 2000),
    versao_app: String(appVersion || '1.0.0').slice(0, 24),
    plataforma: normalizedPlatform
  };
  if (isValidUUID(userId)) {
    payload.user_id = userId;
  }

  const { error } = await supabaseClient
    .from('bh_feedback')
    .insert(payload);

  if (error) {
    throw error;
  }
  return { ok: true };
}
