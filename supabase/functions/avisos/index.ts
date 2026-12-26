// Aviso diário de horas perto de vencer. Chamada pela agenda do banco (migração 012).
// Recebe do banco só o endereço dos aparelhos e a data do vencimento; não lê lançamentos.
import { createKeys, send, type Device, type Keys } from './webpush.ts';

type Row = Device & { user_id: string; aparelho: string; vence: string };

const SITE = 'https://vb2103.github.io/MeuBancodeHoras.brunosantos/';
const AT_ONCE = 20;

function getApiKey(): string {
  try {
    const saved = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}').default;
    if (saved) return saved;
  } catch { /* usa a chave antiga */ }
  return Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
}

async function rpc(name: string, params: Record<string, unknown>) {
  const key = getApiKey();
  const response = await fetch(`${Deno.env.get('SUPABASE_URL')}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: {
      apikey: key,
      'Content-Type': 'application/json',
      // A chave antiga é um JWT e também vai aqui; a nova é recusada neste cabeçalho
      ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {})
    },
    body: JSON.stringify(params)
  });
  const body = await response.text();
  if (!response.ok) throw Object.assign(new Error(`${name}: ${response.status}`), { status: response.status });
  return body ? JSON.parse(body) : null;
}

async function getKeys(secret: string): Promise<Keys> {
  const saved = await rpc('bh_aviso_chaves', { p_segredo: secret });
  if (saved.publica) return saved;
  const created = await createKeys();
  // Se outra chamada gravou primeiro, vale a dela
  return await rpc('bh_aviso_chaves', { p_segredo: secret, p_publica: created.publica, p_privada: created.privada });
}

export async function handle(request: Request): Promise<Response> {
  const secret = request.headers.get('x-aviso-segredo') ?? '';
  if (request.method !== 'POST' || !/^[0-9a-f]{64}$/.test(secret)) return new Response(null, { status: 403 });
  try {
    const keys = await getKeys(secret);
    const rows: Row[] = await rpc('bh_aviso_lote', { p_segredo: secret });
    const dead: string[] = [];
    const reached = new Set<string>();
    const failed = new Set<string>();

    for (let i = 0; i < rows.length; i += AT_ONCE) {
      await Promise.all(rows.slice(i, i + AT_ONCE).map(async (row) => {
        const result = await send(JSON.stringify({ vence: row.vence }), row, keys, SITE);
        if (result === 'ok') reached.add(row.user_id);
        else if (result === 'morto') dead.push(row.aparelho);
        else failed.add(row.user_id);
      }));
    }

    // Quem recebeu em pelo menos um aparelho não é avisado de novo
    const again = [...failed].filter((user) => !reached.has(user));
    if (dead.length || again.length) await rpc('bh_aviso_resultado', { p_segredo: secret, p_mortos: dead, p_repetir: again });
    return Response.json({ avisados: reached.size, removidos: dead.length, repetir: again.length });
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status !== 401 && status !== 403) console.error((error as Error).message);
    return new Response(null, { status: status === 401 || status === 403 ? 403 : 500 });
  }
}

Deno.serve(handle);
