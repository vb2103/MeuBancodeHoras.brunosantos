import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { describeReminder } from '../js/lembrete.js';
import { findTwin, getRecoverable, listChanges, toTrashItems } from '../js/lixeira.js';
import { createPushNotices } from '../js/push.js';
import { formatHHMM } from '../js/time.js';

const read = (path) => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const id = (n) => `22222222-1111-4111-8111-${String(n).padStart(12, '0')}`;

// ==================== LEMBRETE ====================
function fakeDevice() {
  const data = new Map();
  const state = { subscription: null, made: 0 };
  const make = () => {
    const endpoint = `https://fcm.googleapis.com/${state.made += 1}`;
    return { toJSON: () => ({ endpoint, keys: { p256dh: 'p', auth: 'a' } }), unsubscribe: async () => { state.subscription = null; } };
  };
  const pushManager = { subscribe: async () => (state.subscription ||= make()), getSubscription: async () => state.subscription };
  const nav = { onLine: true, serviceWorker: { ready: Promise.resolve({ pushManager }) } };
  const notification = { permission: 'default', requestPermission: async () => (notification.permission = 'granted') };
  const storage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: (k) => data.delete(k) };
  return { data, state, storage, globals: { navigator: nav, Notification: notification, window: { navigator: nav, PushManager: class {}, Notification: notification } } };
}

async function withDevice(run, { ready = true, fail = () => false } = {}) {
  const device = fakeDevice();
  const before = Object.keys(device.globals).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  for (const [k, value] of Object.entries(device.globals)) Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  const server = [];
  const session = { user: 'ana', dates: ['2027-01-05'] };
  const rpc = async (name, params) => {
    if (fail(name)) return { data: null, error: new Error('fora') };
    if (name === 'bh_aviso_chave') return { data: 'AAAA', error: null };
    if (name === 'bh_lembrete_pronto') return ready ? { data: true, error: null } : { data: null, error: { code: 'PGRST202' } };
    server.push([name, params]);
    return { data: null, error: null };
  };
  const open = () => createPushNotices({ rpc, getUserId: () => session.user, getDates: () => session.dates, storage: device.storage });
  try {
    await run({ ...device, server, session, open, names: () => server.map(([name]) => name) });
  } finally {
    for (const [k, d] of before) {
      if (d) Object.defineProperty(globalThis, k, d);
      else delete globalThis[k];
    }
  }
}

const EVENING = { days: [1, 2, 3], hour: 18 };

test('lembrete e aviso de vencimento: ligar um não liga o outro, desligar um não desliga o outro', () => withDevice(async ({ server, open, names, state, data }) => {
  const push = open();
  await push.start();
  assert.equal(push.isReminderAvailable(), true);
  assert.equal(push.getReminder(), null, 'desligado por padrão');

  assert.equal(await push.setReminder(EVENING), 'on');
  assert.deepEqual(server, [['bh_lembrete_ligar', { p_endpoint: 'https://fcm.googleapis.com/1', p_p256dh: 'p', p_auth: 'a', p_dias: [1, 2, 3], p_hora: 18 }]]);
  assert.equal(push.isOn(), false);

  assert.equal(await push.toggle(), 'on');
  assert.deepEqual(names(), ['bh_lembrete_ligar', 'bh_aviso_ligar']);
  assert.equal(await push.toggle(), 'off');
  assert.ok(state.subscription, 'o lembrete ainda precisa do endereço');
  assert.deepEqual(push.getReminder(), EVENING);

  await push.toggle();
  assert.equal(await push.clearReminder(), 'off');
  assert.ok(state.subscription, 'o vencimento ainda precisa do endereço');
  assert.equal(push.isOn(), true);
  assert.equal(await push.toggle(), 'off');
  assert.equal(state.subscription, null);
  assert.equal(data.size, 0);
}));

test('lembrete: volta a valer quando a versão anterior do app cancelou a inscrição do aparelho', () => withDevice(async ({ server, open, names, state }) => {
  await open().start();
  const push = open();
  await push.start();
  await push.setReminder(EVENING);
  await state.subscription.unsubscribe();
  await open().start();
  assert.deepEqual(names(), ['bh_lembrete_ligar', 'bh_lembrete_ligar']);
  assert.equal(server.at(-1)[1].p_endpoint, 'https://fcm.googleapis.com/2');
  await open().start();
  assert.equal(server.length, 2, 'tudo em dia, nada é enviado');
}));

