import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { checkAccount, readDeleteAnswer } from '../js/excluir-conta.js';
import { clearDeletedAccount } from '../js/pwa.js';
import { discardStoredPendingOps } from '../js/sync-queue.js';

const read = (path) => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const ANA = '11111111-1111-4111-8111-111111111111';
const BIA = '22222222-1111-4111-8111-111111111111';
const migration = read('supabase/migrations/017_excluir_conta.sql');
const code = migration.replace(/--.*$/gm, '');

function fakeStorage(initial) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    get length() { return data.size; },
    key: (i) => [...data.keys()][i] ?? null,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => data.set(k, v),
    removeItem: (k) => data.delete(k)
  };
}

const client = ({ session = { access_token: 't', user: { id: ANA } }, answer, fail }) => ({
  auth: {
    getSession: async () => ({ data: { session } }),
    getUser: async () => {
      if (fail) throw fail;
      return answer;
    }
  }
});
const refused = (status, errorCode, message = '') => ({ data: { user: null }, error: { status, code: errorCode, message } });

test('conta excluída só com a resposta exata do serviço de login', async () => {
  const gone = refused(403, 'user_not_found');
  assert.equal(await checkAccount(client({ answer: gone }), ANA), 'gone');
  assert.equal(await checkAccount(client({ answer: refused(403, undefined, 'User from sub claim in JWT does not exist') }), ANA), 'gone');
  assert.equal(await checkAccount(client({ answer: { data: { user: { id: ANA } }, error: null } }), ANA), 'exists');
  // A sessão é de outra pessoa, ou não há sessão: a resposta não vale para esta conta
  assert.equal(await checkAccount(client({ answer: gone }), BIA), 'unknown');
  assert.equal(await checkAccount(client({ answer: gone, session: null }), ANA), 'unknown');
  assert.equal(await checkAccount(client({ answer: gone }), ''), 'unknown');
});

test('rede, servidor fora do ar e sessão vencida nunca viram "conta excluída"', async () => {
  const doubts = [
    refused(0, undefined, 'Failed to fetch'), refused(401, 'bad_jwt', 'token is expired'), refused(401, undefined),
    refused(403, undefined, 'Forbidden'), refused(403, 'session_not_found'), refused(403, 'bad_jwt'), refused(404, 'user_not_found'),
    refused(400, 'refresh_token_not_found'), refused(429, 'over_request_rate_limit'),
    refused(500, 'user_not_found'), refused(503, undefined), { data: null, error: null }, { data: { user: { id: BIA } }, error: null }
  ];
  for (const answer of doubts) assert.equal(await checkAccount(client({ answer }), ANA), 'unknown', JSON.stringify(answer));
  assert.equal(await checkAccount(client({ fail: new TypeError('Failed to fetch') }), ANA), 'unknown');
});

test('resposta do pedido: só afirma o que o servidor disse', () => {
  assert.equal(readDeleteAnswer({ data: true, error: null, status: 200 }), 'deleted');
  assert.equal(readDeleteAnswer({ data: false, error: null, status: 200 }), 'deleted', 'já não existia');
  assert.equal(readDeleteAnswer({ data: null, error: null, status: 204 }), 'lost');
  assert.equal(readDeleteAnswer({ error: { code: 'BH001' }, status: 400 }), 'BH001');
  assert.equal(readDeleteAnswer({ error: { code: '' }, status: 0 }), 'lost');
  assert.equal(readDeleteAnswer({ error: { code: '57014' }, status: 500 }), 'lost');
  assert.equal(readDeleteAnswer({ error: new TypeError('Failed to fetch') }), 'lost');
});

test('limpeza do aparelho: sai tudo da conta, fica o que é sem conta e de outra conta', () => {
  const guest = {
    saldohoras_guest_v1: '{"entries":[{"id":"x"}]}', saldohoras_guest_active_v1: '1', saldohoras_cycles_v1_guest: '[{"id":"c"}]',
    saldohoras_onboarding_v1_guest: '1', saldohoras_theme: 'dark',
    [`saldohoras_queue_v1_${BIA}`]: '[{"kind":"delete","id":"a"}]', [`saldohoras_cycles_v1_${BIA}`]: '[]'
  };
  const account = Object.fromEntries(['cache', 'queue', 'conflicts', 'onboarding', 'cycles', 'ponto', 'depois'].map((k) => [`saldohoras_${k}_v1_${ANA}`, '[1]']));
  const storage = fakeStorage({
    ...guest, ...account,
    'sb-projeto-auth-token': JSON.stringify({ user: { id: ANA } }),
    saldohoras_avisos_v1: JSON.stringify({ userId: ANA }), saldohoras_lembrete_v1: JSON.stringify({ userId: ANA }),
    saldohoras_uso_v1: `${ANA}|2026-12-26|1`, saldohoras_privacy_v1: '1', saldohoras_holiday_uf: 'SP'
  });
  clearDeletedAccount('', [storage]);
  assert.ok(storage.data.has(`saldohoras_queue_v1_${ANA}`), 'sem saber de quem, não apaga nada');
  clearDeletedAccount(ANA, [storage, null]);
  assert.deepEqual(Object.fromEntries(storage.data), guest);
});

