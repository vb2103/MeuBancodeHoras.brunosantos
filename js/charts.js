import { escapeHtml, formatDateBR } from './config.js';
import { computeChronologicalAndFIFO, computeAnalyticsSummary, formatDaysForScreen as formatDaysFromMinutes, formatHHMM, maskPrivacyHours } from './time.js';

let balanceChartInstance = null;
let monthlyChartInstance = null;

export function destroyCharts() {
  if (balanceChartInstance) {
    balanceChartInstance.destroy();
    balanceChartInstance = null;
  }
  if (monthlyChartInstance) {
    monthlyChartInstance.destroy();
    monthlyChartInstance = null;
  }
}

// Mesmas cores da lista do Início: verde = ganho, vermelho = folga tirada, laranja = marcada
function getChartColors(isDark) {
  return isDark
    ? { credit: '#10b981', debit: '#f43f5e', planned: '#f59e0b', line: '#818cf8', surface: '#0f172a', zero: 'rgba(148, 163, 184, 0.5)' }
    : { credit: '#059669', debit: '#e11d48', planned: '#d97706', line: '#4f46e5', surface: '#ffffff', zero: 'rgba(100, 116, 139, 0.55)' };
}

/** Resumo dos prazos, no alto de Horas que vencem. `tone`: 'is-vencida', 'is-perto' ou ''. */
export function describeDeadlines(analytics, formatHours = formatHHMM) {
  if (analytics.expiredMinutes > 0) {
    return {
      tone: 'is-vencida',
      title: `${formatHours(analytics.expiredMinutes)} já venceram`,
      text: 'Elas continuam no seu saldo e são as primeiras a sair na próxima folga. Combine logo uma folga com a empresa.'
    };
  }
  if (analytics.expiringSoonMinutes > 0) {
    return {
      tone: 'is-perto',
      title: `${formatHours(analytics.expiringSoonMinutes)} vencem em breve`,
      text: 'A folga desconta primeiro das horas que vencem antes. Marque uma folga antes do prazo.'
    };
  }
  const next = analytics.nextCriticalBucket;
  if (next) {
    return {
      tone: '',
      title: 'Nenhuma hora perto de vencer',
      text: `As próximas a vencer são ${formatHours(next.remainingMinutes)}, em ${formatDateBR(next.expiry)}.`
    };
  }
  let text = '';
  if (analytics.openBuckets.length) text = 'As horas que você tem estão sem prazo.';
  else if (analytics.creditedMinutesTotal > 0) text = 'As horas com prazo já foram usadas em folgas.';
  return { tone: '', title: 'Nenhuma hora para vencer', text };
}

function renderDeadlinesSummary(analytics, formatHours) {
  const { tone, title, text } = describeDeadlines(analytics, formatHours);
  document.getElementById('analyticsExpiryTitle').textContent = title;
  document.getElementById('analyticsExpiryText').textContent = text;
  document.getElementById('deadlinesSummary').className = `t1-situacao ${tone}`.trim();
}

function renderOriginCard(done, formatHours) {
  const title = document.getElementById('analyticsOriginTitle');
  const text = document.getElementById('analyticsOriginText');
  if (done.credited === 0) {
    title.textContent = 'Você ainda não anotou horas ganhas';
    text.textContent = 'Anote uma hora extra ou um feriado e veja aqui de onde vem o seu saldo.';
  } else if (done.bonus > 0) {
    title.textContent = `${formatHours(done.bonus, true)} a mais pela sua regra`;
    text.textContent = `Você trabalhou ${formatHours(done.worked)} e entraram ${formatHours(done.credited)}, pelo valor da hora na sua regra.`;
  } else {
    title.textContent = `${formatHours(done.credited)} ganhas`;
    text.textContent = `Feriados: ${formatHours(done.holiday)}. Horas extras: ${formatHours(done.overtime)}.`;
  }
}

/** As primeiras horas da lista; o que já venceu ou está perto de vencer nunca fica escondido. */
export function countVisibleBuckets(buckets, showAll) {
  if (showAll) return buckets.length;
  const urgent = buckets.filter(({ badge }) => badge.isExpired || badge.isAlert).length;
  return Math.min(buckets.length, Math.max(5, urgent));
}

