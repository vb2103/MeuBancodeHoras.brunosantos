import { addDaysToISO, formatDateBR, getLocalDateISO, isValidISODate, isWeekendISO } from './config.js';

const MAX_DURATION_MINUTES = 300 * 60;

/**
 * Converte entradas como "01:30", "8:00", "1.5", "1,5h", "8h30", "90m"
 * em minutos inteiros positivos. Retorna null se inválido.
 */
export function parseDurationToMinutes(rawValue, { min = 1, max = MAX_DURATION_MINUTES } = {}) {
  if (rawValue === null || rawValue === undefined) return null;
  if (typeof rawValue === 'number') {
    if (!Number.isFinite(rawValue)) return null;
    const mins = Math.round(rawValue * 60);
    return mins >= min && mins <= max ? mins : null;
  }

  const text = String(rawValue).trim().toLowerCase();
  if (!text || text.startsWith('-')) return null;

  const colonMatch = text.match(/^(\d{1,4}):([0-5]\d)$/);
  if (colonMatch) {
    const total = Number(colonMatch[1]) * 60 + Number(colonMatch[2]);
    return total >= min && total <= max ? total : null;
  }

  const hmMatch = text.match(/^(\d{1,4})\s*h(?:\s*([0-5]?\d)\s*m?)?$/);
  if (hmMatch) {
    const h = Number(hmMatch[1]);
    const m = hmMatch[2] ? Number(hmMatch[2]) : 0;
    if (m >= 60) return null;
    const total = h * 60 + m;
    return total >= min && total <= max ? total : null;
  }

  const minOnlyMatch = text.match(/^(\d{1,5})\s*(?:m|min|mins)$/);
  if (minOnlyMatch) {
    const total = Number(minOnlyMatch[1]);
    return total >= min && total <= max ? total : null;
  }

  const normalizedDecimal = text.replace(/h$/, '').replace(',', '.');
  if (/^\d+(?:\.\d+)?$/.test(normalizedDecimal)) {
    const num = Number(normalizedDecimal);
    if (!Number.isFinite(num)) return null;
    const total = Math.round(num * 60);
    return total >= min && total <= max ? total : null;
  }

  return null;
}

/**
 * Formata minutos inteiros em HH:MM (ex.: 90 -> "01:30", -90 -> "-01:30").
 */
export function formatHHMM(totalMinutes, forceSign = false) {
  const mins = Math.round(Number(totalMinutes) || 0);
  const absMins = Math.abs(mins);
  const hh = String(Math.floor(absMins / 60)).padStart(2, '0');
  const mm = String(absMins % 60).padStart(2, '0');
  let prefix = '';
  if (mins < 0) prefix = '-';
  else if (forceSign && mins > 0) prefix = '+';
  return `${prefix}${hh}:${mm}`;
}

export function minutesToDecimalHours(totalMinutes) {
  const mins = Math.round(Number(totalMinutes) || 0);
  return Number((mins / 60).toFixed(4));
}

export function formatDaysFromMinutes(totalMinutes, dailyMinutes = 480) {
  const base = Math.max(1, Math.round(Number(dailyMinutes) || 480));
  const days = Math.round(Number(totalMinutes) || 0) / base;
  return `${days.toFixed(1).replace(/^-(0\.0)$/, '$1').replace('.', ',')} dias`;
}

/** Ciclo encerrado é guardado sem o que cada linha somou ou descontou; o PDF e o Excel precisam disso. */
export function withDeltaMinutes(rows) {
  return rows.map((row) => {
    const mins = Number(row.minutes) || 0;
    return { ...row, deltaMinutes: row.type === 'credit' ? mins : -mins };
  });
}

/** Na tela, na mensagem e nos arquivos: "1 dia", "2 dias", "1,8 dias". */
export function formatDaysForScreen(totalMinutes, dailyMinutes = 480) {
  return formatDaysFromMinutes(totalMinutes, dailyMinutes).replace(/^(-?)1,0 dias$/, '$11 dia').replace(',0 ', ' ');
}

/** 1.4 vira "1,4x"; 1 vira "1,0x". */
export function formatMultiplier(multiplier) {
  const mult = Number(multiplier);
  const safe = Number.isFinite(mult) && mult > 0 ? mult : 1;
  const text = Number.isInteger(safe) ? safe.toFixed(1) : String(safe);
  return `${text.replace('.', ',')}x`;
}

