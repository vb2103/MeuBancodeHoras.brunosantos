import { STORAGE_KEYS, addDaysToISO, generateUUID, getLocalDateISO, isWeekendISO } from './config.js';
import { createDefaultSettings } from './db.js';
import { getHolidayNameForDate } from './holidays.js';
import { applyMultiplierToMinutes, computeChronologicalAndFIFO } from './time.js';

function getSafeStorage(storageOverride) {
  if (storageOverride) return storageOverride;
  return typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null;
}

export function isGuestModeActive(storageOverride) {
  const storage = getSafeStorage(storageOverride);
  if (!storage) return false;
  try {
    return storage.getItem(STORAGE_KEYS.GUEST_ACTIVE) === '1';
  } catch {
    return false;
  }
}

export function setGuestModeActive(active, storageOverride) {
  const storage = getSafeStorage(storageOverride);
  if (!storage) return;
  try {
    if (active) storage.setItem(STORAGE_KEYS.GUEST_ACTIVE, '1');
    else storage.removeItem(STORAGE_KEYS.GUEST_ACTIVE);
  } catch { /* ignore */ }
}

export function isGuestBannerDismissed(storageOverride) {
  const storage = getSafeStorage(storageOverride);
  if (!storage) return false;
  try {
    return storage.getItem(STORAGE_KEYS.GUEST_BANNER_DISMISSED) === '1';
  } catch {
    return false;
  }
}

export function setGuestBannerDismissed(dismissed, storageOverride) {
  const storage = getSafeStorage(storageOverride);
  if (!storage) return;
  try {
    if (dismissed) storage.setItem(STORAGE_KEYS.GUEST_BANNER_DISMISSED, '1');
    else storage.removeItem(STORAGE_KEYS.GUEST_BANNER_DISMISSED);
  } catch { /* ignore */ }
}

export function loadGuestState(storageOverride) {
  const storage = getSafeStorage(storageOverride);
  const fallback = { settings: createDefaultSettings('Modo Teste'), entries: [] };
  if (!storage) return fallback;
  try {
    const raw = storage.getItem(STORAGE_KEYS.GUEST_STATE);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return {
      settings: parsed?.settings ? { ...createDefaultSettings('Modo Teste'), ...parsed.settings } : fallback.settings,
      entries: Array.isArray(parsed?.entries) ? parsed.entries : []
    };
  } catch {
    return fallback;
  }
}

export function saveGuestState(state, storageOverride) {
  const storage = getSafeStorage(storageOverride);
  if (!storage || !state) return false;
  try {
    storage.setItem(
      STORAGE_KEYS.GUEST_STATE,
      JSON.stringify({
        settings: state.settings || createDefaultSettings('Modo Teste'),
        entries: Array.isArray(state.entries) ? state.entries : [],
        updatedAt: Date.now()
      })
    );
    return true;
  } catch {
    return false;
  }
}

export function clearGuestState(storageOverride) {
  const storage = getSafeStorage(storageOverride);
  if (!storage) return;
  try {
    storage.removeItem(STORAGE_KEYS.GUEST_STATE);
    storage.removeItem(STORAGE_KEYS.GUEST_ACTIVE);
    storage.removeItem(STORAGE_KEYS.GUEST_BANNER_DISMISSED);
  } catch { /* ignore */ }
}

/** Dia de trabalho mais perto da data, andando de um em um no sentido pedido. */
function nearestWorkday(dateISO, step, uf) {
  let day = dateISO;
  while (isWeekendISO(day) || getHolidayNameForDate(day, uf)) day = addDaysToISO(day, step);
  return day;
}

/** Último feriado em dia de semana antes da data. Sem nenhum dentro do prazo, fica a data de 10 dias atrás. */
function lastHolidayBefore(dateISO, uf, maxDays) {
  for (let back = 1; back <= maxDays; back += 1) {
    const day = addDaysToISO(dateISO, -back);
    if (!isWeekendISO(day) && getHolidayNameForDate(day, uf)) return day;
  }
  return addDaysToISO(dateISO, -10);
}

/**
 * Gera 5 lançamentos realistas de exemplo marcados com isDemo: true.
 */
