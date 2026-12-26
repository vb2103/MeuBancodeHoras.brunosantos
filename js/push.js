// Aviso no celular antes de as horas vencerem e lembrete para anotar as horas. Para a nuvem vão só
// o endereço de envio deste aparelho, as datas de vencimento e os dias e a hora do lembrete, nunca
// horas lançadas, títulos ou saldo. O endereço é um só; cada escolha é ligada e desligada à parte.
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
  let reminderReady = false; // o banco já tem a parte do lembrete (migração 015)
  let busy = false;
  let timer = null;

  function readRecord(key = STORAGE_KEYS.PUSH_NOTICES) {
    try {
      return JSON.parse(storage.getItem(key) || 'null');
    } catch {
      return null;
    }
  }

  function writeRecord(record, key = STORAGE_KEYS.PUSH_NOTICES) {
    try {
      if (record) storage.setItem(key, JSON.stringify(record));
      else storage.removeItem(key);
    } catch { /* sem armazenamento, o registro é refeito na próxima abertura */ }
  }

  const isActive = (record) => record?.userId === getUserId() && globalThis.Notification?.permission === 'granted';
  const isOn = () => isActive(readRecord());
  const isAvailable = () => Boolean(getUserId() && publicKey) && (isPushSupported() || needsInstallForPush());
  /** { days, hour } do lembrete ligado neste aparelho, ou null. */
  const getReminder = () => {
    const record = readRecord(STORAGE_KEYS.REMINDER);
    return isActive(record) ? { days: record.days, hour: record.hour } : null;
  };
  const isReminderAvailable = () => isAvailable() && reminderReady;
  const isOld = (record) => Date.now() - record.sentAt >= RESEND_AFTER_MS;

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

  /** Cadastra o aparelho e manda só o que está sendo ligado ou ficou desatualizado. */
  async function register({ notice = false, reminder = null } = {}) {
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
    const device = { p_endpoint: endpoint, p_p256dh: keys.p256dh, p_auth: keys.auth };
    const isStale = (record) => record.endpoint !== endpoint || isOld(record);
    const dates = getDates();
    if (getUserId() !== userId) return;

    if (notice || (isOn() && (isStale(readRecord()) || readRecord().dates !== dates.join()))) {
      await call('bh_aviso_ligar', { ...device, p_datas: dates });
      if (getUserId() !== userId) return;
      writeRecord({ userId, endpoint, dates: dates.join(), sentAt: Date.now() });
    }
    const choice = reminder || (getReminder() && isStale(readRecord(STORAGE_KEYS.REMINDER)) ? getReminder() : null);
    if (choice) {
      await call('bh_lembrete_ligar', { ...device, p_dias: choice.days, p_hora: choice.hour });
      if (getUserId() === userId) writeRecord({ userId, endpoint, ...choice, sentAt: Date.now() }, STORAGE_KEYS.REMINDER);
    }
  }

  /** Sem inscrição, o serviço de aviso recusa o endereço e o servidor o apaga. */
  async function unsubscribe() {
    const subscription = await (await getManager()).getSubscription();
    await subscription?.unsubscribe();
  }

  async function turnOffNotice() {
    const endpoint = readRecord()?.endpoint;
    writeRecord(null);
    if (endpoint) await call('bh_aviso_desligar', { p_endpoint: endpoint });
    if (!getReminder()) await unsubscribe();
  }

  /** Chamar com a conta aberta: descobre se o aviso existe e conserta o que ficou para trás. */
  async function start() {
    publicKey = null;
    reminderReady = false;
    const userId = getUserId();
    if (!userId || !(isPushSupported() || needsInstallForPush())) return onChange();
    const strangers = [STORAGE_KEYS.PUSH_NOTICES, STORAGE_KEYS.REMINDER]
      .filter((key) => readRecord(key) && readRecord(key).userId !== userId);
    if (strangers.length) {
      strangers.forEach((key) => writeRecord(null, key));
      await unsubscribe().catch(() => null);
    }
    const [key, ready] = await Promise.all([
      call('bh_aviso_chave').catch(() => null),
      call('bh_lembrete_pronto').catch(() => false)
    ]);
    if (getUserId() !== userId) return undefined;
    publicKey = typeof key === 'string' ? key : null;
    reminderReady = ready === true;
    onChange();
    return sync({ checkDevice: true });
  }

  /** A versão anterior do app, aberta em outra aba, cancela a inscrição ao desligar o aviso de vencimento. */
  async function lostReminder() {
    if (!getReminder()) return false;
    const subscription = await (await getManager()).getSubscription();
    return subscription?.toJSON().endpoint !== readRecord(STORAGE_KEYS.REMINDER).endpoint;
  }

  /** Reenvia as datas quando mudam (ou uma vez por semana, para manter o aparelho cadastrado). */
  async function sync({ checkDevice = false } = {}) {
    if (busy || !publicKey || !(isOn() || getReminder()) || globalThis.navigator?.onLine === false) return;
    const noticeChanged = isOn() && (readRecord().dates !== getDates().join() || isOld(readRecord()));
    const reminderOld = getReminder() && isOld(readRecord(STORAGE_KEYS.REMINDER));
    if (!noticeChanged && !reminderOld && !checkDevice) return;
    busy = true;
    try {
      if (noticeChanged || reminderOld || await lostReminder()) await register();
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
        await turnOffNotice();
        return 'off';
      }
      const answer = await permission;
      if (answer !== 'granted') return answer === 'denied' ? 'blocked' : 'dismissed';
      await register({ notice: true });
      return isOn() ? 'on' : 'failed';
    } catch {
      return 'failed';
    } finally {
      busy = false;
      onChange();
    }
  }

  /** Liga ou muda o lembrete. Mesmas respostas de toggle(). */
  async function setReminder({ days, hour }) {
    if (busy) return 'busy';
    if (needsInstallForPush()) return 'install';
    const permission = Notification.requestPermission();
    busy = true;
    try {
      const answer = await permission;
      if (answer !== 'granted') return answer === 'denied' ? 'blocked' : 'dismissed';
      await register({ reminder: { days, hour } });
      return getReminder() ? 'on' : 'failed';
    } catch {
      return 'failed';
    } finally {
      busy = false;
      onChange();
    }
  }

  async function clearReminder() {
    if (busy) return 'busy';
    busy = true;
    try {
      const endpoint = readRecord(STORAGE_KEYS.REMINDER)?.endpoint;
      if (endpoint) await call('bh_lembrete_desligar', { p_endpoint: endpoint });
      writeRecord(null, STORAGE_KEYS.REMINDER);
      if (!isOn()) await unsubscribe().catch(() => null);
      return 'off';
    } catch {
      return 'failed'; // continua ligado: o servidor não ficou sabendo
    } finally {
      busy = false;
      onChange();
    }
  }

  /** Antes de sair da conta, enquanto a sessão ainda vale. Não segura a saída por mais de 3 s. */
  async function stopForSignOut() {
    clearTimeout(timer);
    const notice = readRecord();
    const reminder = readRecord(STORAGE_KEYS.REMINDER);
    if (!notice && !reminder) return;
    writeRecord(null);
    writeRecord(null, STORAGE_KEYS.REMINDER);
    await Promise.race([
      Promise.allSettled([
        notice?.endpoint && call('bh_aviso_desligar', { p_endpoint: notice.endpoint }),
        reminder?.endpoint && call('bh_lembrete_desligar', { p_endpoint: reminder.endpoint })
      ]).then(unsubscribe).catch(() => null),
      new Promise((resolve) => { setTimeout(resolve, 3000); })
    ]);
    onChange();
  }

  return {
    start, sync, scheduleSync, toggle, stopForSignOut, isOn, isAvailable,
    setReminder, clearReminder, getReminder, isReminderAvailable
  };
}