export function applyMultiplierToMinutes(workedMinutes, multiplier = 1.0) {
  const base = Math.round(Number(workedMinutes) || 0);
  const mult = Number(multiplier);
  if (!Number.isFinite(mult) || mult <= 0) return base;
  // toFixed evita que 50 × 1,13 (56,4999…) arredonde para baixo
  return Math.round(Number((base * mult).toFixed(6)));
}

/**
 * Ordenação cronológica determinística alinhada ao índice (user_id, date, created_at).
 */
export function compareEntriesChrono(a, b) {
  const dateDiff = (a.date || '').localeCompare(b.date || '');
  if (dateDiff !== 0) return dateDiff;

  const createdDiff = (a.createdAt || '').localeCompare(b.createdAt || '');
  if (createdDiff !== 0) return createdDiff;

  if (a.type !== b.type) {
    return a.type === 'credit' ? -1 : 1;
  }
  return String(a.id || '').localeCompare(String(b.id || ''));
}

export function getExpiryBadge(expiryIso, remainingMinutes = null, todayIso = getLocalDateISO(), totalMinutes = null) {
  if (!expiryIso || !isValidISODate(expiryIso)) {
    return {
      label: 'Sem prazo',
      badgeClass: 'text-slate-400',
      isAlert: false,
      isExpired: false,
      daysRemaining: null
    };
  }

  if (remainingMinutes !== null && remainingMinutes <= 0) {
    return {
      label: `${formatDateBR(expiryIso)} (já usadas)`,
      badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/70',
      isAlert: false,
      isExpired: false,
      daysRemaining: null
    };
  }

  const partialSuffix = (
    remainingMinutes !== null &&
    totalMinutes !== null &&
    remainingMinutes > 0 &&
    remainingMinutes < totalMinutes
  ) ? `, restam ${formatHHMM(remainingMinutes)}` : '';

  const [ty, tm, td] = todayIso.split('-').map(Number);
  const [ey, em, ed] = expiryIso.split('-').map(Number);
  const diffDays = Math.round((Date.UTC(ey, em - 1, ed) - Date.UTC(ty, tm - 1, td)) / 86400000);

  if (diffDays < 0) {
    return {
      label: `${formatDateBR(expiryIso)} (venceram${partialSuffix})`,
      badgeClass: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800',
      isAlert: true,
      isExpired: true,
      daysRemaining: diffDays
    };
  }

  if (diffDays <= 60) {
    return {
      label: `${formatDateBR(expiryIso)} (${diffDays === 0 ? 'hoje' : diffDays === 1 ? 'amanhã' : `em ${diffDays} dias`}${partialSuffix})`,
      badgeClass: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
      isAlert: true,
      isExpired: false,
      daysRemaining: diffDays
    };
  }

  return {
    label: partialSuffix ? `${formatDateBR(expiryIso)} (restam ${formatHHMM(remainingMinutes)})` : formatDateBR(expiryIso),
    badgeClass: 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
    isAlert: false,
    isExpired: false,
    daysRemaining: diffDays
  };
}

/**
 * Monta mensagem curta e estado visual da faixa compacta de vencimentos/expirados.
 */
