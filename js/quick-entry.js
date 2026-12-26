// Lançar mais rápido: último ponto usado (só neste aparelho, por conta) e último crédito manual.
import { STORAGE_KEYS } from './config.js';
import { parseClockToMinutes } from './time.js';

/** Último ponto aplicado por esta conta neste aparelho, ou null. */
export function loadPunchMemory(accountKey, storage = globalThis.localStorage) {
  try {
    const saved = JSON.parse(storage.getItem(STORAGE_KEYS.PUNCH_PREFIX + accountKey) || 'null');
    if (!saved || parseClockToMinutes(saved.entryTime) === null) return null;
    return {
      entryTime: saved.entryTime,
      breakMode: ['0', '60', 'custom'].includes(saved.breakMode) ? saved.breakMode : '60',
      breakText: typeof saved.breakText === 'string' ? saved.breakText.slice(0, 10) : '',
      wholeDay: typeof saved.wholeDay === 'boolean' ? saved.wholeDay : null
    };
  } catch {
    return null;
  }
}

export function savePunchMemory(accountKey, memory, storage = globalThis.localStorage) {
  try {
    storage.setItem(STORAGE_KEYS.PUNCH_PREFIX + accountKey, JSON.stringify(memory));
  } catch { /* aparelho sem espaço: só não lembra */ }
}

/**
 * Crédito mais recente que a pessoa lançou à mão. Feriado (tem calendário próprio), ajuste de saldo,
 * exemplo e horas trazidas de outro ciclo ficam de fora: repetir qualquer um deles criaria horas erradas.
 */
export function getLastManualCredit(entries = []) {
  const registeredAt = (entry) => Date.parse(entry.createdAt) || 0;
  return entries
    .filter((e) => e.type === 'credit' && ['overtime', 'manual'].includes(e.category)
      && !e.isDemo && e.notes !== 'Do ciclo anterior')
    .reduce((last, e) => {
      if (!last) return e;
      return (registeredAt(e) - registeredAt(last) || e.date.localeCompare(last.date)) > 0 ? e : last;
    }, null);
}
