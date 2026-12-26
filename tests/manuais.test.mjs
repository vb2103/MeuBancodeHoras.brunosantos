// Manuais: passos, telas, vídeos, alvos, links internos e versão da publicação.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { calcularSeta } from '../js/guia.js';

const raiz = new URL('../', import.meta.url);
const pasta = new URL('manuais/', raiz);
const ler = (f) => fs.readFileSync(new URL(f, raiz), 'utf8');
const html = ler('manuais/index.html');
const inicial = ler('index.html');
const sw = ler('sw.js');

const GRUPOS = {
  'Começar': ['comecar', 'aviso'],
  'Dia a dia': ['hora-extra', 'ponto', 'folga', 'feriado', 'vencimento', 'simular', 'rh']
};
const IDS = Object.values(GRUPOS).flat();
const TELAS = { cel: { pasta: '', medida: [780, 1688] }, pc: { pasta: 'pc/', medida: [1600, 1000] } };

const secoes = html.split(/(?=<section id=")/).slice(1)
  .filter((s) => s.includes('mn-guia'))
  .map((s) => ({ id: s.match(/id="([^"]+)"/)[1], html: s }));
// Cada guia tem duas versões: a do celular e a do computador
const guias = secoes.flatMap(({ id, html: s }) => s.split(/(?=<div class="mn-guia)/).slice(1).map((g) => {
  const tela = g.match(/^<div class="mn-guia[^>]*data-tela="(cel|pc)"/)[1];
  return { id, tela, nome: `${id} (${tela})`, html: g };
}));

// Largura e altura gravadas no arquivo WebP (com perda, sem perda ou estendido)
function medidaWebp(url) {
  const b = fs.readFileSync(url);
  assert.equal(b.toString('latin1', 0, 4) + b.toString('latin1', 8, 12), 'RIFFWEBP', url.pathname);
  const tipo = b.toString('latin1', 12, 16);
  if (tipo === 'VP8X') return [b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1];
  if (tipo === 'VP8L') { const v = b.readUInt32LE(21); return [(v & 0x3fff) + 1, ((v >> 14) & 0x3fff) + 1]; }
  return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
}

const listar = (trecho, regra) => Object.fromEntries(trecho.split(/<h[23]>/).slice(1)
  .map((g) => [g.slice(0, g.indexOf('<')), [...g.matchAll(regra)].map((m) => m[1])]));

test('os nove guias aparecem na mesma ordem e nos mesmos grupos na página, no índice e na inicial', () => {
  assert.deepEqual(secoes.map((g) => g.id), IDS);
  assert.deepEqual(listar(html.match(/<nav class="mn-indice"[\s\S]*?<\/nav>/)[0], /href="#([^"]+)"/g), GRUPOS);
  assert.deepEqual(listar(inicial.match(/<nav class="vt-lista"[\s\S]*?<\/nav>/)[0], /href="\.\/manuais\/#([^"]+)"/g), GRUPOS);
});

test('todo guia tem a versão do celular e a do computador (ou avisa que é só do celular)', () => {
  for (const { id, html: s } of secoes) {
    const telas = guias.filter((g) => g.id === id).map((g) => g.tela);
    if (s.includes('mn-ambos')) {
      assert.deepEqual(telas, ['cel'], id);
      assert.match(s, /class="mn-so-cel">[^<]{20,}</, `${id}: falta dizer que é do celular`);
    } else assert.deepEqual(telas, ['cel', 'pc'], id);
    for (const g of guias.filter((x) => x.id === id)) {
      assert.match(g.html, /data-titulo="[^"]{5,}" data-frase="[^"]{10,}"/, `${g.nome}: a vitrine precisa do título e da frase`);
    }
    assert.equal((s.match(/class="mn-troca"/g) || []).length, 1, `${id}: falta a troca`);
  }
  for (const pagina of [html, inicial]) {
    assert.match(pagina, /class="mn-troca" role="group" aria-label="[^"]+">\s*<button type="button" data-ir="cel"[\s\S]*?<button type="button" data-ir="pc"/);
  }
});

test('no computador se clica e no celular se toca', () => {
  for (const { nome, tela, html: g } of guias) {
    const textos = [...g.matchAll(/class="mn-texto">([^<]+)</g)].map((m) => m[1]).join(' ');
    assert.doesNotMatch(textos, tela === 'pc' ? /\b[Tt]oque\b/ : /\b[Cc]lique\b/, nome);
  }
});

test('cada guia tem passos com texto e telas existentes no tamanho certo', () => {
  for (const { nome, tela, html: g } of guias) {
    const { pasta: sub, medida } = TELAS[tela];
    const passos = g.match(/<ol class="mn-passos">([\s\S]*?)<\/ol>/)[1].split('<li>').slice(1);
    assert.ok(passos.length >= 1, `${nome}: sem passos`);
    assert.ok(passos.some((p) => p.includes('<img')), `${nome} sem tela`);
    for (const p of passos) {
      assert.ok(p.match(/class="mn-texto">([^<]+)</)?.[1].trim().length > 3, `${nome}: passo sem texto`);
      if (!p.includes('<img')) continue;
      const img = p.match(new RegExp(`<img src="\\./(img/${sub}[a-z0-9-]+\\.webp)" width="${medida[0]}" height="${medida[1]}" loading="lazy"[^>]* alt="([^"]+)"`));
      assert.ok(img, `${nome}: tela na pasta errada, sem medida, sem alt ou sem carregamento tardio`);
      assert.deepEqual(medidaWebp(new URL(img[1], pasta)), medida, img[1]);
    }
  }
});

test('alvos ficam dentro da tela', () => {
  for (const { nome: id, html: g } of guias) {
    const alvos = [...g.matchAll(/class="mn-quadro"(?: data-seta="(?:cima|baixo|esquerda|direita)")?(?: data-foco="[\d.]+ [\d.]+")? style="--x:([\d.-]+)%;--y:([\d.-]+)%;--w:([\d.-]+)%;--h:([\d.-]+)%"/g)];
    assert.equal(alvos.length, (g.match(/--x:/g) || []).length, id);
    assert.ok(alvos.length >= 1, `${id} não aponta nada`);
    for (const [, ...v] of alvos) {
      const [x, y, w, h] = v.map(Number);
      for (const n of [x, y, w, h]) assert.ok(n >= 0 && n <= 100, `${id}: ${v}`);
      assert.ok(w > 0 && h > 0, `${id}: alvo sem tamanho`);
      assert.ok(x - w / 2 >= -1 && x + w / 2 <= 101 && y - h / 2 >= -1 && y + h / 2 <= 101, `${id}: alvo sai da tela (${v})`);
    }
  }
});

test('a seta não cobre o alvo nem sai da tela', () => {
  const conferir = (r, nome, [L, A]) => ['', 'cima', 'baixo', 'esquerda', 'direita'].forEach((lado) => {
    const s = calcularSeta(r, L, A, lado);
    if (!s) return;
    const pontos = [s.ponta, ...s.asas.map(([x, y]) => ({ x, y }))];
    for (const p of pontos) assert.ok(!(p.x > r.x0 && p.x < r.x1 && p.y > r.y0 && p.y < r.y1), `${nome}: cobre o alvo`);
    const perto = { x: Math.min(Math.max(s.base.x, r.x0), r.x1), y: Math.min(Math.max(s.base.y, r.y0), r.y1) };
    assert.ok(Math.hypot(perto.x - s.base.x, perto.y - s.base.y) >= 15, `${nome}: número sobre o alvo`);
    for (const p of [s.base, ...pontos]) assert.ok(p.x >= 0 && p.x <= L && p.y >= 0 && p.y <= A, `${nome}: seta fora da tela`);
  });
  const medidas = { cel: [270, 584], pc: [792, 495] };
  for (const { nome: id, tela, html: g } of guias) {
    const [L, A] = medidas[tela];
    for (const [, x, y, w, h] of g.matchAll(/--x:([\d.]+)%;--y:([\d.]+)%;--w:([\d.]+)%;--h:([\d.]+)%/g)) {
      conferir({ x0: (x - w / 2) * L / 100, x1: (+x + w / 2) * L / 100, y0: (y - h / 2) * A / 100, y1: (+y + h / 2) * A / 100 }, id, medidas[tela]);
    }
  }
  const [L, A] = medidas.cel;
  for (const [x, y] of [[10, 10], [260, 10], [10, 570], [260, 570], [135, 290]]) {
    conferir({ x0: Math.max(0, x - 20), x1: Math.min(L, x + 20), y0: Math.max(0, y - 20), y1: Math.min(A, y + 20) }, `${x},${y}`, medidas.cel);
  }
});

test('cada guia tem vídeo e capa, que só baixa e toca quando a pessoa pede', () => {
  assert.doesNotMatch(html + inicial, /<video|autoplay/, 'o vídeo é criado no toque');
  const temPc = fs.existsSync(new URL('video/pc/', pasta));
  for (const { id, tela, nome, html: g } of guias) {
    if (tela === 'pc' && !temPc) { assert.ok(!g.includes('mn-capa'), `${nome}: capa sem vídeo`); continue; }
    const arq = `video/${TELAS[tela].pasta}${id}`;
    const capa = g.match(/<a class="mn-capa"[^>]*>/)?.[0];
    assert.ok(capa, `${nome} sem vídeo`);
    assert.ok(capa.includes(`href="./${arq}.mp4"`) && /data-duracao="\d+"/.test(capa) && /aria-label="[^"]+"/.test(capa), nome);
    assert.ok(new RegExp(`<img src="\\./${arq}\\.webp"[^>]*loading="lazy"`).test(g), `${nome}: capa`);
    for (const f of [`${arq}.webp`, `${arq}.mp4`]) {
      assert.ok(fs.statSync(new URL(f, pasta), { throwIfNoEntry: false })?.size > 1000, `falta manuais/${f}`);
    }
    // O texto acompanha o arquivo: só fala em narração quando há som, e vídeo com voz precisa de legenda
    const comSom = fs.readFileSync(new URL(`${arq}.mp4`, pasta)).includes('mp4a');
    assert.equal(/com narração e música/.test(g), comSom, `${nome}: o texto não combina com o som do vídeo`);
    if (comSom) assert.ok(capa.includes(`data-legenda="./${arq}.vtt"`) && fs.existsSync(new URL(`${arq}.vtt`, pasta)), `${nome}: falta a legenda`);
  }
});

test('a inicial não baixa nada dos manuais ao abrir e continua útil sem JavaScript', () => {
  const vitrine = inicial.match(/<section id="manuais"[\s\S]*?<\/section>/)[0];
  assert.doesNotMatch(inicial, /<script[^>]*src="[^"]*(?:vitrine|guia|manuais)\.js/);
  assert.ok(inicial.includes("arquivo.src = './js/vitrine.js'"));
  const imagens = vitrine.match(/<img[^>]*>/g);
  assert.equal(imagens.length, 2, 'só a primeira tela de cada versão');
  for (const img of imagens) assert.match(img, /loading="lazy"[^>]*alt="[^"]{20,}"/);
  const cabeca = inicial.slice(0, inicial.indexOf('</head>'));
  assert.ok(!cabeca.includes('manuais.css'), 'o estilo da vitrine não segura o começo da página');
  const aberto = vitrine.match(/data-guia="([^"]+)"/)[1];
  assert.ok(IDS.includes(aberto));
});

test('links e arquivos internos existem', () => {
  const ids = { 'manuais/index.html': html, 'index.html': inicial, 'app.html': ler('app.html') };
  const conferir = (pagina, texto) => {
    const base = new URL(pagina, raiz);
    for (const [, ref] of texto.matchAll(/\s(?:href|src|poster)="([^"]+)"/g)) {
      if (/^(https?:|mailto:|data:)/.test(ref)) continue;
      const url = new URL(ref, base);
      const alvo = new URL(url.pathname + (url.pathname.endsWith('/') ? 'index.html' : ''), base);
      assert.ok(fs.existsSync(alvo), `${pagina}: ${ref} não existe`);
      const nome = alvo.href.slice(raiz.href.length);
      if (url.hash && ids[nome]) assert.ok(ids[nome].includes(`id="${url.hash.slice(1)}"`), `${pagina}: ${ref} sem destino`);
    }
  };
  conferir('manuais/index.html', html);
  conferir('index.html', inicial);
  const url = 'https://vb2103.github.io/MeuBancodeHoras.brunosantos/manuais/';
  assert.ok(html.includes(`<link rel="canonical" href="${url}" />`));
  assert.ok(ler('sitemap.xml').includes(`<loc>${url}</loc>`));
});

test('CSP da página de manuais confere com os scripts embutidos', () => {
  const limpo = html.replace(/<!--[\s\S]*?-->/g, '');
  const csp = limpo.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  const scripts = csp.split(';').map((d) => d.trim()).find((d) => d.startsWith('script-src'));
  assert.doesNotMatch(scripts, /unsafe|\*/);
  assert.match(csp, /media-src 'self'/);
  assert.ok(limpo.indexOf('Content-Security-Policy') < limpo.indexOf('<script'));
  for (const [, corpo] of limpo.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
    const hash = `'sha256-${createHash('sha256').update(corpo.replace(/\r\n/g, '\n')).digest('base64')}'`;
    assert.ok(scripts.includes(hash), `script embutido mudou; no script-src da CSP use ${hash}`);
  }
  assert.doesNotMatch(limpo, /<[a-z][^>]*\son[a-z]+\s*=\s*["']/i);
});

test('versão igual nos três lugares e telas dos guias fora da cópia do app', () => {
  const versao = sw.match(/const APP_VERSION = '([^']+)'/)[1];
  assert.equal(ler('js/config.js').match(/APP_VERSION = '([^']+)'/)[1], versao);
  assert.equal(ler('app.html').match(/data-version="([^"]+)"/)[1], versao);
  assert.ok(ler('app.html').includes(`SaldoHoras v${versao} `));
  const listas = [...sw.matchAll(/const (?:APP_SHELL|OPTIONAL)_ASSETS = \[([\s\S]*?)\n\];/g)].map((m) => m[1]).join('');
  assert.ok(!listas.includes('./manuais/'), 'telas e vídeos dos guias não vão para todos os aparelhos');
  const refs = (h) => [...h.matchAll(/assets\/(landing|manuais)\.css\?v=\d+/g)].map((m) => m[0]);
  assert.deepEqual(refs(html), refs(inicial), 'as duas páginas usam a mesma versão dos estilos');
  // guia.js é pedido com a versão dos estilos, para não misturar arquivos de publicações diferentes
  const v = html.match(/manuais\.css\?v=(\d+)/)[1];
  assert.ok(html.includes(`js/manuais.js?v=${v}"`));
  for (const f of ['js/manuais.js', 'js/vitrine.js']) assert.ok(ler(f).includes(`from './guia.js?v=${v}'`), f);
  assert.ok(listas.includes(`'./js/guia.js?v=${v}'`), 'a cópia instalada guarda o endereço exato que a vitrine pede');
});

test('sw.js é código válido e não ficou com marcas de junção', () => {
  const source = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  assert.doesNotThrow(() => new Function(source));
  assert.doesNotMatch(source, /^(<{7}|={7}|>{7})/m);
});

test('sw.js: troca de versão na hora só quando não há app nem painel aberto', () => {
  const source = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  assert.match(source, /some\(\(page\) => !isSitePage\(page\.url\)\)\) await self\.skipWaiting\(\)/);
  assert.match(source, /if \(old\.length\) void refreshHomePages\(\)/);
});