export function buildExpiryAlertSummary(urgentItems = [], { isFilteredExpiring = false, summaryProjectedMinutes = 0, openMinutes = null } = {}) {
  const validItems = Array.isArray(urgentItems)
    ? urgentItems.filter((item) => (Number(item?.remainingMinutes) || 0) > 0)
    : [];

  // Horas em aberto têm prioridade sobre o saldo projetado: uma folga marcada para depois do prazo zera o projetado, mas não salva as horas
  if (validItems.length === 0 || (openMinutes ?? summaryProjectedMinutes) <= 0) {
    return null;
  }

  const totalUrgentMinutes = validItems.reduce((sum, item) => sum + item.remainingMinutes, 0);
  const expiredItems = validItems.filter((item) => item.expiryBadge?.isExpired);
  const upcomingItems = validItems.filter((item) => !item.expiryBadge?.isExpired);
  const hasExpired = expiredItems.length > 0;
  const hasUpcoming = upcomingItems.length > 0;

  if (isFilteredExpiring) {
    return {
      totalUrgentMinutes,
      count: validItems.length,
      hasExpired,
      hasUpcoming,
      tone: 'filtered',
      actionLabel: 'Mostrar tudo',
      text: `Só as horas que venceram ou vencem em breve (${formatHHMM(totalUrgentMinutes)})`
    };
  }

  let text = '';
  if (hasExpired && !hasUpcoming) {
    text = `${formatHHMM(totalUrgentMinutes)} já venceram, mas continuam no seu saldo`;
  } else if (!hasExpired && hasUpcoming) {
    if (upcomingItems.length === 1) {
      const days = upcomingItems[0].expiryBadge?.daysRemaining ?? 0;
      if (days === 0) text = `${formatHHMM(totalUrgentMinutes)} vencem hoje`;
      else if (days === 1) text = `${formatHHMM(totalUrgentMinutes)} vencem amanhã`;
      else text = `${formatHHMM(totalUrgentMinutes)} vencem em ${days} dias`;
    } else {
      text = `${formatHHMM(totalUrgentMinutes)} vencem em breve`;
    }
  } else {
    text = `${formatHHMM(expiredItems.reduce((sum, item) => sum + item.remainingMinutes, 0))} já venceram e ${formatHHMM(upcomingItems.reduce((sum, item) => sum + item.remainingMinutes, 0))} vencem em breve`;
  }

  return {
    totalUrgentMinutes,
    count: validItems.length,
    hasExpired,
    hasUpcoming,
    tone: hasExpired ? 'expired' : 'warning',
    actionLabel: 'Ver',
    text
  };
}

/**
 * Folga sugerida para usar as horas do alerta: até 1 dia, no último dia útil livre antes do prazo.
 * Se só há horas já vencidas (que continuam no saldo), sugere o próximo dia útil livre.
 */
export function suggestLeaveForUrgentHours(urgentItems = [], entries = [], { dailyMinutes = 480, todayISO = getLocalDateISO(), isHoliday = () => false } = {}) {
  const open = (urgentItems || []).filter((item) => (Number(item?.remainingMinutes) || 0) > 0);
  if (!open.length) return null;

  const busy = new Set((entries || []).filter((entry) => entry.type === 'debit').map((entry) => entry.date));
  const isFree = (iso) => !isWeekendISO(iso) && !busy.has(iso) && !isHoliday(iso);
  const deadline = open.map((item) => item.expiry).filter((iso) => iso >= todayISO).sort()[0];
  const tomorrow = addDaysToISO(todayISO, 1);

  let date = '';
  for (let day = deadline; day && day >= tomorrow && !date; day = addDaysToISO(day, -1)) if (isFree(day)) date = day;
  for (let i = 0, day = tomorrow; i < 60 && !date && !deadline; i += 1, day = addDaysToISO(day, 1)) if (isFree(day)) date = day;

  const total = open.reduce((sum, item) => sum + Math.round(Number(item.remainingMinutes)), 0);
  return { date: date || deadline || tomorrow, minutes: Math.min(total, Number(dailyMinutes) || 480) };
}

/**
 * Formata a 3ª linha condicional nos cards mobile apenas para créditos vencidos ou próximos do vencimento.
 */
export function formatUrgentExpiryCardNote(item, remainingMinutes, todayIso = getLocalDateISO()) {
  if (!item || item.type !== 'credit' || !item.expiry || !isValidISODate(item.expiry)) {
    return null;
  }
  const totalMins = Math.max(0, Math.round(Number(item.minutes) || 0));
  const remMins = Math.max(0, Math.round(Number(remainingMinutes ?? totalMins) || 0));
  if (remMins <= 0) return null;

  const badge = getExpiryBadge(item.expiry, remMins, todayIso, totalMins);
  if (!badge.isAlert) return null;

  const dateText = formatDateBR(item.expiry);
  const statusPhrase = badge.isExpired ? `Venceu em ${dateText}` : `Vence em ${dateText}`;
  const text = remMins < totalMins
    ? `Restam ${formatHHMM(remMins)}. ${statusPhrase}`
    : statusPhrase;

  return {
    text,
    isExpired: badge.isExpired,
    remainingMinutes: remMins,
    daysRemaining: badge.daysRemaining
  };
}

