// Navegador com o armazenamento bloqueado lança erro só de ler `localStorage`: o app abre como se não houvesse nenhum
try {
  void globalThis.localStorage;
} catch {
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: null });
}

export const APP_VERSION = '1.7.1';
export const APP_PUBLIC_URL = 'https://vb2103.github.io/MeuBancodeHoras.brunosantos/';
export const SUPABASE_URL = 'https://opctsxkugbljvghcgnvj.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_nClSbvyd31jCHu1qpz4t-w_tUJ0RzUh';

export const STORAGE_KEYS = {
  THEME: 'saldohoras_theme',
  HOLIDAY_UF: 'saldohoras_holiday_uf',
  HOLIDAY_CACHE_PREFIX: 'saldohoras_holidays_v3_',
  PRIVACY: 'saldohoras_privacy_v1',
  CACHE_PREFIX: 'saldohoras_cache_v1_',
  QUEUE_PREFIX: 'saldohoras_queue_v1_',
  CONFLICTS_PREFIX: 'saldohoras_conflicts_v1_',
  ONBOARDING_PREFIX: 'saldohoras_onboarding_v1_',
  CYCLES_PREFIX: 'saldohoras_cycles_v1_',
  PUNCH_PREFIX: 'saldohoras_ponto_v1_',
  POSTPONED_PREFIX: 'saldohoras_depois_v1_',
  GUEST_STATE: 'saldohoras_guest_v1',
  GUEST_ACTIVE: 'saldohoras_guest_active_v1',
  GUEST_BANNER_DISMISSED: 'saldohoras_guest_banner_dismissed_v1',
  MORE_MOVED_SEEN: 'saldohoras_aviso_mais_v1',
  PENDING_PRESET: 'saldohoras_pending_preset_v1',
  PENDING_LINK: 'saldohoras_pending_link_v1',
  PUSH_NOTICES: 'saldohoras_avisos_v1',
  REMINDER: 'saldohoras_lembrete_v1'
};

/**
 * Retorna a URL completa e limpa de app.html para redirectTo / emailRedirectTo do Supabase Auth.
 */
export function getAppRedirectUrl(currentHref = globalThis.window?.location?.href) {
  if (!currentHref || typeof currentHref !== 'string') {
    return new URL('app.html', APP_PUBLIC_URL).toString();
  }
  try {
    const url = new URL(currentHref);
    url.search = '';
    url.hash = '';
    if (!/\/app\.html$/i.test(url.pathname)) {
      url.pathname = url.pathname.replace(/\/(?:index\.html)?$/, '/app.html');
    }
    return url.toString();
  } catch {
    return new URL('app.html', APP_PUBLIC_URL).toString();
  }
}

export const BRAZIL_UFS = [
  { code: 'AC', name: 'Acre' },
  { code: 'AL', name: 'Alagoas' },
  { code: 'AP', name: 'Amapá' },
  { code: 'AM', name: 'Amazonas' },
  { code: 'BA', name: 'Bahia' },
  { code: 'CE', name: 'Ceará' },
  { code: 'DF', name: 'Distrito Federal' },
  { code: 'ES', name: 'Espírito Santo' },
  { code: 'GO', name: 'Goiás' },
  { code: 'MA', name: 'Maranhão' },
  { code: 'MT', name: 'Mato Grosso' },
  { code: 'MS', name: 'Mato Grosso do Sul' },
  { code: 'MG', name: 'Minas Gerais' },
  { code: 'PA', name: 'Pará' },
  { code: 'PB', name: 'Paraíba' },
  { code: 'PR', name: 'Paraná' },
  { code: 'PE', name: 'Pernambuco' },
  { code: 'PI', name: 'Piauí' },
  { code: 'RJ', name: 'Rio de Janeiro' },
  { code: 'RN', name: 'Rio Grande do Norte' },
  { code: 'RS', name: 'Rio Grande do Sul' },
  { code: 'RO', name: 'Rondônia' },
  { code: 'RR', name: 'Roraima' },
  { code: 'SC', name: 'Santa Catarina' },
  { code: 'SP', name: 'São Paulo' },
  { code: 'SE', name: 'Sergipe' },
  { code: 'TO', name: 'Tocantins' }
];