test('lembrete: sair da conta desliga os dois e outra conta não herda nada', () => withDevice(async ({ open, names, session, state, data }) => {
  let push = open();
  await push.start();
  await push.setReminder(EVENING);
  await push.toggle();
  await push.stopForSignOut();
  assert.deepEqual(names().slice(-2), ['bh_aviso_desligar', 'bh_lembrete_desligar']);
  assert.equal(data.size, 0);
  assert.equal(state.subscription, null);

  await push.setReminder(EVENING);
  session.user = 'bia';
  push = open();
  assert.equal(push.getReminder(), null);
  await push.start();
  assert.equal(data.size, 0);
  assert.equal(state.subscription, null);
}));

test('lembrete: some sem a parte do banco e não mente quando o servidor falha', async () => {
  await withDevice(async ({ open }) => {
    const push = open();
    await push.start();
    assert.equal(push.isAvailable(), true, 'o aviso de vencimento continua');
    assert.equal(push.isReminderAvailable(), false);
  }, { ready: false });
  let broken = true;
  await withDevice(async ({ open }) => {
    const push = open();
    await push.start();
    assert.equal(await push.setReminder(EVENING), 'failed');
    assert.equal(push.getReminder(), null);
    broken = false;
    await push.setReminder(EVENING);
    broken = true;
    assert.equal(await push.clearReminder(), 'failed');
    assert.deepEqual(push.getReminder(), EVENING, 'o servidor não soube: continua ligado');
  }, { fail: (name) => broken && name.startsWith('bh_lembrete_') && name !== 'bh_lembrete_pronto' });
});

test('lembrete: dias e hora em português', () => {
  assert.equal(describeReminder({ days: [1, 2, 3, 4, 5], hour: 18 }), 'seg a sex, às 18:00');
  assert.equal(describeReminder({ days: [0, 1, 2, 3, 4, 5, 6], hour: 7 }), 'todos os dias, às 07:00');
  assert.equal(describeReminder({ days: [1, 3], hour: 0 }), 'seg, qua, às 00:00');
  assert.equal(describeReminder({ days: [5], hour: 17 }), 'sex, às 17:00');
});

test('sw.js: o texto do lembrete é montado no aparelho e o toque abre o lançamento', async () => {
  const listeners = {};
  const shown = [];
  const opened = [];
  let windows = [];
  const self = {
    addEventListener: (name, run) => { listeners[name] = run; },
    registration: { showNotification: async (title, options) => { shown.push({ title, ...options }); } },
    clients: { matchAll: async () => windows, openWindow: async (url) => { opened.push(url); } },
    location: { origin: 'https://exemplo.test' }
  };
  vm.runInNewContext(read('sw.js'), { self, URL, Request, Response, Promise, Date });
  const send = async (event, name) => {
    let done;
    listeners[name]({ ...event, waitUntil: (promise) => { done = promise; } });
    await done;
  };
  const push = (data) => send({ data: { json: () => data } }, 'push');
  await push({ lembrete: 'dia' });
  await push({ lembrete: 'semana' });
  await push({ vence: 'x' });
  assert.deepEqual(shown.map((n) => [n.title, n.tag]), [
    ['Fez hora extra hoje?', 'lembrete'], ['Fez hora extra nesta semana?', 'lembrete'], ['Horas perto de vencer', 'vencimento']
  ]);

  const tap = (tag) => send({ notification: { tag, close() {} } }, 'notificationclick');
  await tap('lembrete');
  await tap('vencimento');
  assert.deepEqual(opened, ['./app.html?atalho=ganho', './app.html']);
  const got = [];
  windows = [{ url: 'https://exemplo.test/app.html', postMessage: (m) => got.push(m.shortcut), focus: async () => got.push('foco') }];
  await tap('lembrete');
  await tap('vencimento');
  assert.deepEqual(got, ['ganho', 'foco', 'foco'], 'app aberto: volta para ele, sem recarregar');
});