/**
 * Calcula saldo acumulado em minutos inteiros e abate débitos via FIFO
 * nos créditos ordenados pelo vencimento mais próximo.
 *
 * Folga já tirada desconta primeiro das horas vencidas, que ficam no saldo até serem usadas.
 * Folga prevista segue a mesma ordem, mas as horas que vencem antes dela continuam em aberto em
 * `remainingMap` (com alerta) até a folga ser realizada. `carryRemainingMap` já abate todas as
 * folgas e mantém a soma igual ao saldo projetado (usado na virada de ciclo).
 */
export function computeChronologicalAndFIFO(entries, todayIso = getLocalDateISO()) {
  const sorted = [...entries].sort(compareEntriesChrono);
  let runningMinutes = 0;

  const chrono = sorted.map((item) => {
    const mins = Math.max(0, Math.round(Number(item.minutes ?? Math.round((Number(item.hours) || 0) * 60))));
    const worked = Math.max(0, Math.round(Number(item.workedMinutes ?? mins)));
    const deltaMinutes = item.type === 'credit' ? mins : -mins;
    runningMinutes += deltaMinutes;
    return {
      ...item,
      minutes: mins,
      workedMinutes: worked,
      multiplier: Number(item.multiplier) || 1.0,
      deltaMinutes,
      runningMinutes
    };
  });

  const creditBuckets = chrono
    .filter((e) => e.type === 'credit')
    .sort((a, b) => {
      const expA = a.expiry || '9999-12-31';
      const expB = b.expiry || '9999-12-31';
      const cmp = expA.localeCompare(expB);
      return cmp !== 0 ? cmp : compareEntriesChrono(a, b);
    });

  const remainingMap = new Map(creditBuckets.map((bucket) => [bucket.id, bucket.minutes]));
  const carryRemainingMap = new Map(remainingMap);
  const debits = chrono.filter((e) => e.type === 'debit');

  const realFirst = [...creditBuckets.filter((c) => c.status !== 'planned'), ...creditBuckets.filter((c) => c.status === 'planned')];
  const targetOf = (d) => {
    if (!isWriteOffEntry(d)) return [];
    const ref = /\(ref\. (\d{2})\/(\d{2})\/(\d{4})\)/.exec(d.notes || '');
    if (!ref) return [];
    const title = String(d.title).split(' — ').slice(1).join(' — ').trim();
    const clean = (t) => String(t || '').replace(/\s*\((?:Plantão\/Feriado|Feriado)\)\s*$/i, '').trim();
    return creditBuckets.filter((c) => c.date === `${ref[3]}-${ref[2]}-${ref[1]}` && clean(c.title) === title);
  };
  const orderFor = (d) => {
    if (d.status === 'planned') return creditBuckets;
    const t = targetOf(d);
    return t.length ? [...t, ...realFirst.filter((c) => !t.includes(c))] : realFirst;
  };
  const isBaixa = (e) => e.status !== 'planned' && targetOf(e).length > 0;

  for (const debit of [
    ...debits.filter(isBaixa),
    ...debits.filter((e) => e.status !== 'planned' && !isBaixa(e)),
    ...debits.filter((e) => e.status === 'planned')
  ]) {
    let pending = debit.minutes;
    for (const credit of orderFor(debit)) {
      if (pending <= 0) break;
      const consumed = Math.min(carryRemainingMap.get(credit.id), pending);
      if (consumed <= 0) continue;
      pending -= consumed;
      carryRemainingMap.set(credit.id, carryRemainingMap.get(credit.id) - consumed);

      const expiresBeforeLeave = debit.status === 'planned' && credit.expiry && credit.expiry < debit.date;
      if (!expiresBeforeLeave) {
        remainingMap.set(credit.id, remainingMap.get(credit.id) - consumed);
      }
    }
  }

  const urgentItems = [];
  let openMinutes = 0;

  for (const credit of creditBuckets) {
    const remainingMinutes = remainingMap.get(credit.id) || 0;
    openMinutes += remainingMinutes;
    if (remainingMinutes <= 0 || !credit.expiry) continue;

    const badge = getExpiryBadge(credit.expiry, remainingMinutes, todayIso);
    if (badge.isAlert) {
      urgentItems.push({ ...credit, remainingMinutes, diffDays: badge.daysRemaining, expiryBadge: badge });
    }
  }

  let realizedMinutes = 0;
  let projectedMinutes = 0;
  let creditsMinutes = 0;
  let creditsCount = 0;
  let debitsMinutes = 0;
  let debitsCount = 0;
  let realizedCreditsMinutes = 0;
  let realizedDebitsMinutes = 0;

  for (const item of chrono) {
    projectedMinutes += item.deltaMinutes;
    if (item.status === 'realized') {
      realizedMinutes += item.deltaMinutes;
      if (item.type === 'credit') realizedCreditsMinutes += item.minutes;
      else realizedDebitsMinutes += item.minutes;
    }
    if (item.type === 'credit') {
      creditsMinutes += item.minutes;
      creditsCount += 1;
    } else {
      debitsMinutes += item.minutes;
      debitsCount += 1;
    }
  }

  return {
    chrono,
    remainingMap,
    carryRemainingMap,
    urgentItems,
    summary: {
      realizedMinutes,
      projectedMinutes,
      openMinutes,
      creditsMinutes,
      creditsCount,
      debitsMinutes,
      debitsCount,
      realizedCreditsMinutes,
      realizedDebitsMinutes
    }
  };
}

