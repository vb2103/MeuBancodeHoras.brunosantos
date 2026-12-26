import { escapeHtml, formatDateBR } from './config.js';
import { computeChronologicalAndFIFO, computeAnalyticsSummary, formatDaysFromMinutes, formatHHMM, maskPrivacyHours } from './time.js';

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

// Mesmas cores do Extrato: verde = ganho, vermelho = folga tirada, laranja = previsto
function getChartColors(isDark) {
  return isDark
    ? { credit: '#10b981', debit: '#f43f5e', planned: '#f59e0b', line: '#818cf8', surface: '#0f172a', zero: 'rgba(148, 163, 184, 0.5)' }
    : { credit: '#059669', debit: '#e11d48', planned: '#d97706', line: '#4f46e5', surface: '#ffffff', zero: 'rgba(100, 116, 139, 0.55)' };
}

function renderInsightsCards(analytics, _chronoEntries, _dailyMinutes, privacyMode = false) {
  const fmtH = (mins, plus = false) => {
    const raw = formatHHMM(mins, plus);
    return privacyMode ? maskPrivacyHours(raw) : raw;
  };
  const expTitle = document.getElementById('analyticsExpiryTitle');
  const expText = document.getElementById('analyticsExpiryText');
  if (expTitle && expText) {
    if (analytics.expiredMinutes > 0) {
      expTitle.textContent = `${fmtH(analytics.expiredMinutes)} com prazo vencido`;
      expText.textContent =
        'Essas horas continuam no seu saldo e são as primeiras a sair na próxima folga. Vale usar logo.';
    } else if (analytics.expiringSoonMinutes > 0) {
      expTitle.textContent = `${fmtH(analytics.expiringSoonMinutes)} vencendo em breve`;
      expText.textContent =
        'Suas folgas descontam primeiro as horas mais antigas que vencem antes. Vale planejar uma folga antes do prazo.';
    } else if (analytics.nextCriticalBucket) {
      expTitle.textContent = 'Prazos em dia';
      expText.textContent =
        `Nenhuma hora perto de vencer. O próximo crédito a vencer é ${fmtH(analytics.nextCriticalBucket.remainingMinutes)} em ${formatDateBR(analytics.nextCriticalBucket.expiry)}.`;
    } else {
      expTitle.textContent = 'Tudo já compensado';
      expText.textContent = 'Não há horas antigas pendentes aguardando folga no seu extrato.';
    }
  }

  const originTitle = document.getElementById('analyticsOriginTitle');
  const originText = document.getElementById('analyticsOriginText');
  if (originTitle && originText) {
    const done = analytics.realized;
    if (done.credited === 0) {
      originTitle.textContent = 'Sem créditos registrados';
      originText.textContent = 'Quando você trabalhar em feriados ou fizer horas extras, o bônus em HH:MM aparecerá aqui.';
    } else if (done.bonus > 0) {
      originTitle.textContent = `${fmtH(done.bonus, true)} a mais por causa do bônus`;
      originText.textContent =
        `Você trabalhou ${fmtH(done.worked)} e acumulou ${fmtH(done.credited)} no banco graças ao bônus (ex.: feriado 1,4x).`;
    } else {
      originTitle.textContent = `${fmtH(done.credited)} acumulados`;
      originText.textContent =
        `Feriados somam ${fmtH(done.holiday)} e horas extras somam ${fmtH(done.overtime)} no período.`;
    }
  }
}