function renderFifoExpiryTimeline(analytics, formatHours, showAll) {
  const buckets = analytics.openBuckets;
  const visible = countVisibleBuckets(buckets, showAll);
  const hiddenCount = buckets.length - visible;
  const moreBtn = document.getElementById('deadlinesMoreBtn');
  document.getElementById('deadlinesSection').classList.toggle('hidden', !buckets.length);
  moreBtn.classList.toggle('hidden', !hiddenCount);
  // A frase sobre encerrar só aparece quando o botão está na lista
  document.getElementById('writeoffHint').classList.toggle('hidden', !buckets.some(({ badge }) => badge.isExpired || badge.isAlert));
  moreBtn.textContent = hiddenCount === 1 ? 'Mostrar mais 1' : `Mostrar as outras ${hiddenCount}`;

  document.getElementById('expiryBreakdownContainer').innerHTML = buckets.slice(0, visible).map((bucket) => {
    const { isExpired, isAlert } = bucket.badge;
    const tone = isExpired ? 'is-vencida' : isAlert ? 'is-perto' : 's-fraco';
    const deadline = bucket.expiry
      ? `${isExpired ? 'Venceu' : 'Vence'} em ${formatDateBR(bucket.expiry)}`
      : 'Sem prazo';
    const title = escapeHtml(bucket.title);

    return `
      <div class="t1-hora">
        <div>
          <div class="s-meio">
            <h3>${title}</h3>
            <p class="${tone}">${bucket.status === 'planned' ? '<span class="s-tag">Marcada</span> ' : ''}${isExpired ? '<span class="s-tag is-vencida">Vencida</span> ' : ''}${deadline}</p>
          </div>
          <p><strong class="s-h t1-resta">${formatHours(bucket.remainingMinutes)}</strong>${bucket.usedMinutes > 0 ? ` <span class="s-fraco">de ${formatHours(bucket.totalMinutes)}</span>` : ''}</p>
        </div>
        <div class="t1-acoes">
          <button type="button" data-sim-minutes="${bucket.remainingMinutes}" aria-label="Simular folga com ${title}" class="sim-from-bucket-btn s-lk">Simular folga</button>
          ${isExpired || isAlert ? `<button type="button" data-bucket-id="${escapeHtml(bucket.id)}" aria-label="Encerrar essas horas, ${title}" class="writeoff-bucket-btn s-lk">Encerrar essas horas</button>` : ''}
        </div>
      </div>
    `;
  }).join('');
}

function formatChartAxisTick(hoursVal, showPlus, isCompact, privacyMode = false) {
  if (privacyMode) return '••h';
  const mins = Math.round(Number(hoursVal) * 60);
  if (isCompact && mins % 60 === 0) {
    const h = Math.trunc(mins / 60);
    if (h === 0) return '0h';
    return `${h > 0 && showPlus ? '+' : ''}${h}h`;
  }
  return formatHHMM(mins, showPlus);
}