/** Somas apenas do que já aconteceu, para as frases no passado ("você trabalhou"). */
function sumRealizedCredits(chronoEntries) {
  const totals = { worked: 0, credited: 0, holiday: 0, overtime: 0 };
  for (const item of chronoEntries) {
    if (item.type !== 'credit' || item.status === 'planned') continue;
    const mins = Math.max(0, Math.round(Number(item.minutes) || 0));
    totals.worked += Math.max(0, Math.round(Number(item.workedMinutes ?? mins)));
    totals.credited += mins;
    if (isHolidayEntry(item)) totals.holiday += mins;
    else if (item.category === 'overtime') totals.overtime += mins;
  }
  totals.bonus = Math.max(0, totals.credited - totals.worked);
  return totals;
}

/**
 * Calcula estatísticas amigáveis em linguagem simples, série mensal e detalhamento FIFO
 * dos créditos em aberto para os gráficos explicativos.
 */
export function computeAnalyticsSummary(chronoEntries, remainingMap = new Map(), dailyMinutes = 480, todayIso = getLocalDateISO()) {
  const dailyBase = Math.max(60, Math.round(Number(dailyMinutes) || 480));
  const monthNamesShort = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  const monthlyMap = new Map();

  let workedMinutesTotal = 0;
  let creditedMinutesTotal = 0;
  let debitedMinutesTotal = 0;
  let holidayCreditsMinutes = 0;
  let overtimeCreditsMinutes = 0;
  let otherCreditsMinutes = 0;

  for (const item of chronoEntries) {
    const mins = Math.max(0, Math.round(Number(item.minutes) || 0));
    const ym = isValidISODate(item.date) ? item.date.slice(0, 7) : '';
    if (ym && !monthlyMap.has(ym)) {
      const [y, m] = ym.split('-').map(Number);
      monthlyMap.set(ym, {
        monthKey: ym,
        label: `${monthNamesShort[(m - 1) % 12]}/${y.toString().slice(-2)}`,
        creditsMinutes: 0,
        debitsMinutes: 0,
        netMinutes: 0
      });
    }

    if (item.type === 'credit') {
      const worked = Math.max(0, Math.round(Number(item.workedMinutes ?? mins)));
      workedMinutesTotal += worked;
      creditedMinutesTotal += mins;

      if (isHolidayEntry(item)) holidayCreditsMinutes += mins;
      else if (item.category === 'overtime') overtimeCreditsMinutes += mins;
      else otherCreditsMinutes += mins;

      if (ym) {
        const bucket = monthlyMap.get(ym);
        bucket.creditsMinutes += mins;
        bucket.netMinutes += mins;
      }
    } else {
      debitedMinutesTotal += mins;
      if (ym) {
        const bucket = monthlyMap.get(ym);
        bucket.debitsMinutes += mins;
        bucket.netMinutes -= mins;
      }
    }
  }

  const bonusMinutes = Math.max(0, creditedMinutesTotal - workedMinutesTotal);

  let openRemainingMinutes = 0;
  let compensatedMinutes = 0;
  let expiringSoonMinutes = 0;
  let expiredMinutes = 0;
  const openBuckets = [];

  for (const item of chronoEntries) {
    if (item.type !== 'credit') continue;
    const total = Math.max(0, Math.round(Number(item.minutes) || 0));
    const rem = Math.max(0, Math.round(Number(remainingMap.get(item.id) ?? total)));
    const used = Math.max(0, total - rem);
    compensatedMinutes += used;
    if (rem <= 0) continue;

    openRemainingMinutes += rem;
    const badge = getExpiryBadge(item.expiry, rem, todayIso, total);
    if (badge.isExpired) expiredMinutes += rem;
    else if (badge.isAlert) expiringSoonMinutes += rem;

    openBuckets.push({
      id: item.id,
      date: item.date,
      title: item.title,
      expiry: item.expiry,
      status: item.status,
      totalMinutes: total,
      remainingMinutes: rem,
      usedMinutes: used,
      usedPct: total > 0 ? Math.round((used / total) * 100) : 0,
      badge
    });
  }

  openBuckets.sort((a, b) => {
    const expA = a.expiry || '9999-12-31';
    const expB = b.expiry || '9999-12-31';
    return expA.localeCompare(expB) || compareEntriesChrono(a, b);
  });

  const monthlySeries = Array.from(monthlyMap.values()).sort((a, b) => a.monthKey.localeCompare(b.monthKey));
  const safeOpenMinutes = Math.max(0, openRemainingMinutes - expiredMinutes - expiringSoonMinutes);

  return {
    dailyMinutes: dailyBase,
    realized: sumRealizedCredits(chronoEntries),
    workedMinutesTotal,
    creditedMinutesTotal,
    debitedMinutesTotal,
    bonusMinutes,
    holidayCreditsMinutes,
    overtimeCreditsMinutes,
    otherCreditsMinutes,
    openRemainingMinutes,
    compensatedMinutes,
    expiringSoonMinutes,
    expiredMinutes,
    safeOpenMinutes,
    nextCriticalBucket: openBuckets.find((b) => b.expiry) || null,
    openBuckets,
    monthlySeries
  };
}

