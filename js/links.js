import { STORAGE_KEYS, addDaysToISO, isValidISODate } from './config.js';
import { SECTOR_CATALOG, UNION_CATALOG, findSectorByCode, findUnionByCode } from './rules-catalog.js';
import { formatHHMM, formatMultiplier } from './time.js';

/**
 * O que chega ao app por link: a regra passada por um colega (?regra=) e as horas informadas na página
 * "Quando vencem as minhas horas?" (?dia=, ?prazo=, ?h=, ?m=). Tudo é dado de fora: só passa o que tem
 * o formato e os limites certos, e nada é aplicado ou salvo sem a pessoa confirmar.
 */

const RULE_FORMAT = /^(?:([us])-([a-z_]{2,30})|p)-(\d{2,4})-(\d(?:\.\d{1,4})?)-(\d(?:\.\d{1,4})?)-(\d{2,3})$/;
const PENDING_TTL_MS = 7 * 24 * 60 * 60 * 1000;

// ==================== REGRA ====================

/** Só o código da regra e quatro números. Nada de nome, saldo, lançamentos ou texto livre. */
export function buildRuleCode(settings = {}) {
  const { unionMode, unionCode, companySector } = settings;
  let origin = 'p';
  if (unionMode === 'union' && findUnionByCode(unionCode)) origin = `u-${unionCode}`;
  if (unionMode === 'sector' && findSectorByCode(companySector)) origin = `s-${companySector}`;
  const decimal = (value) => String(Number(Number(value).toFixed(4)));
  return [
    origin,
    Math.round(Number(settings.dailyMinutes)),
    decimal(settings.overtimeMultiplier),
    decimal(settings.holidayMultiplier),
    Math.round(Number(settings.expiryDays))
  ].join('-');
}

/** Devolve a regra do link, ou null se algo estiver fora do formato ou dos limites do app. */
export function parseRuleCode(raw) {
  const match = typeof raw === 'string' && raw.length <= 80 ? raw.match(RULE_FORMAT) : null;
  if (!match) return null;
  const [, kind, code = ''] = match;
  const known = kind === 'u' ? UNION_CATALOG : (kind === 's' ? SECTOR_CATALOG : null);
  if (known && !known.some((item) => item.code === code)) return null;
  const [dailyMinutes, overtimeMultiplier, holidayMultiplier, expiryDays] = match.slice(3).map(Number);
  const inRange = dailyMinutes >= 60 && dailyMinutes <= 1440
    && [overtimeMultiplier, holidayMultiplier].every((n) => n >= 0.5 && n <= 5)
    && expiryDays >= 15 && expiryDays <= 730;
  if (!inRange) return null;
  return {
    unionMode: { u: 'union', s: 'sector' }[kind] || 'custom',
    ...(kind === 'u' ? { unionCode: code, companySector: findUnionByCode(code).sector } : {}),
    ...(kind === 's' ? { companySector: code, unionCode: findSectorByCode(code).unionCode } : {}),
    dailyMinutes,
    overtimeMultiplier,
    holidayMultiplier,
    expiryDays
  };
}

export function buildRuleLink(settings, appUrl) {
  const url = new URL('app.html', appUrl);
  url.searchParams.set('regra', buildRuleCode(settings));
  return url.toString();
}

function ruleName(rule) {
  if (rule.unionMode === 'union') return (findUnionByCode(rule.unionCode)?.name || 'Regra personalizada').replace(' — ', ', ');
  if (rule.unionMode === 'sector') return findSectorByCode(rule.companySector)?.label || 'Regra personalizada';
  return 'Regra personalizada';
}

/** Linhas mostradas antes de enviar e ao receber: [rótulo, valor]. */
export function describeRule(rule) {
  return [
    ['Regra', ruleName(rule)],
    ['Jornada por dia', formatHHMM(rule.dailyMinutes)],
    ['Hora extra', formatMultiplier(rule.overtimeMultiplier)],
    ['Feriado trabalhado', formatMultiplier(rule.holidayMultiplier)],
    ['Prazo para usar', `${rule.expiryDays} dias`]
  ];
}

// ==================== HORAS DA PÁGINA DE PRAZO ====================

export function parseLinkEntry({ date, minutes, expiryDays } = {}) {
  if (!isValidISODate(date) || date < '2000-01-01' || date > '2099-12-31') return null;
  const mins = Number.isInteger(minutes) && minutes >= 0 && minutes <= 1500 ? minutes : 0;
  const days = Number.isInteger(expiryDays) && expiryDays >= 1 && expiryDays <= 730 ? expiryDays : null;
  return { category: 'overtime', date, minutes: mins, expiryDays: days };
}

/** Dados para abrir o formulário de horas ganhas; sem prazo no link, vale o da regra da pessoa. */
export function linkEntryToForm({ category, date, minutes, expiryDays }) {
  return { type: 'credit', category, date, minutes, ...(expiryDays ? { expiry: addDaysToISO(date, expiryDays) } : {}) };
}

// ==================== ESPERA ATÉ A PESSOA ENTRAR ====================
// Fica no aparelho porque o link de confirmação do e-mail costuma abrir outra aba.

let pending = null; // { rule: código, entry }

function storage() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

function readPending() {
  if (pending) return pending;
  pending = {};
  try {
    const saved = JSON.parse(storage()?.getItem(STORAGE_KEYS.PENDING_LINK) || 'null');
    if (saved && Date.now() - Number(saved.savedAt) < PENDING_TTL_MS) pending = { rule: saved.rule, entry: saved.entry };
  } catch { /* conteúdo estragado: ignora */ }
  return pending;
}

function writePending(change) {
  pending = { ...readPending(), ...change };
  try {
    if (pending.rule || pending.entry) {
      storage()?.setItem(STORAGE_KEYS.PENDING_LINK, JSON.stringify({ ...pending, savedAt: Date.now() }));
    } else {
      storage()?.removeItem(STORAGE_KEYS.PENDING_LINK);
    }
  } catch { /* sem espaço: vale só nesta aba */ }
}

export const loadPendingRule = () => parseRuleCode(readPending().rule);
export const loadPendingEntry = () => parseLinkEntry(readPending().entry || {});
export const clearPendingRule = () => writePending({ rule: null });
export const clearPendingEntry = () => writePending({ entry: null });
export const clearPendingLink = () => writePending({ rule: null, entry: null });

/** Guarda o que veio no endereço. Devolve true se havia uma regra que não dá para usar. */
export function receiveLaunch(launch) {
  if (launch.hours !== null || launch.minutes !== null || launch.date) {
    const minutes = (Number(launch.hours) || 0) * 60 + (Number(launch.minutes) || 0);
    writePending({ entry: parseLinkEntry({ date: launch.date, minutes, expiryDays: launch.expiryDays }) });
  }
  if (!launch.rule) return false;
  if (!parseRuleCode(launch.rule)) return true;
  writePending({ rule: launch.rule });
  return false;
}
