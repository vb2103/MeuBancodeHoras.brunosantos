// Conferência com a empresa e meta de folga: contas e textos, sem tocar na tela (ver extras-ui.js).
import { addDaysToISO, deriveUUID, formatDateBR, isValidISODate, isWeekendISO } from './config.js';
import { computeOfflineHolidays } from './holidays.js';
import { getOwnerName } from './messages.js';
import { applyMultiplierToMinutes, computeChronologicalAndFIFO, formatHHMM, isHolidayEntry } from './time.js';
import { formatHourWorth } from './rules-catalog.js';

export const MAX_COMPANY_MINUTES = 999 * 60 + 59;
export const MAX_GOAL_DAYS = 60;
const MAX_ENTRIES_PER_REASON = 3;
const HOLIDAY_LOOKBACK_DAYS = 45;
const CARRIED_NOTE = 'Do ciclo anterior'; // sobra de um ciclo encerrado (ver cycles.js)

// ==================== O QUE FICA GUARDADO (bh_params.extras) ====================
const isStamp = (value) => Number.isFinite(value) && value > 0;
const isMinutes = (value) => Number.isInteger(value) && Math.abs(value) <= MAX_COMPANY_MINUTES * 10;

/** { data, empresa, app, em, boa? }. `boa` é a última conferência que bateu. */
function normalizeCheck(raw) {
  if (!raw || !isStamp(raw.em) || !isValidISODate(raw.data) || !isMinutes(raw.empresa) || !isMinutes(raw.app)) return null;
  const boa = isStamp(raw.boa?.em) && isValidISODate(raw.boa.data) ? { data: raw.boa.data, em: raw.boa.em } : null;
  return { data: raw.data, empresa: raw.empresa, app: raw.app, em: raw.em, ...(boa ? { boa } : {}) };
}

/** { dias, quando, nome, em }, ou só { em } quando a pessoa removeu a meta. */
function normalizeGoal(raw) {
  if (!raw || !isStamp(raw.em)) return null;
  const days = Number(raw.dias);
  if (!(days >= 0.5 && days <= MAX_GOAL_DAYS) || !Number.isInteger(days * 2)) return { em: raw.em };
  return {
    dias: days,
    quando: isValidISODate(raw.quando) ? raw.quando : '',
    nome: typeof raw.nome === 'string' ? raw.nome.trim().slice(0, 40) : '',
    em: raw.em
  };
}

/** Aceita qualquer coisa (banco, arquivo, aparelho) e devolve só o que é válido, sempre na mesma ordem. */
export function normalizeExtras(raw) {
  const conferencia = normalizeCheck(raw?.conferencia);
  const meta = normalizeGoal(raw?.meta);
  return { ...(conferencia ? { conferencia } : {}), ...(meta ? { meta } : {}) };
}

/** De cada informação vale a gravada por último, venha da nuvem, da fila ou do aparelho. */
export function newestExtras(...sources) {
  const result = {};
  for (const source of sources.map(normalizeExtras)) {
    for (const [key, value] of Object.entries(source)) {
      if (!result[key] || value.em > result[key].em) result[key] = value;
    }
  }
  return normalizeExtras(result);
}

export function sameExtras(a, b) {
  return JSON.stringify(normalizeExtras(a)) === JSON.stringify(normalizeExtras(b));
}

/** Marca a hora da gravação, sempre depois da anterior. Sem conteúdo, fica o registro de que foi removido. */
export function putExtra(extras, key, value, now = Date.now()) {
  const current = normalizeExtras(extras);
  return normalizeExtras({ ...current, [key]: { ...value, em: Math.max(now, (current[key]?.em || 0) + 1) } });
}

// ==================== CONFERIR COM A EMPRESA ====================
/**
 * Todos os lançamentos até a data, inclusive os de ciclos encerrados. O que passou de um ciclo para o
 * outro (as sobras) é contado uma vez só, no ciclo de origem. cycles: do mais novo para o mais antigo.
 */