function renderBalanceLineChart(chronoEntries, dailyMinutes, scope, isDark, gridColor, textColor, isCompact, fontSize, privacyMode = false) {
  const canvas = document.getElementById('balanceChart');
  const emptyBox = document.getElementById('balanceChartEmpty');
  const filtered = scope === 'realized'
    ? chronoEntries.filter((e) => e.status === 'realized')
    : chronoEntries;

  if (!filtered.length) {
    if (balanceChartInstance) {
      balanceChartInstance.destroy();
      balanceChartInstance = null;
    }
    canvas.classList.add('hidden');
    emptyBox?.classList.remove('hidden');
    return;
  }

  canvas.classList.remove('hidden');
  emptyBox?.classList.add('hidden');

  let acc = 0;
  const computed = filtered.map((e) => {
    acc += e.deltaMinutes;
    return { ...e, curveMinutes: acc };
  });

  const colors = getChartColors(isDark);
  const points = computed.map((entry) => ({ x: toDayNumber(entry.date), y: Number((entry.curveMinutes / 60).toFixed(4)) }));
  const firstDay = points[0].x;
  const lastDay = points[points.length - 1].x;
  const edgePadding = Math.max(1, (lastDay - firstDay) * 0.03);
  // Com a letra do aparelho maior, cabem menos datas embaixo do gráfico
  const axisTicks = spreadTicks(buildDateTicks(computed.map((e) => e.date), isCompact ? 4 : 6), (lastDay - firstDay) * (isCompact ? 0.17 : 0.11) * (fontSize / 14));
  const pointColors = computed.map((e) => (e.status !== 'realized' ? colors.planned : e.type === 'credit' ? colors.credit : colors.debit));

  if (balanceChartInstance) balanceChartInstance.destroy();
  balanceChartInstance = new window.Chart(canvas.getContext('2d'), {
    type: 'line',
    data: {
      datasets: [{
        label: 'Saldo',
        data: points,
        borderColor: colors.line,
        borderWidth: 2,
        backgroundColor: isDark ? 'rgba(129, 140, 248, 0.12)' : 'rgba(79, 70, 229, 0.08)',
        fill: 'origin',
        // O saldo só muda no dia do lançamento, por isso a linha anda em degraus
        stepped: 'before',
        segment: { borderDash: (ctx) => (computed[ctx.p1DataIndex]?.status !== 'realized' ? [5, 4] : undefined) },
        pointRadius: computed.length > 40 ? 2.5 : 4,
        pointHoverRadius: 7,
        pointBackgroundColor: pointColors,
        pointBorderColor: colors.surface,
        pointBorderWidth: 1.5
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      layout: { padding: { left: 0, right: 4, top: 6, bottom: 0 } },
      interaction: { mode: 'nearest', axis: 'x', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          enabled: !privacyMode,
          callbacks: {
            title: (items) => formatDateBR(computed[items?.[0]?.dataIndex ?? 0]?.date),
            label: (ctx) => {
              const entry = computed[ctx.dataIndex];
              if (!entry) return '';
              return `${entry.title}: ${formatHHMM(entry.deltaMinutes, true)}${entry.status === 'realized' ? '' : ' (marcada)'}`;
            },
            footer: (items) => {
              const entry = computed[items?.[items.length - 1]?.dataIndex];
              return entry
                ? `Saldo: ${formatHHMM(entry.curveMinutes, true)} (${formatDaysFromMinutes(entry.curveMinutes, dailyMinutes)})`
                : '';
            }
          }
        }
      },
      scales: {
        x: {
          type: 'linear',
          min: firstDay - edgePadding,
          max: lastDay + edgePadding,
          afterBuildTicks: (axis) => { axis.ticks = axisTicks.map(({ value }) => ({ value })); },
          grid: { display: false },
          ticks: {
            color: textColor,
            font: { size: fontSize },
            autoSkip: false,
            maxRotation: 0,
            callback: (value) => axisTicks.find((tick) => tick.value === value)?.label ?? ''
          }
        },
        y: {
          beginAtZero: true,
          grid: { color: (ctx) => (ctx.tick?.value === 0 ? colors.zero : gridColor) },
          border: { display: false },
          ticks: {
            color: textColor,
            font: { size: fontSize },
            maxTicksLimit: 6,
            callback: (val) => formatChartAxisTick(val, true, isCompact, privacyMode)
          }
        }
      }
    }
  });
}

function toDayNumber(isoDate) {
  const [year, month, day] = String(isoDate).split('-').map(Number);
  return Math.round(Date.UTC(year, month - 1, day) / 86400000);
}

// Marca o início dos meses; em períodos curtos, marca as próprias datas dos lançamentos
/** Tira as datas que ficariam escritas uma em cima da outra. */
function spreadTicks(ticks, minGap) {
  let last = -Infinity;
  return ticks.filter(({ value }) => {
    if (value - last < minGap) return false;
    last = value;
    return true;
  });
}

function buildDateTicks(dates, maxTicks) {
  const thin = (list) => {
    const step = Math.ceil(list.length / maxTicks);
    return list.filter((_, index) => index % step === 0);
  };
  const [firstYear, firstMonth] = dates[0].split('-').map(Number);
  const [lastYear, lastMonth] = dates[dates.length - 1].split('-').map(Number);
  const months = [];
  for (let m = firstYear * 12 + firstMonth; m < lastYear * 12 + lastMonth; m += 1) {
    const iso = `${Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, '0')}-01`;
    months.push({ value: toDayNumber(iso), label: `${iso.slice(5, 7)}/${iso.slice(2, 4)}` });
  }
  if (months.length >= 3) return thin(months);
  return thin([...new Set(dates)].map((iso) => ({ value: toDayNumber(iso), label: formatDateBR(iso).slice(0, 5) })));
}

function renderMonthlyBarsChart(analytics, isDark, gridColor, textColor, isCompact, fontSize, privacyMode = false) {
  const canvas = document.getElementById('monthlyChart');
  const emptyBox = document.getElementById('monthlyChartEmpty');
  if (!canvas) return;

  if (!analytics.monthlySeries.length) {
    if (monthlyChartInstance) {
      monthlyChartInstance.destroy();
      monthlyChartInstance = null;
    }
    canvas.classList.add('hidden');
    emptyBox?.classList.remove('hidden');
    return;
  }

  canvas.classList.remove('hidden');
  emptyBox?.classList.add('hidden');

  const labels = analytics.monthlySeries.map((m) => m.label);
  const creditsHours = analytics.monthlySeries.map((m) => Number((m.creditsMinutes / 60).toFixed(4)));
  const debitsHours = analytics.monthlySeries.map((m) => -Number((m.debitsMinutes / 60).toFixed(4)));
  const colors = getChartColors(isDark);

  if (monthlyChartInstance) monthlyChartInstance.destroy();
  monthlyChartInstance = new window.Chart(canvas.getContext('2d'), {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label: 'Horas ganhas',
          data: creditsHours,
          backgroundColor: colors.credit,
          borderRadius: 4,
          maxBarThickness: 24
        },
        {
          label: 'Folgas',
          data: debitsHours,
          backgroundColor: colors.debit,
          borderRadius: 4,
          maxBarThickness: 24
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      layout: { padding: { left: 0, right: isCompact ? 4 : 0, top: 2, bottom: 0 } },
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: {
          position: 'top',
          align: isCompact ? 'start' : 'end',
          labels: { color: textColor, usePointStyle: true, boxWidth: 8, boxHeight: 8, font: { size: fontSize } }
        },
        tooltip: {
          enabled: !privacyMode,
          callbacks: {
            label: (ctx) => {
              const m = analytics.monthlySeries[ctx.dataIndex];
              const mins = ctx.datasetIndex === 0 ? m.creditsMinutes : m.debitsMinutes;
              return mins > 0 ? `${ctx.dataset.label}: ${formatHHMM(mins)}` : '';
            },
            afterBody: (items) => {
              const idx = items?.[0]?.dataIndex ?? 0;
              const m = analytics.monthlySeries[idx];
              return m ? [`Saldo do mês: ${formatHHMM(m.netMinutes, true)}`] : [];
            }
          }
        }
      },
      scales: {
        // Ganho sobe e folga desce no mesmo mês: a leitura não depende só da cor
        x: {
          stacked: true,
          grid: { display: false },
          border: { display: false },
          ticks: {
            color: textColor,
            font: { size: isCompact ? fontSize * 0.86 : fontSize },
            maxRotation: 0,
            maxTicksLimit: isCompact ? 6 : 12
          }
        },
        y: {
          stacked: true,
          beginAtZero: true,
          grid: { color: (ctx) => (ctx.tick?.value === 0 ? colors.zero : gridColor) },
          border: { display: false },
          ticks: {
            color: textColor,
            font: { size: fontSize },
            maxTicksLimit: isCompact ? 6 : 8,
            callback: (val) => formatChartAxisTick(val, true, isCompact, privacyMode)
          }
        }
      }
    }
  });
}

