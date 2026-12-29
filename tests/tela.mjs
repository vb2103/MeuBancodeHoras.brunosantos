// Apoio dos testes das telas: roda no Node trechos reais de js/main.js, js/modals.js e js/telas*.js, com o resto simulado.
import fs from 'node:fs';
import { addDaysToISO, generateUUID, getLeaveStage, isValidISODate } from '../js/config.js';
import { applyMultiplierToMinutes } from '../js/time.js';

const read = (file) => fs.readFileSync(new URL(`../js/${file}`, import.meta.url), 'utf8');
const noop = () => undefined;

/** Texto de `start` até o primeiro `end` depois dele. */
export function slice(file, start, end) {
  const source = read(file);
  const from = source.indexOf(start);
  if (from < 0) throw new Error(`${file}: não achei "${start}"`);
  return source.slice(from, source.indexOf(end, from) + end.length);
}

/** O que o trecho usa e não está em `scope` vira uma função que não faz nada. */
function open(scope) {
  return new Proxy(scope, {
    has: (target, key) => typeof key === 'string' && (key in target || !(key in globalThis)),
    get: (target, key) => (key in target ? target[key] : noop)
  });
}

/** Funções soltas do arquivo. As variáveis que elas leem e mudam ficam em `scope`. */
export function functions(file, names, scope = {}) {
  const source = read(file);
  for (const name of names) {
    const [, pad, head] = source.match(new RegExp(`^( *)((?:async )?function ${name}\\()`, 'm')) || [];
    if (!head) throw new Error(`${file}: não achei a função ${name}`);
    scope[name] = run(`return (${slice(file, pad + head, `\n${pad}}\n`)})`, scope);
  }
  return scope;
}

/** Um método do objeto que o main.js entrega às janelas (saveEntry, addEntriesBatch...). */
export function method(name, scope) {
  return run(`return ({ ${slice('main.js', `  async ${name}(`, '\n  },\n')} }).${name}`, scope);
}

export function run(code, scope) {
  return new Function('scope', `with (scope) { ${code} }`)(open(scope));
}

export class MemoryStorage {
  constructor() { this.map = new Map(); }
  get length() { return this.map.size; }
  key(i) { return [...this.map.keys()][i] ?? null; }
  getItem(key) { return this.map.has(key) ? this.map.get(key) : null; }
  setItem(key, value) { this.map.set(key, String(value)); }
  removeItem(key) { this.map.delete(key); }
}

export const later = () => {
  const wait = {};
  wait.promise = new Promise((resolve, reject) => Object.assign(wait, { resolve, reject }));
  return wait;
};

/** Página de mentira: cada id tem sempre o mesmo elemento, e `fire` chama o que foi registrado nele. */
export function fakePage(values = {}) {
  const elements = new Map();
  const getElementById = (id) => {
    if (!elements.has(id)) {
      const handlers = {};
      elements.set(id, {
        id, value: '', dataset: {}, handlers, textContent: '', innerHTML: '', className: '', disabled: false, checked: false, options: [],
        classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
        setAttribute: noop, removeAttribute: noop, focus: noop, contains: () => false, reset: noop, closest: () => null,
        addEventListener: (type, fn) => { handlers[type] = fn; }
      });
    }
    return elements.get(id);
  };
  for (const [id, value] of Object.entries(values)) getElementById(id).value = value;
  return {
    getElementById,
    querySelector: () => null,
    querySelectorAll: () => [],
    fire: (id, type, event = {}) => getElementById(id).handlers[type]({ preventDefault: noop, target: getElementById(id), ...event })
  };
}

/** Registra o ouvinte (das janelas ou das telas de dentro) que começa em `document.getElementById('id')...addEventListener('type'`. */
export function listener(id, type, scope) {
  const starts = [`  document.getElementById('${id}').addEventListener('${type}'`, `  document.getElementById('${id}')?.addEventListener('${type}'`];
  const [file, start] = ['modals.js', 'telas1.js', 'telas2.js'].flatMap((name) => starts.map((text) => [name, text])).find(([name, text]) => read(name).includes(text));
  run(slice(file, start, '\n  });\n'), scope);
}

const SETTINGS = { dailyMinutes: 480, expiryDays: 180, overtimeMultiplier: 1.5, holidayMultiplier: 1.4 };

/** Formulário de lançamento de verdade (abrir e salvar), com a página de mentira. */
export function editForm(entry, extra = {}, isEditing = true) {
  const page = fakePage();
  const saved = [];
  const toasts = [];
  const scope = {
    addDaysToISO, applyMultiplierToMinutes, generateUUID, getLeaveStage, isValidISODate, document: page, page, saved, toasts, draftIds: new Map(),
    ENTRY_CATEGORIES: {}, getLocalDateISO: () => '2026-12-29', entryDateMode: 'single', multiDaySelected: new Set(), worked: 0,
    getActiveEntryType: () => scope.activeType, setActiveEntryType: (type) => (scope.activeType = type),
    syncCategoryOptionsForType: (_type, category) => { if (category) page.getElementById('entryCategory').value = category; },
    setDurationParts: (minutes) => { scope.worked = minutes; }, readEntryDuration: () => scope.worked,
    confirmDialog: async () => true,
    confirmLeaveWarnings: async () => true, withLeaveStage: (e) => e, runWithButtonLoading: (_b, _t, work) => work(),
    ctx: { getEntries: () => [entry], getSettings: () => SETTINGS, showToast: (text) => toasts.push(text), saveEntry: async (e) => { saved.push(e); return true; } },
    ...extra
  };
  functions('modals.js', ['getActiveMultiplierForForm', 'openEntryModal'], scope);
  try { functions('modals.js', ['getEntryMinutes', 'draftId'], scope); } catch { /* versão antiga */ }
  const [, wrongYear] = read('modals.js').match(/const hasWrongYear = (.*);/) || [];
  if (wrongYear) scope.hasWrongYear = run(`return ${wrongYear}`, scope);
  listener('entryForm', 'submit', scope);
  scope.openEntryModal(entry, isEditing);
  scope.submit = async () => { await page.fire('entryForm', 'submit'); return saved.at(-1); };
  return scope;
}
