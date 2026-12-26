// Aviso no celular antes de as horas vencerem. Para a nuvem vão só o endereço de envio
// deste aparelho e as datas de vencimento, nunca horas, títulos ou saldo.
import { getLocalDateISO, STORAGE_KEYS } from './config.js';

const RESEND_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

/** Datas, de hoje em diante, em que ainda há horas em aberto para vencer. */
export function getExpiryDates(chrono = [], remainingMap = new Map(), todayISO = getLocalDateISO()) {
  const dates = chrono
    .filter((item) => item.type === 'credit' && item.expiry && item.expiry >= todayISO && (remainingMap.get(item.id) || 0) > 0)
    .map((item) => item.expiry);
  return [...new Set(dates)].sort().slice(0, 60);
}

export function isPushSupported(win = globalThis.window) {
  return Boolean(win?.navigator?.serviceWorker && win.PushManager && win.Notification);
}

/** No iPhone o aviso só existe com o app instalado na tela inicial. */
export function needsInstallForPush(win = globalThis.window) {
  return win?.navigator?.standalone === false && !isPushSupported(win);
}

function decodeKey(value) {
  const raw = atob(value.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (char) => char.charCodeAt(0));
}

export function createPushNotices({ rpc, getUserId, getDates, onChange = () => {}, storage = globalThis.localStorage }) {
  let publicKey = null;
  let busy = false;
  let timer = null;

  function readRecord() {
    try {
      return JSON.parse(storage.getItem(STORAGE_KEYS.PUSH_NOTICES) || 'null');
    } catch {
      return null;
    }
  }

  function writeRecord(record) {
    try {
      if (record) storage.setItem(STORAGE_KEYS.PUSH_NOTICES, JSON.stringify(record));
      else storage.removeItem(STORAGE_KEYS.PUSH_NOTICES);
    } catch { /* sem armazenamento, o registro é refeito na próxima abertura */ }
  }

  const isOn = () => readRecord()?.userId === getUserId() && globalThis.Notification?.permission === 'granted';
  const isAvailable = () => Boolean(getUserId() && publicKey) && (isPushSupported() || needsInstallForPush());

  async function getManager() {
    const registration = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise((_, reject) => { setTimeout(() => reject(new Error('sem service worker')), 10000); })
    ]);
    return registration.pushManager;
  }

  async function call(name, params) {
    const { data, error } = await rpc(name, params);
    if (error) throw error;
    return data;
  }

  async function register() {
    const userId = getUserId();
    const manager = await getManager();
    const options = { userVisibleOnly: true, applicationServerKey: decodeKey(publicKey) };
    let subscription;
    try {
      subscription = await manager.subscribe(options);
    } catch (error) {
      // Inscrição feita com outra chave: recomeça do zero
      const old = await manager.getSubscription();
      if (!old) throw error;
      await old.unsubscribe();
      subscription = await manager.subscribe(options);
    }
    const { endpoint, keys } = subscription.toJSON();
    const dates = getDates();
    if (getUserId() !== userId) return;
    await call('bh_aviso_ligar', { p_endpoint: endpoint, p_p256dh: keys.p256dh, p_auth: keys.auth, p_datas: dates });
    if (getUserId() === userId) writeRecord({ userId, endpoint, dates: dates.join(), sentAt: Date.now() });
  }

  async function removeSubscription({ tellServer }) {
    const endpoint = readRecord()?.endpoint;
    writeRecord(null);
    if (tellServer && endpoint) await call('bh_aviso_desligar', { p_endpoint: endpoint });
    const subscription = await (await getManager()).getSubscription();
    // Sem inscrição, o serviço de aviso recusa o endereço e o servidor o apaga
    await subscription?.unsubscribe();
  }

  /** Chamar com a conta aberta: descobre se o aviso existe e conserta o que ficou para trás. */
  async function start() {
    publicKey = null;
    const userId = getUserId();
    if (!userId || !(isPushSupported() || needsInstallForPush())) return onChange();
    const record = readRecord();
    if (record && record.userId !== userId) await removeSubscription({ tellServer: false }).catch(() => null);
    const key = await call('bh_aviso_chave').catch(() => null);
    if (getUserId() !== userId) return undefined;
    publicKey = typeof key === 'string' ? key : null;
    onChange();
    return sync();
  }

  /** Reenvia as datas quando mudam (ou uma vez por semana, para manter o aparelho cadastrado). */
  async function sync() {
    if (busy || !publicKey || !isOn() || globalThis.navigator?.onLine === false) return;
    const record = readRecord();
    if (record.dates === getDates().join() && Date.now() - record.sentAt < RESEND_AFTER_MS) return;
    busy = true;
    try {
      await register();
    } catch { /* tenta de novo na próxima mudança ou abertura */ } finally {
      busy = false;
    }
  }

  function scheduleSync() {
    if (!publicKey || !isOn()) return;
    clearTimeout(timer);
    timer = setTimeout(() => void sync(), 4000);
  }

  /** Devolve 'on', 'off', 'install', 'blocked', 'dismissed', 'failed' ou 'busy'. */
  async function toggle() {
    if (busy) return 'busy';
    if (needsInstallForPush()) return 'install';
    const wasOn = isOn();
    // O pedido de permissão precisa sair direto do toque, antes de qualquer espera
    const permission = wasOn ? 'granted' : Notification.requestPermission();
    busy = true;
    try {
      if (wasOn) {
        await removeSubscription({ tellServer: true });
        return 'off';
      }
      const answer = await permission;
      if (answer !== 'granted') return answer === 'denied' ? 'blocked' : 'dismissed';
      await register();
      return isOn() ? 'on' : 'failed';
    } catch {
      return 'failed';
    } finally {
      busy = false;
      onChange();
    }
  }

  /** Antes de sair da conta, enquanto a sessão ainda vale. Não segura a saída por mais de 3 s. */
  async function stopForSignOut() {
    clearTimeout(timer);
    if (!readRecord()) return;
    await Promise.race([
      removeSubscription({ tellServer: true })
        .catch(() => getManager().then((manager) => manager.getSubscription()).then((sub) => sub?.unsubscribe()))
        .catch(() => null),
      new Promise((resolve) => { setTimeout(resolve, 3000); })
    ]);
    onChange();
  }

  return { start, sync, scheduleSync, toggle, stopForSignOut, isOn, isAvailable };
}