function renderRatioSummary(analytics, chronoEntries, mode, privacyMode = false) {
  const bar = document.getElementById('ratioBar');
  const list = document.getElementById('ratioLegendDetails');
  const totalLabel = document.getElementById('ratioTotalLabel');
  const totalValue = document.getElementById('ratioTotalValue');
  if (!bar || !list) return;
  const fmtH = (mins, plus = false) => (privacyMode ? maskPrivacyHours(formatHHMM(mins, plus)) : formatHHMM(mins, plus));

  // O que está marcado ainda não mudou o saldo: a folga aparece à parte, e o ganho futuro também
  const realized = chronoEntries.filter((entry) => entry.status === 'realized');
  const balanceMinutes = realized.reduce((sum, entry) => sum + entry.deltaMinutes, 0);
  const { remainingMap: realizedRemaining } = computeChronologicalAndFIFO(realized);
  const openBuckets = new Map(analytics.openBuckets.map((bucket) => [bucket.id, bucket]));
  const parts = { expired: 0, soon: 0, safe: 0, reserved: 0, used: 0, upcoming: 0 };
  for (const entry of chronoEntries) {
    if (entry.type !== 'credit') continue;
    if (!realizedRemaining.has(entry.id)) {
      parts.upcoming += entry.minutes;
      continue;
    }
    const inBalance = realizedRemaining.get(entry.id);
    const bucket = openBuckets.get(entry.id);
    const free = Math.min(inBalance, bucket?.remainingMinutes ?? 0);
    parts.used += entry.minutes - inBalance;
    parts.reserved += inBalance - free;
    if (free > 0) parts[bucket.badge.isExpired ? 'expired' : bucket.badge.isAlert ? 'soon' : 'safe'] += free;
  }

  const items = (mode === 'origin'
    ? [
      { label: 'Feriados trabalhados', mins: analytics.holidayCreditsMinutes, tone: 'is-holiday' },
      { label: 'Horas extras', mins: analytics.overtimeCreditsMinutes, tone: 'is-overtime' },
      { label: 'Ajustes de saldo', mins: analytics.otherCreditsMinutes, tone: 'is-other' }
    ]
    : [
      { label: 'Já venceram, use primeiro', mins: parts.expired, tone: 'is-expired' },
      { label: 'Vencem em breve', mins: parts.soon, tone: 'is-soon' },
      { label: 'Longe de vencer', mins: parts.safe, tone: 'is-safe' },
      { label: 'Para folgas marcadas', mins: parts.reserved, tone: 'is-reserved' },
      { label: 'Já usadas ou encerradas', mins: parts.used, tone: 'is-used' },
      { label: 'Horas marcadas para depois', mins: parts.upcoming, tone: 'is-upcoming' }
    ]).filter((item) => item.mins > 0);
  const total = items.reduce((sum, item) => sum + item.mins, 0);

  if (totalLabel) totalLabel.textContent = mode === 'origin' ? 'Total ganho' : 'Saldo';
  if (totalValue) totalValue.textContent = mode === 'origin' ? fmtH(analytics.creditedMinutesTotal) : fmtH(balanceMinutes, true);
  bar.innerHTML = privacyMode
    ? ''
    : items.map((item) => `<span class="${item.tone}" style="flex-grow: ${item.mins}"></span>`).join('');
  list.innerHTML = items.map((item) => `
    <li>
      <span class="sh-key ${item.tone}" aria-hidden="true"></span>
      <span class="t1-nome">${escapeHtml(item.label)}</span>
      <strong class="s-h">${fmtH(item.mins)}</strong>
      <span class="sh-ratio-pct">${privacyMode ? '••' : Math.round((item.mins / total) * 100)}%</span>
    </li>`).join('');
}