test('descartar o que não foi enviado não mexe no resto', () => {
  const storage = fakeStorage({ [`saldohoras_queue_v1_${ANA}`]: '[1]', [`saldohoras_conflicts_v1_${ANA}`]: '[1]', [`saldohoras_cycles_v1_${ANA}`]: '[1]', saldohoras_guest_v1: '{}' });
  discardStoredPendingOps(storage);
  assert.deepEqual([...storage.data.keys()], [`saldohoras_cycles_v1_${ANA}`, 'saldohoras_guest_v1']);
});

test('migração 017: só a própria conta, com senha recente, segundo código e nada para anon', () => {
  assert.match(code, /FUNCTION public\.bh_excluir_conta\(\)\s+RETURNS boolean/);
  assert.match(code, /SECURITY DEFINER\s+SET search_path = ''\s+SET row_security = off/);
  assert.match(code, /quem uuid := auth\.uid\(\)/);
  assert.deepEqual(code.match(/DELETE FROM [^;]+;/g), [
    'DELETE FROM public.bh_feedback f WHERE f.user_id = quem;',
    'DELETE FROM auth.users u WHERE u.id = quem;'
  ]);
  assert.match(code, /'method' = 'password'/);
  assert.match(code, /extract\(epoch FROM now\(\)\) - 600/);
  assert.match(code, /'aal2'\s+AND EXISTS \(SELECT 1 FROM auth\.mfa_factors f WHERE f\.user_id = quem AND f\.status::text = 'verified'\)/);
  for (const errorCode of ['BH001', 'BH002', 'BH003']) assert.ok(code.includes(`ERRCODE = '${errorCode}'`));
  assert.match(code, /REVOKE ALL ON FUNCTION public\.bh_excluir_conta\(\), public\.bh_excluir_conta_pronto\(\) FROM PUBLIC, anon;/);
  assert.match(code, /GRANT EXECUTE ON FUNCTION [^;]+ TO authenticated;/);
  assert.doesNotMatch(code, /EXCEPTION WHEN/, 'um erro no meio precisa desfazer tudo');
  assert.doesNotMatch(code, /CREATE FUNCTION/, 'pode ser aplicada de novo');
});

test('toda tabela com dono está ligada a auth.users: nada sobra quando a conta sai', () => {
  const dir = new URL('../supabase/migrations/', import.meta.url);
  const all = fs.readdirSync(dir).map((name) => fs.readFileSync(new URL(name, dir), 'utf8')).join('\n');
  const owned = all.split('\n').filter((line) => /^\s+user_id uuid/.test(line));
  assert.ok(owned.length >= 10);
  const loose = owned.filter((line) => !line.includes('REFERENCES auth.users(id) ON DELETE CASCADE'));
  assert.equal(loose.length, 1, 'só as sugestões, que a função apaga');
  assert.match(loose[0], /SET NULL/);
});

test('janela: botão final desligado, foco seguro e opção escondida até o banco responder', () => {
  const html = read('app.html');
  assert.match(html, /id="profileDeleteAccountBtn" class="hidden /);
  assert.match(html, /<button type="button" id="deleteAccountSubmitBtn" disabled /);
  assert.match(read('js/excluir-conta.js'), /keepBtn\.focus\(/);
  assert.match(read('sw.js'), /'\.\/js\/excluir-conta\.js'/);
});

test('privacidade: o app e a página contam a mesma coisa sobre quem consegue ver as horas', () => {
  for (const f of ['app.html', 'index.html']) {
    const texto = read(f).replace(/\s+/g, ' ');
    assert.match(texto, /As horas e as observações não aparecem para ela no dia a dia, mas ela consegue abrir, porque também cuida do servidor onde tudo fica guardado\./, f);
    assert.doesNotMatch(texto, /sem abrir lançamentos/, f);
  }
});
