import assert from 'node:assert/strict';
import test from 'node:test';
import { createKeys, encrypt, fromBase64Url, isPushService, send, signFor, toBase64Url } from '../supabase/functions/avisos/webpush.ts';
import { createPushNotices, getExpiryDates, isPushSupported, needsInstallForPush } from '../js/push.js';

const P256 = { name: 'ECDH', namedCurve: 'P-256' };

test('avisos: a mensagem cifrada é idêntica ao exemplo da RFC 8291', async () => {
  const publicRaw = 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8';
  const point = fromBase64Url(publicRaw);
  const jwk = {
    kty: 'EC', crv: 'P-256', ext: true,
    x: toBase64Url(point.slice(1, 33)), y: toBase64Url(point.slice(33)),
    d: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'
  };
  const pair = {
    publicKey: await crypto.subtle.importKey('raw', point, P256, true, []),
    privateKey: await crypto.subtle.importKey('jwk', jwk, P256, true, ['deriveBits'])
  };
  const device = {
    endpoint: 'https://fcm.googleapis.com/x',
    p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
    auth: 'BTBZMqHH6r4Tts7J_aSIgg'
  };
  const out = await encrypt('When I grow up, I want to be a watermelon', device, { pair, salt: fromBase64Url('DGv6ra1nlYgDCS1FRnbzlw') });
  assert.equal(toBase64Url(out), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

test('avisos: a assinatura confere com a chave pública e vale só para o serviço do aparelho', async () => {
  const keys = await createKeys();
  const header = await signFor('https://web.push.apple.com/abc?x=1', keys, 'https://exemplo.test/', Date.UTC(2026, 0, 1));
  const [, head, claims, signature, publica] = header.match(/^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/);
  assert.equal(publica, keys.publica);
  const read = (part) => JSON.parse(new TextDecoder().decode(fromBase64Url(part)));
  assert.deepEqual(read(head), { typ: 'JWT', alg: 'ES256' });
  assert.deepEqual(read(claims), { aud: 'https://web.push.apple.com', exp: Date.UTC(2026, 0, 1) / 1000 + 43200, sub: 'https://exemplo.test/' });
  const key = await crypto.subtle.importKey('raw', fromBase64Url(publica), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  assert.ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, fromBase64Url(signature), new TextEncoder().encode(`${head}.${claims}`)));
});

test('avisos: só chama os serviços de aviso dos navegadores', async () => {
  for (const ok of ['https://fcm.googleapis.com/fcm/send/a', 'https://web.push.apple.com/a', 'https://updates.push.services.mozilla.com/wpush/v2/a', 'https://wns2-by3p.notify.windows.com/w/?token=a']) {
    assert.equal(isPushService(ok), true, ok);
  }
  for (const bad of ['http://fcm.googleapis.com/a', 'https://fcm.googleapis.com.evil.test/a', 'https://evil.test/fcm.googleapis.com', 'https://a@evil.test/', 'https://fcm.googleapis.com:8443/a', 'https://127.0.0.1/', 'https://evilpush.apple.com/a', 'nada']) {
    assert.equal(isPushService(bad), false, bad);
  }
  let called = false;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { called = true; };
  try {
    assert.equal(await send('{}', { endpoint: 'https://evil.test/a', p256dh: '', auth: '' }, await createKeys(), 'https://exemplo.test/'), 'morto');
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.equal(called, false);
});

test('avisos: só vão as datas de créditos com horas em aberto, sem repetir e sem passado', () => {
  const credit = (id, expiry, type = 'credit') => ({ id, expiry, type });
  const chrono = [credit('a', '2027-01-05'), credit('b', '2027-01-05'), credit('c', '2026-12-31'), credit('usado', '2027-02-01'), credit('velho', '2026-12-01'), credit('sem', null), credit('folga', '2027-03-01', 'debit')];
  const remaining = new Map([['a', 60], ['b', 10], ['c', 5], ['usado', 0], ['velho', 30], ['sem', 30], ['folga', 30]]);
  assert.deepEqual(getExpiryDates(chrono, remaining, '2026-12-26'), ['2026-12-31', '2027-01-05']);
});

function fakeBrowser({ permission = 'default', answer = 'granted', subscribed = false } = {}) {
  const calls = [];
  const data = new Map();
  let subscription = null;
  const make = () => ({
    toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/a', keys: { p256dh: 'p', auth: 'a' } }),
    unsubscribe: async () => { subscription = null; calls.push(['unsubscribe']); return true; }
  });
  if (subscribed) subscription = make();
  const pushManager = {
    subscribe: async (options) => { calls.push(['subscribe', options.userVisibleOnly]); subscription ||= make(); return subscription; },
    getSubscription: async () => subscription
  };
  const notification = { permission, requestPermission: async () => { notification.permission = answer; return answer; } };
  const nav = { onLine: true, serviceWorker: { ready: Promise.resolve({ pushManager }) } };
  const storage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: (k) => data.delete(k) };
  return { calls, data, storage, notification, nav, win: { navigator: nav, PushManager: class {}, Notification: notification } };
}

async function withBrowser(fake, run) {
  const names = { window: fake.win, navigator: fake.nav, Notification: fake.notification };
  const before = Object.fromEntries(Object.keys(names).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  for (const [k, value] of Object.entries(names)) Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  try {
    await run();
  } finally {
    for (const [k, d] of Object.entries(before)) {
      if (d) Object.defineProperty(globalThis, k, d);
      else delete globalThis[k];
    }
  }
}

test('avisos no app: liga, reenvia só quando as datas mudam, desliga e respeita a troca de conta', async () => {
  const fake = fakeBrowser();
  const server = [];
  let user = 'ana';
  let dates = ['2027-01-05'];
  let key = 'AAAA';
  const rpc = async (name, params) => { server.push([name, params]); return { data: name === 'bh_aviso_chave' ? key : null, error: null }; };
  const make = () => createPushNotices({ rpc, getUserId: () => user, getDates: () => dates, storage: fake.storage });
  await withBrowser(fake, async () => {
    let push = make();
    key = null;
    await push.start();
    assert.equal(push.isAvailable(), false, 'sem a parte do servidor, a opção não aparece');
    key = 'AAAA';
    await push.start();
    assert.equal(push.isAvailable(), true);
    assert.equal(push.isOn(), false);
    assert.equal(await push.toggle(), 'on');
    assert.deepEqual(server.at(-1), ['bh_aviso_ligar', { p_endpoint: 'https://fcm.googleapis.com/a', p_p256dh: 'p', p_auth: 'a', p_datas: ['2027-01-05'] }]);

    let count = server.length;
    await push.sync();
    assert.equal(server.length, count, 'nada mudou, nada é enviado');
    dates = ['2027-02-05'];
    await push.sync();
    assert.deepEqual(server.at(-1)[1].p_datas, ['2027-02-05']);

    assert.equal(await push.toggle(), 'off');
    assert.equal(server.at(-1)[0], 'bh_aviso_desligar');
    assert.equal(push.isOn(), false);

    await push.toggle();
    user = 'bia';
    push = make();
    assert.equal(push.isOn(), false, 'outra conta no mesmo aparelho não herda o aviso');
    fake.calls.length = 0;
    await push.start();
    assert.deepEqual(fake.calls, [['unsubscribe']]);

    await push.toggle();
    count = server.length;
    await push.stopForSignOut();
    assert.equal(server.at(-1)[0], 'bh_aviso_desligar');
    assert.equal(fake.data.size, 0);
  });
});

test('avisos no app: permissão negada e falha do servidor não ficam como ligado', async () => {
  const denied = fakeBrowser({ answer: 'denied' });
  await withBrowser(denied, async () => {
    const push = createPushNotices({ rpc: async () => ({ data: 'AAAA', error: null }), getUserId: () => 'ana', getDates: () => [], storage: denied.storage });
    await push.start();
    assert.equal(await push.toggle(), 'blocked');
    assert.equal(push.isOn(), false);
  });
  const broken = fakeBrowser();
  await withBrowser(broken, async () => {
    const rpc = async (name) => (name === 'bh_aviso_chave' ? { data: 'AAAA', error: null } : { data: null, error: new Error('fora') });
    const push = createPushNotices({ rpc, getUserId: () => 'ana', getDates: () => [], storage: broken.storage });
    await push.start();
    assert.equal(await push.toggle(), 'failed');
    assert.equal(push.isOn(), false);
  });
});

test('avisos no iPhone: sem instalar, o app manda instalar primeiro', () => {
  assert.equal(needsInstallForPush({ navigator: { standalone: false, serviceWorker: {} } }), true);
  assert.equal(needsInstallForPush({ navigator: { serviceWorker: {} } }), false);
  assert.equal(isPushSupported({ navigator: { serviceWorker: {} }, PushManager: class {}, Notification: {} }), true);
});