export const ENTRY_CATEGORIES = {
  holiday: { label: 'Feriado trabalhado', type: 'credit' },
  overtime: { label: 'Hora extra', type: 'credit' },
  time_off: { label: 'Folga', type: 'debit' },
  adjustment: { label: 'Ajuste de saldo', type: 'both' },
  manual: { label: 'Outro', type: 'both' }
};

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Retorna a data local no formato YYYY-MM-DD (imune ao deslocamento UTC após 21h BRT).
 */
/** Andamento de uma folga prevista. É só anotação de quem usa o app: ninguém é avisado. */
export const LEAVE_STAGES = {
  requested: { label: 'Pedida', option: 'Já pedi' },
  approved: { label: 'Aprovada', option: 'Aprovada' }
};

/** 'requested', 'approved' ou '' (só folga prevista tem andamento). */
export function getLeaveStage(entry) {
  return entry?.type === 'debit' && entry.status === 'planned' && Object.hasOwn(LEAVE_STAGES, entry.leaveStage || '')
    ? entry.leaveStage
    : '';
}

export function getLocalDateISO(dateObj = new Date()) {
  const year = dateObj.getFullYear();
  const month = String(dateObj.getMonth() + 1).padStart(2, '0');
  const day = String(dateObj.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function addDaysToISO(isoDate, days) {
  if (!isValidISODate(isoDate)) return '';
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d + Number(days || 0));
  return getLocalDateISO(dt);
}

export function isValidISODate(value) {
  if (typeof value !== 'string' || !ISO_DATE_REGEX.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

export function isValidUUID(value) {
  return typeof value === 'string' && UUID_REGEX.test(value);
}

/**
 * UUID repetível: a mesma semente gera sempre o mesmo identificador, em qualquer aparelho.
 */
export function deriveUUID(seed) {
  const text = String(seed);
  const hex = [0x811c9dc5, 0x01000193, 0x9e3779b9, 0x85ebca6b].map((offset, lane) => {
    let h = offset;
    for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ (text.charCodeAt(i) + lane), 0x01000193);
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return ((h ^ (h >>> 16)) >>> 0).toString(16).padStart(8, '0');
  }).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20)}`;
}

export function generateUUID() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function formatDateBR(isoDate) {
  if (!isValidISODate(isoDate)) return '—';
  const [y, m, d] = isoDate.split('-');
  return `${d}/${m}/${y}`;
}

export function getWeekdayShortBR(isoDate) {
  if (!isValidISODate(isoDate)) return '';
  const [y, m, d] = isoDate.split('-').map(Number);
  const day = new Date(y, m - 1, d).getDay();
  return ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'][day];
}

export function isWeekendISO(isoDate) {
  if (!isValidISODate(isoDate)) return false;
  const [y, m, d] = isoDate.split('-').map(Number);
  const day = new Date(y, m - 1, d).getDay();
  return day === 0 || day === 6;
}

export function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, (m) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[m]));
}

/**
 * Neutraliza prefixos de fórmula em planilhas para prevenir CSV/Formula Injection.
 */
export function sanitizeCsvCell(str) {
  const raw = String(str ?? '').replace(/\r?\n/g, ' ').trim();
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

/**
 * Escapa texto com segurança para documentos XML / SpreadsheetML.
 */
export function escapeXml(str) {
  return String(str ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Normaliza símbolos comuns e remove caracteres fora do suporte WinAnsi (Helvetica do jsPDF).
 */
export function sanitizePdfText(str) {
  return String(str ?? '')
    .replace(/[→➔➜]/g, '->')
    .replace(/←/g, '<-')
    .replace(/≈/g, '~')
    .replace(/[•·]/g, '-')
    .replace(/[–—]/g, '-')
    .replace(/≥/g, '>=')
    .replace(/≤/g, '<=')
    .replace(/[✓✔]/g, 'OK')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/…/g, '...')
    .replace(/[\u{1F000}-\u{1FFFF}]/gu, '')
    .replace(/[\u2600-\u27BF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
