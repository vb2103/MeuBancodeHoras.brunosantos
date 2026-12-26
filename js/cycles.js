import { deriveUUID, getLocalDateISO } from './config.js';
import { getActiveRuleSummary } from './rules-catalog.js';
import { computeChronologicalAndFIFO, formatHHMM } from './time.js';

/**
 * Calcula o snapshot de arquivamento do ciclo atual e os lançamentos do próximo ciclo.
 * Só o que já foi realizado é arquivado e compactado (sobras com o vencimento original);
 * o que está previsto passa intacto, com o mesmo identificador.
 * Os identificadores saem do conteúdo: virar o mesmo ciclo em dois aparelhos não duplica horas.
 */
export function computeCycleCarryOver(entries, settings, { mode = 'carry', cycleName = '', closingDate = getLocalDateISO() } = {}) {
  const all = entries || [];
  const planned = all.filter((item) => item.status === 'planned');
  const { chrono, carryRemainingMap: remainingMap, summary } = computeChronologicalAndFIFO(
    all.filter((item) => item.status !== 'planned'),
    closingDate
  );
  const firstDate = chrono.length > 0 ? chrono[0].date : closingDate;
  const ruleLabel = getActiveRuleSummary(settings);
  const year = String(closingDate || getLocalDateISO()).slice(0, 4);
  const fingerprint = `${mode}|` + chrono.map((item) => `${item.id}:${item.type}:${item.minutes}`).join('|');
  // Nunca reaproveita o id de um lançamento que ainda existe: a exclusão apagaria o que acabou de ser gravado
  const usedIds = new Set(all.map((item) => item.id));
  const newId = (seed) => {
    let id = deriveUUID(seed);
    for (let i = 1; usedIds.has(id); i += 1) id = deriveUUID(`${seed}:${i}`);
    usedIds.add(id);
    return id;
  };

  const archivedCycle = {
    id: deriveUUID(`cycle:${closingDate}:${fingerprint}`),
    name: String(cycleName || '').trim() || `Ciclo ${year}`,
    startedAt: firstDate,
    closedAt: closingDate,
    ruleSummary: ruleLabel,
    settingsSnapshot: {
      dailyMinutes: Number(settings?.dailyMinutes) || 480,
      overtimeMultiplier: Number(settings?.overtimeMultiplier) || 1.5,
      holidayMultiplier: Number(settings?.holidayMultiplier) || 1.4,
      expiryDays: Number(settings?.expiryDays) || 180,
      stateUf: settings?.stateUf || 'SP',
      unionMode: settings?.unionMode || 'sector',
      unionCode: settings?.unionCode || 'sindpd_sp',
      companySector: settings?.companySector || 'tecnologia'
    },
    finalBalanceMinutes: summary.realizedMinutes,
    projectedBalanceMinutes: summary.projectedMinutes,
    entriesCount: chrono.length,
    entries: chrono.map((item) => ({
      id: item.id,
      date: item.date,
      title: item.title,
      type: item.type,
      minutes: item.minutes,
      workedMinutes: item.workedMinutes,
      multiplier: item.multiplier,
      category: item.category,
      status: item.status,
      expiry: item.expiry || '',
      notes: item.notes || '',
      runningMinutes: item.runningMinutes
    }))
  };

  const newEntries = [];
  const balance = summary.realizedMinutes;

  if (mode !== 'zero' && balance > 0) {
    for (const credit of chrono) {
      const rem = credit.type === 'credit' ? (remainingMap.get(credit.id) ?? 0) : 0;
      if (rem <= 0) continue;
      newEntries.push({
        id: newId(`carry:${credit.id}`),
        date: credit.date,
        title: credit.title,
        type: 'credit',
        minutes: rem,
        workedMinutes: rem,
        multiplier: 1.0,
        category: credit.category || 'adjustment',
        status: 'realized',
        expiry: credit.expiry || '',
        notes: 'Do ciclo anterior',
        createdAt: new Date().toISOString()
      });
    }
  } else if (mode !== 'zero' && balance < 0) {
    const absMins = Math.abs(balance);
    newEntries.push({
      id: newId(`carry-debit:${chrono[0].id}`),
      date: closingDate,
      title: `Saldo anterior (${formatHHMM(balance, true)})`,
      type: 'debit',
      minutes: absMins,
      workedMinutes: absMins,
      multiplier: 1.0,
      category: 'adjustment',
      status: 'realized',
      expiry: '',
      notes: 'Do ciclo anterior',
      createdAt: new Date().toISOString()
    });
  }

  const nextEntries = [...newEntries, ...planned];
  const keptIds = new Set(nextEntries.map((item) => item.id));
  // Só sai da lista (e da nuvem) o que foi compactado: previstos nunca entram aqui
  const removedIds = all.filter((item) => !keptIds.has(item.id)).map((item) => item.id);

  return { archivedCycle, nextEntries, newEntries, removedIds };
}

/**
 * Grava a virada de ciclo na nuvem sem nunca ficar sem os dados: arquiva, insere o novo ciclo e só
 * então exclui os lançamentos antigos. Erro nos dois primeiros passos sobe com a nuvem ainda íntegra;
 * erro na exclusão volta como `deletesPending`, para ser concluída depois pela fila.
 */
export async function commitCycleRollover({ saveCycles, insertNext, deletePrevious }) {
  const cycleResult = await saveCycles();
  await insertNext();
  try {
    await deletePrevious();
  } catch {
    return { cycleResult, deletesPending: true };
  }
  return { cycleResult, deletesPending: false };
}

export function loadArchivedCycles(userId, storage = globalThis.localStorage) {
  if (!userId || !storage) return [];
  try {
    const raw = storage.getItem(`saldohoras_cycles_v1_${userId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveArchivedCycles(userId, cycles, storage = globalThis.localStorage) {
  if (!userId || !storage) return false;
  try {
    storage.setItem(`saldohoras_cycles_v1_${userId}`, JSON.stringify(Array.isArray(cycles) ? cycles : []));
    return true;
  } catch {
    return false;
  }
}

export function mergeArchivedCycles(localCycles = [], cloudCycles = []) {
  const byId = new Map();
  for (const item of [...(cloudCycles || []), ...(localCycles || [])]) {
    if (item && item.id) byId.set(item.id, item);
  }
  return [...byId.values()].sort((a, b) => String(b.closedAt || '').localeCompare(String(a.closedAt || '')));
}