export function getEntriesUntil(entries, cycles, dateISO) {
  const ordered = [...(cycles || [])].reverse()
    .sort((a, b) => String(a.closedAt || '').localeCompare(String(b.closedAt || '')));
  const first = ordered.findIndex((cycle) => cycle.closedAt >= dateISO);
  const lists = [...(first < 0 ? [] : ordered.slice(first).map((cycle) => cycle.entries || [])), entries || []];

  const found = new Map();
  const carriedIds = new Set();
  lists.forEach((list, index) => {
    for (const entry of list) {
      const isCarried = index > 0 && (carriedIds.has(entry.id) || entry.notes === CARRIED_NOTE);
      if (!isCarried && !found.has(entry.id) && entry.date <= dateISO) found.set(entry.id, entry);
    }
    if (index === lists.length - 1) return;
    for (const entry of list) {
      carriedIds.add(deriveUUID(`carry:${entry.id}`));
      carriedIds.add(deriveUUID(`carry-debit:${entry.id}`));
    }
  });
  return [...found.values()];
}

/** Saldo que o app tinha naquela data: só o que foi realizado, com as horas vencidas ainda no saldo. */
export function getBalanceOn(entries, cycles, dateISO) {
  return getEntriesUntil(entries, cycles, dateISO)
    .filter((entry) => entry.status !== 'planned')
    .reduce((sum, entry) => sum + (entry.type === 'credit' ? 1 : -1) * Math.round(Number(entry.minutes) || 0), 0);
}

/**
 * Possíveis motivos da diferença, tirados dos próprios lançamentos. Só entra o que explica o lado certo:
 * um crédito a mais no app não explica a empresa ter mais horas.
 * diff: saldo do app menos o da empresa. Devolve [{ id, exact, text, entries }], os que fecham a conta primeiro.
 */
