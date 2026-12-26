// Registro mínimo para manter o app: dia de uso e falhas. Só com conta e com internet.
// Nunca envia lançamentos, horas, observações nem o texto que a pessoa digitou.
import { APP_VERSION, getLocalDateISO } from './config.js';
import { supabaseClient } from './db.js';

const USAGE_KEY = 'saldohoras_uso_v1';
const MAX_ERRORS_PER_VISIT = 5;
const sentErrors = new Set();
let sentMark = '';

const platform = () => (window.innerWidth < 1024 ? 'mobile' : 'desktop');

/** Uma vez por dia em cada aparelho. */
export async function reportUsage(userId) {
  if (!supabaseClient || !userId || navigator.onLine === false) return;
  const mark = `${userId}|${getLocalDateISO()}|${APP_VERSION}`;
  if (sentMark === mark) return;
  try {
    if (localStorage.getItem(USAGE_KEY) === mark) return;
  } catch { /* sem armazenamento: uma vez por abertura */ }
  sentMark = mark;
  const { error } = await supabaseClient.rpc('bh_registrar_uso', { p_plataforma: platform(), p_versao: APP_VERSION });
  if (error) {
    sentMark = '';
    return;
  }
  try {
    localStorage.setItem(USAGE_KEY, mark);
  } catch { /* ignore */ }
}

/** Tira do texto do erro tudo que possa ter vindo da pessoa. */
export function describeError(message) {
  return String(message || '')
    .replace(/"[^"]*"/g, '"…"')
    .replace(/`[^`]*`/g, '`…`')
    .replace(/'([^']*)'/g, (all, inner) => (/^[\w$.]{1,40}$/.test(inner) ? all : "'…'"))
    .replace(/\S+@\S+/g, '[e-mail]')
    .replace(/https?:\/\/\S+/g, '[endereço]')
    .slice(0, 300)
    .trim();
}

/** Só arquivo e linha, sem o endereço completo. */
export function describePlace(text) {
  const found = String(text || '').match(/([\w.-]+\.js)(?:\?[^:\s]*)?:(\d+)/);
  return found ? `${found[1]}:${found[2]}` : '';
}

export function watchErrors(getUserId) {
  const report = (error, message, place) => {
    const text = describeError(message || error?.message);
    // Falta de internet não é defeito do app
    if (!text || !getUserId() || navigator.onLine === false || /failed to fetch|load failed|networkerror/i.test(text)) return;
    const where = describePlace(place) || describePlace(error?.stack);
    if (!where || sentErrors.has(text + where) || sentErrors.size >= MAX_ERRORS_PER_VISIT) return;
    sentErrors.add(text + where);
    void Promise.resolve(supabaseClient?.rpc('bh_registrar_erro', {
      p_mensagem: text, p_onde: where, p_plataforma: platform(), p_versao: APP_VERSION
    })).catch(() => null);
  };
  window.addEventListener('error', (event) => report(event.error, event.message, `${event.filename}:${event.lineno}`));
  window.addEventListener('unhandledrejection', (event) => report(event.reason, event.reason?.message, ''));
}
