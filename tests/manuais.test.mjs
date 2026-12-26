// Manuais: passos, telas, vídeos, alvos, links internos e versão da publicação.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { calcularSeta } from '../js/manuais.js';

const raiz = new URL('../', import.meta.url);
const pasta = new URL('manuais/', raiz);
const ler = (f) => fs.readFileSync(new URL(f, raiz), 'utf8');
const html = ler('manuais/index.html');
const inicial = ler('index.html');
const sw = ler('sw.js');

const IDS = ['comecar', 'hora-extra', 'ponto', 'folga', 'feriado', 'vencimento', 'aviso', 'simular', 'rh'];
const guias = html.split(/(?=<section id=")/).slice(1)
  .filter((s) => s.includes('mn-guia'))
  .map((s) => ({ id: s.match(/id="([^"]+)"/)[1], html: s }));

// Largura e altura gravadas no arquivo WebP (com perda, sem perda ou estendido)
function medidaWebp(url) {
  const b = fs.readFileSync(url);
  assert.equal(b.toString('latin1', 0, 4) + b.toString('latin1', 8, 12), 'RIFFWEBP', url.pathname);
  const tipo = b.toString('latin1', 12, 16);
  if (tipo === 'VP8X') return [b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1];
  if (tipo === 'VP8L') { const v = b.readUInt32LE(21); return [(v & 0x3fff) + 1, ((v >> 14) & 0x3fff) + 1]; }
  return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
}

test('os nove guias aparecem na ordem combinada, no índice e na página inicial', () => {
  assert.deepEqual(guias.map((g) => g.id), IDS);
  assert.deepEqual([...html.match(/<ol class="mn-indice">([\s\S]*?)<\/ol>/)[1].matchAll(/href="#([^"]+)"/g)].map((m) => m[1]), IDS);
  assert.deepEqual([...inicial.matchAll(/href="\.\/manuais\/#([^"]+)"/g)].map((m) => m[1]), IDS);
});

test('cada guia tem de 1 a 6 passos com texto e telas existentes de 780 por 1688', () => {
  for (const { id, html: g } of guias) {
    const passos = g.match(/<ol class="mn-passos">([\s\S]*?)<\/ol>/)[1].split('<li>').slice(1);
    assert.ok(passos.length >= 1 && passos.length <= 6, `${id}: ${passos.length} passos`);
    assert.ok(passos.some((p) => p.includes('<img')), `${id} sem tela`);
    for (const p of passos) {
      assert.ok(p.match(/class="mn-texto">([^<]+)</)?.[1].trim().length > 3, `${id}: passo sem texto`);
      const img = p.match(/<img src="\.\/(img\/[^"]+)" width="780" height="1688" loading="lazy"[^>]* alt="([^"]+)"/);
      if (!p.includes('<img')) continue;
      assert.ok(img, `${id}: tela sem medida, sem alt ou sem carregamento tardio`);
      assert.deepEqual(medidaWebp(new URL(img[1], pasta)), [780, 1688], img[1]);
    }
  }
});

test('alvos ficam dentro da tela', () => {
  for (const { id, html: g } of guias) {
    const alvos = [...g.matchAll(/class="mn-quadro"(?: data-seta="(?:cima|baixo|esquerda|direita)")? style="--x:([\d.-]+)%;--y:([\d.-]+)%;--w:([\d.-]+)%;--h:([\d.-]+)%"/g)];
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
  const L = 270;
  const A = 584;
  const conferir = (r, nome) => ['', 'cima', 'baixo', 'esquerda', 'direita'].forEach((lado) => {
    const s = calcularSeta(r, L, A, lado);
    if (!s) return;
    const pontos = [s.ponta, ...s.asas.map(([x, y]) => ({ x, y }))];
    for (const p of pontos) assert.ok(!(p.x > r.x0 && p.x < r.x1 && p.y > r.y0 && p.y < r.y1), `${nome}: cobre o alvo`);
    const perto = { x: Math.min(Math.max(s.base.x, r.x0), r.x1), y: Math.min(Math.max(s.base.y, r.y0), r.y1) };
    assert.ok(Math.hypot(perto.x - s.base.x, perto.y - s.base.y) >= 15, `${nome}: número sobre o alvo`);
    for (const p of [s.base, ...pontos]) assert.ok(p.x >= 0 && p.x <= L && p.y >= 0 && p.y <= A, `${nome}: seta fora da tela`);
  });
  for (const { id, html: g } of guias) {
    for (const [, x, y, w, h] of g.matchAll(/--x:([\d.]+)%;--y:([\d.]+)%;--w:([\d.]+)%;--h:([\d.]+)%/g)) {
      conferir({ x0: (x - w / 2) * L / 100, x1: (+x + w / 2) * L / 100, y0: (y - h / 2) * A / 100, y1: (+y + h / 2) * A / 100 }, id);
    }
  }
  for (const [x, y] of [[10, 10], [260, 10], [10, 570], [260, 570], [135, 290]]) {
    conferir({ x0: Math.max(0, x - 20), x1: Math.min(L, x + 20), y0: Math.max(0, y - 20), y1: Math.min(A, y + 20) }, `${x},${y}`);
  }
});

test('cada guia tem vídeo e capa, sem tocar sozinho nem baixar antes da hora', () => {
  for (const { id, html: g } of guias) {
    const video = g.match(/<video [^>]*>/)?.[0];
    assert.ok(video, `${id} sem vídeo`);
    for (const a of ['controls', 'playsinline', 'preload="none"', `poster="./video/${id}.webp"`]) assert.ok(video.includes(a), `${id}: ${a}`);
    assert.doesNotMatch(video, /autoplay/);
    assert.ok(g.includes(`src="./video/${id}.mp4"`), id);
    for (const f of [`video/${id}.webp`, `video/${id}.mp4`]) {
      assert.ok(fs.statSync(new URL(f, pasta), { throwIfNoEntry: false })?.size > 1000, `falta manuais/${f}`);
    }
  }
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