/**
 * Converte horário de relógio "HH:MM" (00:00..23:59) em minutos desde meia-noite.
 */
export function parseClockToMinutes(clockStr) {
  if (typeof clockStr !== 'string') return null;
  const match = clockStr.trim().match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * Calcula duração líquida trabalhada pelo ponto (Entrada, Intervalo ou Almoço, Saída),
 * com suporte automático a turno noturno que cruza a meia-noite.
 */
export function computePunchBalance({
  entryTime,
  breakStart = '',
  breakEnd = '',
  exitTime,
  breakMinutes = null,
  dailyMinutes = 480,
  compareWithJourney = false
} = {}) {
  const start = parseClockToMinutes(entryTime);
  const rawEnd = parseClockToMinutes(exitTime);
  if (start === null || rawEnd === null || start === rawEnd) return null; // entrada igual à saída não é um dia de 24h

  const crossesMidnight = rawEnd <= start;
  const end = crossesMidnight ? rawEnd + 24 * 60 : rawEnd;
  const totalSpan = end - start;

  let resolvedBreakMinutes = 0;
  if (breakMinutes !== null && breakMinutes !== undefined && Number.isFinite(Number(breakMinutes))) {
    resolvedBreakMinutes = Math.max(0, Math.round(Number(breakMinutes)));
    if (resolvedBreakMinutes >= totalSpan) return null;
  } else if (breakStart && breakEnd) {
    const bStart = parseClockToMinutes(breakStart);
    let bEnd = parseClockToMinutes(breakEnd);
    if (bStart === null || bEnd === null) return null;
    if (bEnd <= bStart) bEnd += 24 * 60;
    resolvedBreakMinutes = bEnd - bStart;
    if (resolvedBreakMinutes < 0 || resolvedBreakMinutes >= totalSpan) return null;
  }

  const workedMinutes = totalSpan - resolvedBreakMinutes;
  if (workedMinutes <= 0) return null;

  const journeyMinutes = Math.max(1, Math.round(Number(dailyMinutes) || 480));
  const diffMinutes = compareWithJourney ? (workedMinutes - journeyMinutes) : workedMinutes;

  return {
    crossesMidnight,
    totalSpan,
    workedMinutes,
    breakMinutes: resolvedBreakMinutes,
    journeyMinutes,
    diffMinutes,
    suggestedType: diffMinutes >= 0 ? 'credit' : 'debit',
    durationMinutes: Math.abs(diffMinutes)
  };
}

/**
 * Identifica se um lançamento deve ser tratado como feriado mesmo em registros legados.
 */
export function isHolidayEntry(entry) {
  if (!entry) return false;
  if (entry.category === 'holiday') return true;
  if (entry.type !== 'credit') return false;
  const title = (entry.title || '').toLowerCase();
  const notes = (entry.notes || '').toLowerCase();
  return /feriado|carnaval|tiradentes|finados|natal|confraterniza|corpus|independ|aparecida|república|consciência|sexta-feira santa|paixão de cristo|revolução/i.test(`${title} ${notes}`);
}

/**
 * Identifica lançamentos especiais de Saldo Inicial (armazenados com category 'adjustment').
 */
export function isInitialBalanceEntry(entry) {
  return Boolean(entry?.category === 'adjustment' && /^Saldo inicial/i.test(String(entry.title || '').trim()));
}

/**
 * Identifica lançamentos de baixa/encerramento de créditos expirados ou fechamento de ciclo.
 */
export function isWriteOffEntry(entry) {
  return Boolean(entry?.category === 'adjustment' && /^(?:Baixa por vencimento|Fechamento de ciclo)/i.test(String(entry.title || '').trim()));
}

/** Título das horas encerradas como o app mostra. O gravado não muda: é por ele que o app as reconhece. */
export function getWriteOffTitle(title) {
  const rename = (label) => (part) => (/—/.test(part) ? `${label}: ` : label);
  return String(title || '').trim()
    .replace(/^Baixa por vencimento(?:\s+—\s+(?=\S)|$)/i, rename('Venceram sem usar'))
    .replace(/^Fechamento de ciclo(?:\s+—\s+(?=\S)|$)/i, rename('A empresa pagou'));
}

/** Nome da soma de saídas: baixa não é folga, mas também sai do saldo. */
export function getDebitsLabel(list = []) {
  return list.some((entry) => entry.type === 'debit' && entry.status !== 'planned' && isWriteOffEntry(entry)) ? 'Folgas e horas encerradas' : 'Folgas tiradas';
}

/**
 * Mascara exibição de horas mantendo o sinal para o Modo Privacidade.
 */
export function maskPrivacyHours(hhmmStr) {
  const s = String(hhmmStr ?? '');
  if (s.startsWith('+')) return '+••:••';
  if (s.startsWith('-')) return '-••:••';
  return '••:••';
}

/**
 * Mascara exibição de dias para o Modo Privacidade.
 */
export function maskPrivacyDays(daysStr, includeSuffix = false) {
  const raw = String(daysStr ?? '');
  const hasNegative = raw.startsWith('-');
  const prefix = hasNegative ? '-' : '';
  return includeSuffix ? `${prefix}•• dias de folga` : `${prefix}•• dias`;
}

/**
 * Mascara valores numéricos em horas e dias dentro dos modelos da aba RH,
 * mantendo datas (DD/MM/AAAA), títulos e estrutura legíveis.
 */
export function maskPrivacyTemplateText(text) {
  return String(text ?? '')
    .replace(/[+-]?\b\d{2,}:\d{2}\b/g, '•••••')
    .replace(/-?\b\d+(?:,\d+)?\s+dias\b/g, '•• dias');
}

/**
 * Define rótulo dinâmico da pílula de prazos conforme vencidos/próximos/misto.
 */
export function formatExpiringQuickPillLabel(alertSummary) {
  const count = Number(alertSummary?.count) || 0;
  if (count <= 0) return 'Vencem logo';
  const hasExpired = Boolean(alertSummary?.hasExpired);
  const hasUpcoming = Boolean(alertSummary?.hasUpcoming);
  if (hasExpired && hasUpcoming) return `Venceram ou vencem logo (${count})`;
  if (hasExpired) return `Vencidas (${count})`;
  return `Vencem logo (${count})`;
}