function renderFifoExpiryTimeline(analytics, privacyMode = false) {
  const container = document.getElementById('expiryBreakdownContainer');
  if (!container) return;
  const fmtH = (mins) => {
    const raw = formatHHMM(mins);
    return privacyMode ? maskPrivacyHours(raw) : raw;
  };

  if (!analytics.openBuckets.length) {
    container.innerHTML = `
      <div class="p-4 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2.5">
        <i data-lucide="check-circle-2" class="w-4 h-4 shrink-0"></i>
        <span>Ótima notícia: não há créditos em aberto com risco de vencimento no momento.</span>
      </div>
    `;
    return;
  }

  container.innerHTML = analytics.openBuckets.map((bucket) => {
    const { isExpired, isAlert } = bucket.badge;
    const tone = isExpired ? 'is-expired' : isAlert ? 'is-warning' : '';
    const deadline = bucket.expiry
      ? `${isExpired ? 'Venceu' : 'Vence'} em ${formatDateBR(bucket.expiry)}`
      : 'Sem prazo';

    return `
      <div class="sh-bucket ${tone}">
        <div class="flex items-start justify-between gap-3 min-w-0">
          <div class="min-w-0 flex-1">
            <h4 class="sh-entry-title">${escapeHtml(bucket.title)}</h4>
            <p class="sh-bucket-deadline">${bucket.status === 'planned' ? '<span class="sh-tag is-planned">Previsto</span>' : ''}${isExpired ? '<span class="sh-tag is-expired">Vencida</span>' : ''}${deadline}</p>
          </div>
          <div class="shrink-0 text-right">
            <strong class="sh-entry-amount text-slate-900 dark:text-white">${fmtH(bucket.remainingMinutes)}</strong>
            <span class="block text-xs text-slate-500 dark:text-slate-400 tabular-nums">de ${fmtH(bucket.totalMinutes)}</span>
          </div>
        </div>
        ${bucket.usedMinutes > 0 ? `<div class="sh-bucket-meter" aria-hidden="true"><span style="width: ${Math.max(2, 100 - bucket.usedPct)}%"></span></div>` : ''}
        <div class="sh-bucket-actions">
          <button type="button" data-sim-minutes="${bucket.remainingMinutes}" class="sim-from-bucket-btn">Simular folga</button>
          ${isExpired || isAlert ? `<button type="button" data-bucket-id="${escapeHtml(bucket.id)}" class="writeoff-bucket-btn">Dar baixa</button>` : ''}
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

function renderBalanceLineChart(chronoEntries, dailyMinutes, scope, isDark, gridColor, textColor, isCompact, privacyMode = false) {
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
  const axisTicks = spreadTicks(buildDateTicks(computed.map((e) => e.date), isCompact ? 4 : 6), (lastDay - firstDay) * (isCompact ? 0.17 : 0.11));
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
              return `${entry.title}: ${formatHHMM(entry.deltaMinutes, true)}${entry.status === 'realized' ? '' : ' (previsto)'}`;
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
            font: { size: 11 },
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
            font: { size: 11 },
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

function renderMonthlyBarsChart(analytics, isDark, gridColor, textColor, isCompact, privacyMode = false) {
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
          labels: { color: textColor, usePointStyle: true, boxWidth: 8, boxHeight: 8, font: { size: 11 } }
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
            font: { size: 11 },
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
            font: { size: 11 },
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

  // Previstos ainda não mudaram o saldo: folga aparece como reservada e ganho futuro fica à parte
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
      { label: 'Horas extras e plantões', mins: analytics.overtimeCreditsMinutes, tone: 'is-overtime' },
      { label: 'Ajustes', mins: analytics.otherCreditsMinutes, tone: 'is-other' }
    ]
    : [
      { label: 'Vencidas, use primeiro', mins: parts.expired, tone: 'is-expired' },
      { label: 'Vencem em breve', mins: parts.soon, tone: 'is-soon' },
      { label: 'Com prazo longo', mins: parts.safe, tone: 'is-safe' },
      { label: 'Reservadas para folga', mins: parts.reserved, tone: 'is-reserved' },
      { label: 'Já usadas em folgas', mins: parts.used, tone: 'is-used' },
      { label: 'Ganhos previstos', mins: parts.upcoming, tone: 'is-upcoming' }
    ]).filter((item) => item.mins > 0);
  const total = items.reduce((sum, item) => sum + item.mins, 0);

  if (totalLabel) totalLabel.textContent = mode === 'origin' ? 'Total ganho' : 'Saldo atual';
  if (totalValue) totalValue.textContent = mode === 'origin' ? fmtH(analytics.creditedMinutesTotal) : fmtH(balanceMinutes, true);
  bar.innerHTML = privacyMode
    ? ''
    : items.map((item) => `<span class="${item.tone}" style="flex-grow: ${item.mins}"></span>`).join('');
  list.innerHTML = items.map((item) => `
    <li>
      <span class="sh-key ${item.tone}" aria-hidden="true"></span>
      <span class="flex-1 min-w-0 truncate">${escapeHtml(item.label)}</span>
      <strong class="font-mono tabular-nums text-slate-900 dark:text-white">${fmtH(item.mins)}</strong>
      <span class="sh-ratio-pct">${privacyMode ? '••' : Math.round((item.mins / total) * 100)}%</span>
    </li>`).join('');
}

export function renderCharts(chronoEntries, remainingMap = new Map(), settings = {}, options = {}) {
  const dailyMinutes = Number(settings?.dailyMinutes) || 480;
  const privacyMode = Boolean(options.privacyMode);
  const analytics = computeAnalyticsSummary(chronoEntries, remainingMap, dailyMinutes);

  renderInsightsCards(analytics, chronoEntries, dailyMinutes, privacyMode);
  renderFifoExpiryTimeline(analytics, privacyMode);
  renderRatioSummary(analytics, chronoEntries, options.ratioMode || 'composition', privacyMode);

  if (typeof window.Chart !== 'function') {
    ['balanceChart', 'monthlyChart'].forEach((id) => document.getElementById(id)?.classList.add('hidden'));
    ['balanceChartEmpty', 'monthlyChartEmpty'].forEach((id) => {
      const el = document.getElementById(id);
      if (el && Array.isArray(chronoEntries) && chronoEntries.length > 0) {
        el.textContent = 'Gráficos visuais indisponíveis offline antes do primeiro carregamento.';
        el.classList.remove('hidden');
      }
    });
    return;
  }

  const isDark = document.documentElement.classList.contains('dark');
  const isCompact = typeof window !== 'undefined' && window.innerWidth < 768;
  const gridColor = isDark ? 'rgba(148, 163, 184, 0.12)' : 'rgba(15, 23, 42, 0.06)';
  const textColor = isDark ? '#94a3b8' : '#64748b';
  const balanceScope = options.balanceScope || 'all';

  renderBalanceLineChart(chronoEntries, dailyMinutes, balanceScope, isDark, gridColor, textColor, isCompact, privacyMode);
  renderMonthlyBarsChart(analytics, isDark, gridColor, textColor, isCompact, privacyMode);
}
