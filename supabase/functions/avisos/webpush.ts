// Envio de aviso para o navegador (RFC 8291 e RFC 8292), só com a criptografia do próprio ambiente.

export type Keys = { publica: string; privada: JsonWebKey };
export type Device = { endpoint: string; p256dh: string; auth: string };

type Bytes = Uint8Array<ArrayBuffer>;

const text = new TextEncoder();
const EC = { name: 'ECDSA', namedCurve: 'P-256' };

export function toBase64Url(bytes: ArrayBuffer | Bytes): string {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(value: string): Bytes {
  return Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
}

function concat(...parts: Bytes[]): Bytes {
  const out = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

export async function createKeys(): Promise<Keys> {
  const pair = await crypto.subtle.generateKey(EC, true, ['sign', 'verify']) as CryptoKeyPair;
  return {
    publica: toBase64Url(await crypto.subtle.exportKey('raw', pair.publicKey)),
    privada: await crypto.subtle.exportKey('jwk', pair.privateKey)
  };
}

/** Só os serviços de aviso dos navegadores (mesma regra da migração 011). */
export function isPushService(endpoint: string): boolean {
  try {
    const { protocol, hostname, port, username } = new URL(endpoint);
    return protocol === 'https:' && !port && !username
      && /^(fcm\.googleapis\.com|([a-z0-9-]+\.)*(push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com))$/.test(hostname);
  } catch {
    return false;
  }
}

/** Assinatura que identifica quem envia, válida por 12 horas e só para aquele serviço. */
export async function signFor(endpoint: string, keys: Keys, contact: string, now = Date.now()): Promise<string> {
  const part = (value: unknown) => toBase64Url(text.encode(JSON.stringify(value)));
  const head = part({ typ: 'JWT', alg: 'ES256' });
  const claims = part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: contact });
  const key = await crypto.subtle.importKey('jwk', keys.privada, EC, false, ['sign']);
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, text.encode(`${head}.${claims}`));
  return `vapid t=${head}.${claims}.${toBase64Url(signature)}, k=${keys.publica}`;
}

async function derive(salt: Bytes, secret: Bytes, info: Bytes, length: number): Promise<Bytes> {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

/** Cifra a mensagem para um aparelho: só ele consegue ler. `fixed` serve para conferir com o exemplo da RFC. */
export async function encrypt(message: string, device: Device, fixed?: { salt: Bytes; pair: CryptoKeyPair }): Promise<Bytes> {
  const curve = { name: 'ECDH', namedCurve: 'P-256' };
  const pair = fixed?.pair ?? await crypto.subtle.generateKey(curve, true, ['deriveBits']) as CryptoKeyPair;
  const salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const theirs = fromBase64Url(device.p256dh);
  const ours = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'ECDH', public: await crypto.subtle.importKey('raw', theirs, curve, false, []) }, pair.privateKey, 256
  ));

  const seed = await derive(fromBase64Url(device.auth), shared, concat(text.encode('WebPush: info\0'), theirs, ours), 32);
  const contentKey = await derive(salt, seed, text.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await derive(salt, seed, text.encode('Content-Encoding: nonce\0'), 12);
  const aes = await crypto.subtle.importKey('raw', contentKey, 'AES-GCM', false, ['encrypt']);
  // 0x02 marca o último bloco
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, concat(text.encode(message), new Uint8Array([2]))));
  const recordSize = new Uint8Array([0, 0, 16, 0]);
  return concat(salt, recordSize, new Uint8Array([ours.length]), ours, body);
}

/** 'ok', 'morto' (o aparelho desligou o aviso ou saiu) ou 'falhou' (tentar no dia seguinte). */
export async function send(message: string, device: Device, keys: Keys, contact: string, ttl = 86400): Promise<'ok' | 'morto' | 'falhou'> {
  if (!isPushService(device.endpoint)) return 'morto';
  try {
    const response = await fetch(device.endpoint, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
      headers: {
        Authorization: await signFor(device.endpoint, keys, contact),
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: String(ttl),
        Urgency: 'normal'
      },
      body: await encrypt(message, device)
    });
    await response.body?.cancel();
    if (response.ok) return 'ok';
    return response.status === 404 || response.status === 410 ? 'morto' : 'falhou';
  } catch {
    return 'falhou';
  }
}