export function findDifferenceReasons({ entries, cycles, settings, dateISO, diff, lastMatch = null, todayISO }) {
  if (!diff) return [];
  const gap = Math.abs(diff);
  const appHasMore = diff > 0;
  const recentFirst = (a, b) => b.date.localeCompare(a.date);
  const until = getEntriesUntil(entries, cycles, dateISO).sort(recentFirst);
  const realized = until.filter((entry) => entry.status !== 'planned');
  const credits = realized.filter((entry) => entry.type === 'credit');
  // Crédito a mais ou folga a menos no app: as duas coisas deixam o saldo daqui maior
  const suspects = realized.filter((entry) => (entry.type === 'credit') === appHasMore);
  const reasons = [];
  const add = (id, exact, text, list = []) => reasons.push({ id, exact, text, entries: list.slice(0, MAX_ENTRIES_PER_REASON) });

  const byContent = new Map();
  for (const entry of suspects) {
    const key = `${entry.date}|${entry.type}|${entry.minutes}`;
    byContent.set(key, [...(byContent.get(key) || []), entry]);
  }
  const repeated = [...byContent.values()].filter((list) => list.length > 1).slice(0, 2);
  for (const list of repeated) {
    add('repetido', list[0].minutes === gap, 'Tem horas iguais no mesmo dia. Veja se alguma está repetida.', list);
  }

  const seen = new Set(repeated.flat().map((entry) => entry.id));
  const sameValue = suspects.filter((entry) => entry.minutes === gap && !seen.has(entry.id));
  sameValue.forEach((entry) => seen.add(entry.id));
  if (sameValue.length) {
    add('valor', true, sameValue.length === 1
      ? 'Esta anotação tem o mesmo tamanho da diferença. Ela pode não estar no sistema da empresa.'
      : 'Estas anotações têm o mesmo tamanho da diferença. Alguma pode não estar no sistema da empresa.', sameValue);
  }

  // Folga tirada que segue prevista deixa o saldo daqui maior; crédito feito que segue previsto, menor
  const late = until.filter((entry) => entry.status === 'planned' && entry.date < todayISO && (entry.type === 'debit') === appHasMore);
  if (late.length) {
    const what = late.length === 1
      ? 'Isto ainda está marcado para depois, mas o dia já passou.'
      : 'Estas anotações ainda estão marcadas para depois, mas os dias já passaram.';
    add('previsto', late.some((entry) => entry.minutes === gap), `${what} Se você ${appHasMore ? 'tirou a folga' : 'fez essas horas'}, abra e confirme.`, late);
  }

  const bonusOf = (entry) => entry.minutes - Math.round(Number(entry.workedMinutes ?? entry.minutes));
  if (appHasMore) {
    const single = credits.filter((entry) => bonusOf(entry) === gap);
    const total = credits.reduce((sum, entry) => sum + Math.max(0, bonusOf(entry)), 0);
    if (single.length) {
      const [entry] = single;
      add('adicional', true, `Aqui 1 hora vale ${formatHourWorth(entry.multiplier)}. Se cada hora valesse 1 hora, seriam ${formatHHMM(entry.workedMinutes)} em vez de ${formatHHMM(entry.minutes)}. A diferença é exatamente essa.`, [entry]);
    } else if (total === gap) {
      add('adicional', true, `O que a sua regra dá a mais soma ${formatHHMM(total)}, o tamanho da diferença. A empresa pode contar cada hora como 1 hora.`);
    }
  } else {
    const withRule = (entry) => applyMultiplierToMinutes(entry.minutes, isHolidayEntry(entry) ? settings.holidayMultiplier : settings.overtimeMultiplier);
    const entry = credits.find((item) => item.notes !== CARRIED_NOTE && ['holiday', 'overtime'].includes(item.category) && bonusOf(item) === 0 && withRule(item) - item.minutes === gap);
    if (entry) {
      add('adicional', true, `Pela sua regra, isto valeria ${formatHHMM(withRule(entry))} em vez de ${formatHHMM(entry.minutes)}. A diferença é exatamente essa.`, [entry]);
    }
  }

  if (appHasMore) {
    const { chrono, remainingMap } = computeChronologicalAndFIFO(realized, dateISO);
    const expired = chrono.filter((entry) => entry.type === 'credit' && entry.expiry && entry.expiry < dateISO && remainingMap.get(entry.id) > 0);
    const minutes = expired.reduce((sum, entry) => sum + remainingMap.get(entry.id), 0);
    if (minutes) {
      add('vencidas', minutes === gap, `${formatHHMM(minutes)} já tinham vencido nesse dia e continuam no seu saldo. A empresa pode ter tirado essas horas.`, expired.sort(recentFirst));
    }
  } else {
    const firstDate = until.at(-1)?.date || dateISO;
    const lookback = addDaysToISO(dateISO, -HOLIDAY_LOOKBACK_DAYS);
    const from = firstDate > lookback ? firstDate : lookback;
    const busy = new Set(until.map((entry) => entry.date));
    const holidays = [...new Set([from.slice(0, 4), dateISO.slice(0, 4)])]
      .flatMap((year) => computeOfflineHolidays(year, settings.stateUf || 'SP'))
      .filter((day) => day.date >= from && day.date <= dateISO && !isWeekendISO(day.date) && !busy.has(day.date) && !String(day.scope).startsWith('Facultativo'))
      .sort(recentFirst)
      .slice(0, 2);
    if (holidays.length) {
      const names = holidays.map((day) => `${formatDateBR(day.date)} (${day.name})`).join(' e ');
      add('feriado', false, `${names}: feriado em dia de semana, sem nada anotado. Se você trabalhou, falta anotar.`);
    }
  }

  const recent = lastMatch ? suspects.filter((entry) => !seen.has(entry.id) && Date.parse(entry.createdAt || '') > lastMatch.em) : [];
  if (recent.length) {
    add('novos', false, `Anotado depois de ${formatDateBR(lastMatch.data)}, quando os dois saldos bateram.`, recent);
  }
  return reasons.sort((a, b) => Number(b.exact) - Number(a.exact));
}