export function createDemoEntries(settings = createDefaultSettings(), baseDateISO = getLocalDateISO()) {
  const daily = Number(settings?.dailyMinutes) || 480;
  const otMult = Number(settings?.overtimeMultiplier) || 1.5;
  const holMult = Number(settings?.holidayMultiplier) || 1.4;
  const expDays = Number(settings?.expiryDays) || 180;

  const dPastExpiring = addDaysToISO(baseDateISO, -(expDays - 14));
  const dPastExtra = addDaysToISO(baseDateISO, -22);
  const uf = settings?.stateUf || 'SP';
  const dPastHol = lastHolidayBefore(baseDateISO, uf, Math.max(10, expDays - 15));
  const dPastLeave = nearestWorkday(addDaysToISO(baseDateISO, -5), -1, uf);
  const dPlanned = nearestWorkday(addDaysToISO(baseDateISO, 12), 1, uf);

  return [
    {
      id: generateUUID(),
      date: dPastExpiring,
      title: 'Plantão',
      type: 'credit',
      minutes: applyMultiplierToMinutes(180, otMult),
      workedMinutes: 180,
      multiplier: otMult,
      category: 'overtime',
      status: 'realized',
      expiry: addDaysToISO(dPastExpiring, expDays),
      notes: 'Isto é só um exemplo',
      isDemo: true,
      createdAt: new Date().toISOString()
    },
    {
      id: generateUUID(),
      date: dPastExtra,
      title: 'Fechamento do mês',
      type: 'credit',
      minutes: applyMultiplierToMinutes(120, otMult),
      workedMinutes: 120,
      multiplier: otMult,
      category: 'overtime',
      status: 'realized',
      expiry: addDaysToISO(dPastExtra, expDays),
      notes: 'Isto é só um exemplo',
      isDemo: true,
      createdAt: new Date().toISOString()
    },
    {
      id: generateUUID(),
      date: dPastHol,
      title: 'Feriado trabalhado',
      type: 'credit',
      minutes: applyMultiplierToMinutes(daily, holMult),
      workedMinutes: daily,
      multiplier: holMult,
      category: 'holiday',
      status: 'realized',
      expiry: addDaysToISO(dPastHol, expDays),
      notes: 'Isto é só um exemplo',
      isDemo: true,
      createdAt: new Date().toISOString()
    },
    {
      id: generateUUID(),
      date: dPastLeave,
      title: 'Saí mais cedo',
      type: 'debit',
      minutes: Math.round(daily / 2),
      workedMinutes: Math.round(daily / 2),
      multiplier: 1.0,
      category: 'time_off',
      status: 'realized',
      expiry: '',
      notes: 'Isto é só um exemplo',
      isDemo: true,
      createdAt: new Date().toISOString()
    },
    {
      id: generateUUID(),
      date: dPlanned,
      title: 'Folga',
      type: 'debit',
      minutes: daily,
      workedMinutes: daily,
      multiplier: 1.0,
      category: 'time_off',
      status: 'planned',
      expiry: '',
      notes: 'Isto é só um exemplo',
      isDemo: true,
      createdAt: new Date().toISOString()
    }
  ];
}

export function partitionGuestEntries(entriesList = []) {
  const realEntries = [];
  const demoEntries = [];
  for (const item of entriesList || []) {
    if (!item) continue;
    if (item.isDemo) demoEntries.push(item);
    else realEntries.push(item);
  }
  return {
    realEntries,
    demoEntries,
    hasRealEntries: realEntries.length > 0,
    hasOnlyDemo: demoEntries.length > 0 && realEntries.length === 0
  };
}

/**
 * Decide qual fluxo de migração executar quando um usuário no modo teste entra/cria conta na nuvem.
 */
export function computeGuestMigrationPlan({ guestEntries = [], cloudEntries = [], guestCycles = [], isNewAccount = false } = {}) {
  const { realEntries, hasRealEntries } = partitionGuestEntries(guestEntries);
  if (!hasRealEntries && !guestCycles.length) {
    return { action: 'silent', realEntries: [], balanceMinutes: 0 };
  }
  const { summary } = computeChronologicalAndFIFO(realEntries);
  if (isNewAccount || !Array.isArray(cloudEntries) || cloudEntries.length === 0) {
    return {
      action: 'new_account_prompt',
      realEntries,
      balanceMinutes: summary.projectedMinutes
    };
  }
  return {
    action: 'merge_prompt',
    realEntries,
    cloudCount: cloudEntries.length,
    balanceMinutes: summary.projectedMinutes
  };
}

/**
 * Mescla lançamentos locais do modo teste com a nuvem evitando duplicatas óbvias.
 */
export function mergeGuestWithCloudEntries(cloudEntries = [], realGuestEntries = []) {
  const contentKey = (e) => `${e.date}|${e.type}|${e.minutes}|${String(e.title || '').trim().toLowerCase()}`;
  // Um para um: dois lançamentos iguais no mesmo dia são dois; só se descarta o que a nuvem já tem
  const inCloud = new Map();
  for (const e of cloudEntries || []) inCloud.set(contentKey(e), (inCloud.get(contentKey(e)) || 0) + 1);
  const toInsert = [];
  for (const g of realGuestEntries || []) {
    const key = contentKey(g);
    if (inCloud.get(key) > 0) {
      inCloud.set(key, inCloud.get(key) - 1);
      continue;
    }
    const { isDemo: _drop, ...clean } = g;
    toInsert.push({ ...clean, id: clean.id || generateUUID() });
  }
  return toInsert;
}