// ==================== LIXEIRA ====================
const before = (n, extra = {}) => ({
  id: id(n), date: '2026-12-10', title: `Extra ${n}`, type: 'credit', hours: 2, minutes: 120, worked_minutes: 120,
  multiplier: 1, category: 'overtime', status: 'realized', expiry: '2027-06-08', notes: '', leave_stage: null,
  created_at: '2026-12-10T12:00:00Z', ...extra
});
const row = (n, seq, acao, extra) => ({ id: seq, acao, antes: before(n, extra), guardado_em: '2026-12-26T12:00:00Z' });
const entryOf = (n, extra) => toTrashItems([row(n, 1, 'excluido', extra)])[0].entry;

test('lixeira: só mostra o que ainda há para recuperar, sem repetir', () => {
  const items = toTrashItems([
    row(1, 9, 'excluido'), row(1, 8, 'excluido'), // excluído, desfeito e excluído de novo
    row(2, 7, 'excluido'), // já voltou para o extrato
    row(3, 6, 'alterado', { minutes: 60 }), // mudou e está diferente
    row(4, 5, 'excluido') // foi para um ciclo encerrado
  ]);
  const list = getRecoverable(items, [entryOf(2), entryOf(3)], (entryId) => entryId === id(4));
  assert.deepEqual(list.map((item) => item.id), ['9', '6']);
  assert.equal(list[0].entry.id, id(1), 'volta com o mesmo número');
  assert.equal(list[0].entry.updatedAt, undefined, 'a versão é sempre a do servidor');
});

test('lixeira: avisa quando já existe um lançamento igual com outro número', () => {
  assert.equal(findTwin(entryOf(1), [entryOf(1), entryOf(2)]), null);
  assert.equal(findTwin(entryOf(1), [entryOf(2, { title: ' extra 1' })])?.id, id(2));
});

test('lixeira: mostra só o que muda, e a mudança de horas aparece mesmo com os valores escondidos', () => {
  const now = entryOf(1);
  const back = entryOf(1, { minutes: 90, worked_minutes: 60, multiplier: 1.5, notes: 'projeto' });
  assert.deepEqual(listChanges(now, back, (m) => formatHHMM(m)), [
    { label: 'Horas', now: '02:00', back: '01:30' },
    { label: 'Horas trabalhadas', now: '02:00', back: '01:00' },
    { label: 'Quanto vale cada hora', now: '1 hora', back: '1h30' },
    { label: 'Observação', now: 'nada', back: 'projeto' }
  ]);
  assert.deepEqual(listChanges(now, back, () => '••:••').map((f) => f.label), ['Horas', 'Horas trabalhadas', 'Quanto vale cada hora', 'Observação']);
  assert.deepEqual(listChanges(now, entryOf(1, { minutes: 60, worked_minutes: 60 }), (m) => formatHHMM(m)).map((f) => f.label), ['Horas']);
});

test('migrações 015 e 016: caminho de busca vazio, RLS e encerramento de ciclo fora da lixeira', () => {
  const lembrete = read('supabase/migrations/015_lembrete.sql');
  const lixeira = read('supabase/migrations/016_lixeira.sql');
  for (const sql of [lembrete, lixeira]) {
    const functions = sql.match(/CREATE OR REPLACE FUNCTION/g).length;
    assert.equal(sql.match(/SET search_path = ''/g).length, functions);
  }
  assert.match(lixeira, /ENABLE ROW LEVEL SECURITY/);
  assert.match(lixeira, /REVOKE ALL ON public\.bh_lixeira FROM PUBLIC, anon, authenticated;\nGRANT SELECT ON/);
  // A função da 009 foi copiada: fora a marca do encerramento, precisa continuar idêntica
  const body = (sql) => sql.match(/CREATE OR REPLACE FUNCTION public\.bh_virar_ciclo[\s\S]*?\n\$\$;/)[0];
  const marks = /\n(  -- Daqui em diante.*\n)?  PERFORM set_config\('bh\.virando_ciclo', '(sim)?', true\);(\n(?=\n  INSERT))?/g;
  assert.equal(body(lixeira).replace(marks, ''), body(read('supabase/migrations/009_entries_updated_at.sql')));
});