export function buildCheckMessage({ dateISO, companyMinutes, appMinutes, settings }) {
  const owner = getOwnerName(settings);
  return `Olá, tudo bem?

Conferi o meu banco de horas. Em ${formatDateBR(dateISO)}, pelas minhas anotações, o saldo era ${formatHHMM(appMinutes, true)} e no sistema da empresa aparecia ${formatHHMM(companyMinutes, true)}, uma diferença de ${formatHHMM(Math.abs(appMinutes - companyMinutes))}.

Pode me enviar a lista das minhas horas até essa data para eu comparar com as minhas anotações, por favor?${owner ? `\n\n${owner}` : ''}`;
}

// ==================== META DE FOLGA ====================
export function getGoal(settings) {
  return settings?.extras?.meta?.dias ? settings.extras.meta : null;
}

/** "3 dias", "1 dia", "meio dia". */
export function formatGoalDays(days) {
  if (days === 0.5) return 'meio dia';
  return `${String(days).replace('.', ',')} ${days === 1 ? 'dia' : 'dias'}`;
}

/**
 * Quanto falta para a meta. Só conta hora já feita, e desconta as folgas já marcadas
 * até o dia da meta (todas, se ela não tem dia ou se o dia já passou).
 * As horas da folga saem na ordem de sempre (a que vence antes primeiro): é delas que vem o aviso.
 */
export function computeGoalProgress(entries, goal, dailyMinutes, todayISO) {
  const needed = Math.round(goal.dias * Math.max(60, Math.round(Number(dailyMinutes) || 480)));
  const limit = goal.quando && goal.quando >= todayISO ? goal.quando : '9999-12-31';
  const counted = (entries || []).filter((entry) => entry.status !== 'planned' || (entry.type === 'debit' && entry.date <= limit));
  const { chrono, carryRemainingMap, summary } = computeChronologicalAndFIFO(counted, todayISO);
  const available = summary.projectedMinutes;
  const plannedCredits = (entries || [])
    .filter((entry) => entry.type === 'credit' && entry.status === 'planned' && (!goal.quando || entry.date <= goal.quando))
    .reduce((sum, entry) => sum + Math.round(Number(entry.minutes) || 0), 0);

  let toUse = needed;
  let expiredMinutes = 0;
  let expiringMinutes = 0;
  let firstExpiry = '';
  const credits = chrono.filter((entry) => entry.type === 'credit')
    .sort((a, b) => (a.expiry || '9999-12-31').localeCompare(b.expiry || '9999-12-31'));
  for (const credit of credits) {
    const used = Math.min(toUse, carryRemainingMap.get(credit.id));
    if (used <= 0) continue;
    toUse -= used;
    if (credit.expiry && credit.expiry < todayISO) expiredMinutes += used;
    else if (credit.expiry && goal.quando && credit.expiry < goal.quando) {
      expiringMinutes += used;
      firstExpiry ||= credit.expiry;
    }
  }

  const missing = Math.max(0, needed - available);
  return {
    needed, available, missing, plannedCredits, expiredMinutes, expiringMinutes, firstExpiry,
    done: missing === 0,
    datePassed: Boolean(goal.quando) && goal.quando < todayISO
  };
}

/** A linha do início: "Faltam 06:24 para seus 3 dias". */
export function formatGoalLine(goal, progress) {
  const days = formatGoalDays(goal.dias);
  const target = `${goal.dias > 1 ? 'seus' : 'seu'} ${days}${goal.dias <= 1 ? ' de folga' : ''}`;
  return progress.done ? `Você já tem as horas para ${target}` : `Faltam ${formatHHMM(progress.missing)} para ${target}`;
}
