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
  const lista = sw.match(/const APP_SHELL_ASSETS = \[([\s\S]*?)\n\];/)[1];
  const guardados = new Set([...lista.matchAll(/'([^']+)'/g)].map((m) => m[1]));
  const semVersao = new Set([...guardados].map((f) => f.split('?')[0]));
  for (const f of fs.readdirSync(new URL('js/', raiz))) {
    assert.ok(semVersao.has(`./js/${f}`), `falta ./js/${f} em sw.js`);
    // Quem importa outro arquivo do app pede o mesmo endereço que está guardado
    if (f === 'manuais.js') continue; // só na página de manuais, que vem sempre da internet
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
  const arquivos = new Set([...html.matchAll(/\.\/assets\/shots\/[a-z0-9-]+\.webp/g)].map((m) => m[0]));
  assert.ok(arquivos.size >= 8);
  for (const f of arquivos) {
    assert.ok(fs.existsSync(new URL(f, raiz)), f);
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