const hoursFormatter = (privacyMode) => (mins, plus = false) => {
  const raw = formatHHMM(mins, plus);
  return privacyMode ? maskPrivacyHours(raw) : raw;
};

/** Situação dos prazos e a lista do que vence primeiro. */
export function renderDeadlines(chronoEntries, remainingMap = new Map(), settings = {}, { privacyMode = false, showAll = false } = {}) {
  const dailyMinutes = Number(settings?.dailyMinutes) || 480;
  const analytics = computeAnalyticsSummary(chronoEntries, remainingMap, dailyMinutes);
  renderDeadlinesSummary(analytics, hoursFormatter(privacyMode));
  renderFifoExpiryTimeline(analytics, hoursFormatter(privacyMode), showAll);
}

export function renderCharts(chronoEntries, remainingMap = new Map(), settings = {}, options = {}) {
  const dailyMinutes = Number(settings?.dailyMinutes) || 480;
  const privacyMode = Boolean(options.privacyMode);
  const analytics = computeAnalyticsSummary(chronoEntries, remainingMap, dailyMinutes);

  renderOriginCard(analytics.realized, hoursFormatter(privacyMode));
  renderRatioSummary(analytics, chronoEntries, options.ratioMode || 'composition', privacyMode);

  if (typeof window.Chart !== 'function') {
    ['balanceChart', 'monthlyChart'].forEach((id) => document.getElementById(id)?.classList.add('hidden'));
    ['balanceChartEmpty', 'monthlyChartEmpty'].forEach((id) => {
      const el = document.getElementById(id);
      if (el && Array.isArray(chronoEntries) && chronoEntries.length > 0) {
        el.textContent = 'Os gráficos precisam de internet na primeira vez. Depois funcionam sem ela.';
        el.classList.remove('hidden');
      }
    });
    return;
  }

  const isDark = document.documentElement.classList.contains('dark');
  const isCompact = typeof window !== 'undefined' && window.innerWidth < 768;
  const gridColor = isDark ? 'rgba(148, 163, 184, 0.12)' : 'rgba(15, 23, 42, 0.06)';
  const textColor = isDark ? '#a8b5c8' : '#475569';
  const balanceScope = options.balanceScope || 'all';
  // A letra do gráfico acompanha a do aparelho, até onde ainda sobra espaço para as barras
  const fontSize = Math.min(20, 0.875 * (Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16));

  renderBalanceLineChart(chronoEntries, dailyMinutes, balanceScope, isDark, gridColor, textColor, isCompact, fontSize, privacyMode);
  renderMonthlyBarsChart(analytics, isDark, gridColor, textColor, isCompact, fontSize, privacyMode);
}
