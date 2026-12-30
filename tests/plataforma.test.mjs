// Publicação: bibliotecas locais, lista de arquivos do Service Worker e referências das páginas.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { PINNED_VENDORS } from '../js/vendor-loader.js';

const raiz = new URL('../', import.meta.url);
const ler = (f) => fs.readFileSync(new URL(f, raiz), 'utf8');
const bytes = (f) => fs.readFileSync(new URL(f, raiz));
const sw = ler('sw.js');
const versao = sw.match(/const APP_VERSION = '([^']+)'/)[1];
// Endereços com a versão já no lugar, como o navegador lê
const swLido = sw.replaceAll('${APP_VERSION}', versao).replace(/`(\.\/[^`]+)`/g, "'$1'");
const paginas = { 'app.html': ler('app.html'), 'index.html': ler('index.html') };

test('bibliotecas guardadas no site conferem com o hash e não dependem de CDN', () => {
  for (const { url, integrity } of Object.values(PINNED_VENDORS)) {
    assert.match(url, /^\.\/vendor\//);
    assert.equal(`sha384-${createHash('sha384').update(bytes(url)).digest('base64')}`, integrity, url);
    assert.ok(sw.includes(`'${url}'`), `sw.js precisa guardar ${url}`);
  }
  for (const [nome, html] of Object.entries(paginas)) {
    const externos = [...html.matchAll(/<script[^>]*\ssrc="(https?:[^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(externos, [], `${nome} não deve carregar script de outro servidor`);
    for (const m of html.matchAll(/<script[^>]*\ssrc="(\.\/vendor\/[^"]+)"[^>]*\sintegrity="([^"]+)"/g)) {
      const lib = Object.values(PINNED_VENDORS).find((v) => v.url === m[1]);
      assert.equal(lib?.integrity, m[2], `${nome}: ${m[1]}`);
    }
  }
  assert.ok(fs.existsSync(new URL('.nojekyll', raiz)), 'sem .nojekyll o GitHub Pages não publica vendor/');
});

test('sw.js guarda todos os arquivos de que o app precisa', () => {
  const lista = swLido.match(/const APP_SHELL_ASSETS = \[([\s\S]*?)\n\];/)[1];
  const guardados = new Set([...lista.matchAll(/'([^']+)'/g)].map((m) => m[1]));
  const semVersao = new Set([...guardados].map((f) => f.split('?')[0]));
  for (const f of fs.readdirSync(new URL('js/', raiz))) {
    assert.ok(semVersao.has(`./js/${f}`), `falta ./js/${f} em sw.js`);
    // Quem importa outro arquivo do app pede o mesmo endereço que está guardado
    const codigo = fs.readFileSync(new URL(`js/${f}`, raiz), 'utf8');
    for (const [, ref] of codigo.matchAll(/(?:from|import)\s*\(?\s*'(\.\/[^']+\.js[^']*)'/g)) {
      assert.ok(guardados.has(`./js/${ref.slice(2)}`), `js/${f} usa ${ref}, que não está em sw.js`);
    }
  }
  for (const [nome, html] of Object.entries(paginas)) {
    const refs = [...html.matchAll(/<(?:script|link)[^>]*\s(?:src|href)="(\.\/(?:js|vendor|assets)\/[^"]+\.(?:js|css)(?:\?[^"]*)?)"/g)];
    for (const [, ref] of refs) assert.ok(guardados.has(ref), `${nome} usa ${ref}, que não está em sw.js`);
  }
  for (const f of guardados) {
    if (f !== './') assert.ok(fs.existsSync(new URL(f.split('?')[0], raiz)), `${f} não existe`);
  }
});

test('main.js tem endereço próprio por versão, para o iPhone não juntar o antigo com arquivos novos', () => {
  assert.ok(swLido.includes(`'./js/main.js?v=${versao}'`), 'a cópia instalada guarda o endereço que inicio.js pede');
  assert.ok(ler('js/inicio.js').includes('import(`./main.js?v=${APP_VERSION}`)'));
  for (const f of fs.readdirSync(new URL('js/', raiz))) {
    assert.doesNotMatch(ler(`js/${f}`), /(?:from|import)\s*\(?\s*['"]\.\/main\.js['"]/, `js/${f} não pode pedir main.js sem a versão`);
  }
  // Carregar código antes da hora prende o arquivo na memória do Safari, e a versão seguinte recebe o antigo
  for (const [nome, html] of Object.entries(paginas)) {
    assert.doesNotMatch(html, /<link[^>]*rel="(?:modulepreload|preload)"[^>]*\.js/, nome);
  }
});

// Roda o sw.js com rede e cópia de mentira
async function instalar(trocar = {}) {
  const guardado = new Map();
  const cache = { put: async (k, r) => guardado.set(k, r) };
  const ouvintes = {};
  const self = { addEventListener: (nome, f) => { ouvintes[nome] = f; }, clients: { matchAll: async () => [] }, skipWaiting: async () => {}, location: 'https://x.test/app/sw.js' };
  const rede = async ({ url }) => {
    const arquivo = url === './' ? 'index.html' : url.slice(2).split('?')[0];
    const corpo = trocar[arquivo] ? trocar[arquivo](ler(arquivo)) : bytes(arquivo);
    return new Response(corpo, { headers: { 'Cache-Control': 'max-age=600', 'Content-Type': 'text/plain' } });
  };
  new Function('self', 'caches', 'fetch', 'Request', sw)(self, { open: async () => cache, keys: async () => [] }, rede, class { constructor(url) { this.url = url; } });
  let fim;
  ouvintes.install({ waitUntil: (p) => { fim = p; } });
  await fim;
  return guardado;
}

test('instalação guarda a versão inteira e manda o navegador sempre perguntar à cópia', async () => {
  const guardado = await instalar();
  assert.ok(guardado.has(`./js/main.js?v=${versao}`) && guardado.has('./js/modals.js') && guardado.has('./app.html'));
  for (const [k, r] of guardado) assert.equal(r.headers.get('Cache-Control'), 'no-cache', k);
  assert.equal(guardado.get('./app.html').headers.get('Content-Type'), 'text/plain', 'os outros cabeçalhos continuam');
});

test('instalação para se a rede ainda entregar página ou configuração de outra versão', async () => {
  const antiga = (t) => t.replaceAll(versao, '0.0.1');
  await assert.rejects(instalar({ 'js/config.js': antiga }), /config\.js ainda é de outra versão/);
  await assert.rejects(instalar({ 'app.html': antiga }), /app\.html ainda é de outra versão/);
});

test('sw.js não troca arquivo a arquivo a versão instalada', () => {
  const servir = sw.slice(sw.indexOf('async function serveFromVersion'));
  assert.doesNotMatch(servir, /cache\.put/);
  assert.match(sw, /await Promise\.all\(\s*APP_SHELL_ASSETS\.map/);
});

test('CSP presente, sem unsafe-inline em script e com o hash de cada script embutido', () => {
  for (const [nome, html] of Object.entries(paginas)) {
    const csp = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1];
    assert.ok(csp, `${nome} sem CSP`);
    const semComentarios = html.replace(/<!--[\s\S]*?-->/g, '');
    assert.ok(semComentarios.indexOf('Content-Security-Policy') < semComentarios.indexOf('<script'), `${nome}: CSP deve vir antes dos scripts`);
    const scriptSrc = csp.split(';').map((d) => d.trim()).find((d) => d.startsWith('script-src'));
    assert.doesNotMatch(scriptSrc, /unsafe|\*/);
    for (const [, corpo] of semComentarios.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
      const hash = `'sha256-${createHash('sha256').update(corpo.replace(/\r\n/g, '\n')).digest('base64')}'`;
      assert.ok(scriptSrc.includes(hash), `${nome}: script embutido mudou; no script-src da CSP use ${hash}`);
    }
    assert.doesNotMatch(semComentarios, /<[a-z][^>]*\son[a-z]+\s*=\s*["']/i, `${nome}: evento embutido (onclick=...) é bloqueado pela CSP`);
  }
});

test('páginas usam fontes do próprio site e a inicial não carrega a biblioteca de login', () => {
  const css = ler('vendor/fonts/fonts.css');
  for (const [, caminho] of css.matchAll(/url\('\.\/([^']+)'\)/g)) {
    assert.ok(sw.includes(`'./vendor/fonts/${caminho}'`), `sw.js precisa guardar ${caminho}`);
    assert.ok(fs.existsSync(new URL(`vendor/fonts/${caminho}`, raiz)), caminho);
  }
  for (const [nome, html] of Object.entries(paginas)) {
    assert.doesNotMatch(html, /fonts\.(googleapis|gstatic)/, nome);
  }
  assert.doesNotMatch(paginas['index.html'], /supabase\.js|window\.supabase/);
});

test('página inicial informa o endereço oficial e há sitemap com ele', () => {
  const url = 'https://vb2103.github.io/MeuBancodeHoras.brunosantos/';
  assert.ok(paginas['index.html'].includes(`<link rel="canonical" href="${url}" />`));
  assert.ok(ler('sitemap.xml').includes(`<loc>${url}</loc>`));
});

test('capturas do app: existem, têm texto alternativo e não impedem a instalação', () => {
  const html = paginas['index.html'];
  const opcionais = sw.match(/const OPTIONAL_ASSETS = \[([\s\S]*?)\n\];/)[1];
  const essenciais = sw.match(/const APP_SHELL_ASSETS = \[([\s\S]*?)\n\];/)[1];
  const arquivos = new Set([...html.matchAll(/\.\/assets\/shots\/[a-z0-9-]+\.webp(?:\?v=\d+)?/g)].map((m) => m[0]));
  assert.ok(arquivos.size >= 8);
  for (const f of arquivos) {
    assert.ok(fs.existsSync(new URL(f.split('?')[0], raiz)), f);
    assert.ok(opcionais.includes(`'${f}'`), `${f} deve ser opcional no sw.js`);
    assert.ok(!essenciais.includes(f), f);
  }
  for (const [img] of html.matchAll(/<img[^>]*assets\/shots\/[^>]*>/g)) assert.match(img, /alt="[^"]{20,}"/);
});

test('painel: só entra na conta de administrador e não vai para todos os aparelhos', () => {
  const main = ler('js/main.js');
  assert.ok(!sw.includes('painel/'), 'painel/ não entra na lista do sw.js');
  assert.match(main, /import\(`\.\.\/painel\/painel\.js\?v=\$\{APP_VERSION\}`\)/);
  assert.ok(!ler('app.html').includes('openAdminPanelBtn'), 'o item do menu só existe depois da resposta do banco');
  const sql = ler('supabase/migrations/008_painel_admin.sql');
  for (const f of ['usuarios', 'resumo', 'sugestoes', 'resolver']) {
    const corpo = sql.split(`FUNCTION public.bh_painel_${f}(`)[1].split('$$;')[0];
    assert.match(corpo, /PERFORM bh_private\.exigir_admin\(\);/, `bh_painel_${f} confere o administrador`);
  }
});

test('registro de erros não leva o texto da pessoa', async () => {
  const { describeError, describePlace } = await import('../js/usage.js');
  assert.equal(describeError(`Unexpected token 'x', "folga da Ana" is not valid JSON`), `Unexpected token 'x', "…" is not valid JSON`);
  assert.equal(describeError("não achou 'folga da Ana' de ana@x.com"), "não achou '…' de [e-mail]");
  assert.equal(describePlace('at f (https://site/pasta/js/main.js?v=1:77:3)'), 'main.js:77');
  assert.equal(describePlace('sem arquivo'), '');
});

test('todo ícone usado no app está no arquivo de ícones', () => {
  const janela = {};
  new Function('window', `${ler('vendor/lucide/1.81.0/lucide-app.js')}\nwindow.lucide = lucide;`)(janela);
  const { icons } = janela.lucide;
  const fontes = ['app.html', 'painel/painel.js', ...fs.readdirSync(new URL('js/', raiz)).map((f) => `js/${f}`)].map(ler).join('\n');
  const usados = new Set([...fontes.matchAll(/data-lucide=\\?["']([a-z0-9-]+)/g)].map((m) => m[1]).concat('filter', 'alert-triangle'));
  const faltam = [...usados].filter((n) => !icons[n.split('-').map((p) => p[0].toUpperCase() + p.slice(1)).join('')]);
  assert.deepEqual(faltam, []);
});
