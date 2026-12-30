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
  'Dia a dia': ['hora-extra', 'ponto', 'folga', 'feriado', 'vencimento', 'simular', 'rh'],
  'De vez em quando': ['regra', 'copia', 'ciclo', 'ordem', 'dados']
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

test('os 14 guias aparecem na mesma ordem e nos mesmos grupos na página, no índice e na caixa de escolha', () => {
  assert.deepEqual(secoes.map((g) => g.id), IDS);
  assert.deepEqual(listar(html.match(/<nav class="mn-indice"[\s\S]*?<\/nav>/)[0], /href="#([^"]+)"/g), GRUPOS);
  const escolha = html.match(/<select id="qual">[\s\S]*?<\/select>/)[0];
  assert.deepEqual(Object.fromEntries(escolha.split('<optgroup label="').slice(1)
    .map((g) => [g.slice(0, g.indexOf('"')), [...g.matchAll(/<option value="([^"]+)"/g)].map((m) => m[1])])), GRUPOS);
  // O nome na caixa é o título do guia, em cada versão
  for (const { id, tela, html: g } of guias) {
    const titulo = g.match(/data-titulo="([^"]+)"/)[1];
    assert.ok(escolha.match(new RegExp(`<option value="${id}"[^>]*>`))[0].includes(`data-${tela}="${titulo}"`), `${id} (${tela})`);
  }
  // Os guias que a inicial indica: três na lista e o do aviso, na dúvida sobre o prazo
  const daInicial = [...inicial.matchAll(/href="\.\/manuais\/#([^"]+)"/g)].map((m) => m[1]);
  // Sem o vídeo de hora extra, a inicial indica o guia dela na lista
  assert.deepEqual(daInicial, inicial.includes('class="moldura video') ? ['comecar', 'folga', 'rh', 'aviso'] : ['comecar', 'hora-extra', 'folga', 'rh', 'aviso']);
  assert.ok(inicial.includes('<a href="./manuais/">Ver todos os guias</a>'));
});

test('todo guia tem a versão do celular e a do computador', () => {
  for (const { id } of secoes) {
    assert.deepEqual(guias.filter((g) => g.id === id).map((g) => g.tela), ['cel', 'pc'], id);
    for (const g of guias.filter((x) => x.id === id)) {
      assert.match(g.html, /data-titulo="[^"]{5,}" data-frase="[^"]{10,}"/, `${g.nome}: falta o título ou a frase`);
    }
  }
  assert.equal((html.match(/class="mn-troca"/g) || []).length, 1, 'uma troca só, que vale para todos os guias');
  assert.match(html, /class="mn-troca" role="group" aria-label="[^"]+">\s*<button type="button" data-ir="cel"[\s\S]*?<button type="button" data-ir="pc"/);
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
      const img = p.match(new RegExp(`<img src="\\./(img/${sub}[a-z0-9-]+\\.webp)(?:\\?v=\\d+)?" width="${medida[0]}" height="${medida[1]}" loading="lazy"[^>]* alt="([^"]+)"`));
      assert.ok(img, `${nome}: tela na pasta errada, sem medida, sem alt ou sem carregamento tardio`);
      assert.deepEqual(medidaWebp(new URL(img[1], pasta)), medida, img[1]);
    }
  }
});

test('alvos ficam dentro da tela', () => {
  for (const { nome: id, html: g } of guias) {
    const alvos = [...g.matchAll(/class="mn-quadro"(?: data-seta="(?:cima|baixo|esquerda|direita)")?(?: data-foco="[\d.]+ [\d.]+(?: \d+)?")? style="--x:([\d.-]+)%;--y:([\d.-]+)%;--w:([\d.-]+)%;--h:([\d.-]+)%"/g)];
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

test('passo sem alvo diz que parte da tela mostrar', () => {
  // Sem data-foco a imagem não sabe para onde deslizar e esconde o que a frase explica
  for (const { nome, html: g } of guias) {
    const quadros = [...g.matchAll(/<span class="mn-quadro"([^>]*)>/g)].map((m) => m[1]);
    quadros.forEach((q, i) => {
      const foco = q.match(/data-foco="([^"]*)"/)?.[1];
      if (!q.includes('--x:')) assert.ok(foco, `${nome}, passo ${i + 1}: falta data-foco`);
      if (foco === undefined) return;
      const [x, y, largura] = foco.split(' ').map(Number);
      assert.ok(x >= 0 && x <= 100 && y >= 0 && y <= 100, `${nome}, passo ${i + 1}: ${foco}`);
      assert.ok(largura === undefined || (largura >= 600 && largura <= 1000), `${nome}, passo ${i + 1}: largura ${largura}`);
    });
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

test('o vídeo do guia só baixa e toca quando a pessoa pede, e guia sem vídeo não fala dele', () => {
  assert.doesNotMatch(html + inicial, /<video|autoplay/, 'o vídeo é criado no toque');
  for (const { id, tela, nome, html: g } of guias) {
    const arq = `video/${TELAS[tela].pasta}${id}`;
    const capa = g.match(/<a class="mn-capa"[^>]*>/)?.[0];
    if (!capa) {
      // Guia sem vídeo: nem título, nem botão, nem arquivo esquecido na pasta
      assert.doesNotMatch(g, /mn-video|Em vídeo|Ver o vídeo|narração/, `${nome}: fala de um vídeo que não tem`);
      for (const fim of ['mp4', 'webp', 'vtt']) assert.ok(!fs.existsSync(new URL(`${arq}.${fim}`, pasta)), `${nome}: ${arq}.${fim} sobrou na pasta`);
      continue;
    }
    // Vídeo, capa e legenda mudam juntos: mesmo número nos três
    const v = capa.match(/\.mp4(\?v=\d+)?"/)?.[1] || '';
    assert.ok(capa.includes(`href="./${arq}.mp4${v}"`) && capa.includes(`data-capa="./${arq}.webp${v}"`) && /data-nome="[^"]+"/.test(capa), nome);
    const segundos = capa.match(/data-duracao="(\d+)"/)?.[1];
    assert.ok(segundos && g.includes(`>Ver o vídeo (${segundos} segundos)</a>`), `${nome}: duração`);
    for (const f of [`${arq}.webp`, `${arq}.mp4`]) {
      assert.ok(fs.statSync(new URL(f, pasta), { throwIfNoEntry: false })?.size > 1000, `falta manuais/${f}`);
    }
    // O texto acompanha o arquivo: só fala em narração quando há som, e vídeo com voz precisa de legenda
    const comSom = fs.readFileSync(new URL(`${arq}.mp4`, pasta)).includes('mp4a');
    assert.equal(/com narração e música/.test(g), comSom, `${nome}: o texto não combina com o som do vídeo`);
    if (comSom) assert.ok(capa.includes(`data-legenda="./${arq}.vtt${v}"`) && fs.existsSync(new URL(`${arq}.vtt`, pasta)), `${nome}: falta a legenda`);
  }
});

test('a inicial só mostra a capa do vídeo, sem segurar a página, e funciona sem JavaScript', () => {
  const parte = inicial.match(/<section class="s" id="manuais">[\s\S]*?<\/section>/)[0];
  assert.doesNotMatch(inicial, /<script[^>]*src="[^"]*(?:guia|manuais)\.js/);
  assert.ok(!inicial.includes('manuais.css'), 'o estilo dos guias não segura a inicial');
  const imagens = parte.match(/<img[^>]*>/g) || [];
  // Dúvidas abrem sem JavaScript
  assert.equal((inicial.match(/<div class="duvidas">[\s\S]*<\/section>/)[0].match(/<summary>/g) || []).length >= 6, true);
  if (!parte.includes('class="moldura video')) {
    assert.equal(imagens.length, 0);
    assert.doesNotMatch(parte, /vídeo/i, 'sem vídeo, a inicial não fala dele');
    return;
  }
  assert.equal(imagens.length, 2, 'só a capa de cada versão');
  for (const img of imagens) assert.match(img, /loading="lazy"/);
  // Mesmo arquivo, mesma versão e mesma duração do guia
  for (const [tela, sub] of [['v-cel', ''], ['v-pc', 'pc/']]) {
    const capa = parte.match(new RegExp(`<a class="moldura video ${tela}"[\\s\\S]*?</a>`))[0];
    const guia = guias.find((g) => g.nome === `hora-extra (${sub ? 'pc' : 'cel'})`).html;
    const [, arquivo, segundos] = guia.match(/href="\.\/(video\/[^"]+\.mp4[^"]*)" data-duracao="(\d+)"/);
    assert.ok(capa.includes(`href="./manuais/${arquivo}"`), 'sem JavaScript o link abre o vídeo');
    assert.ok(capa.includes(`data-legenda="./manuais/${arquivo.replace('.mp4', '.vtt')}"`));
    assert.ok(capa.includes(`Ver o vídeo (${segundos} segundos)`));
  }
});

test('alto e rodapé iguais nas três páginas', () => {
  const parte = (pagina, tag) => ler(pagina).match(new RegExp(`<${tag}[ >][\\s\\S]*?</${tag}>`))[0]
    .replace(/(href|src)="(?:\.\.\/|\.\/)?(?:manuais\/|quando-vence\/)?([^"]*)"(?: aria-current="page")?/g, '$1="$2"')
    .replace(/="#topo"/g, '=""')
    .replace(/\s*<a href="">Página inicial<\/a>/, '')
    .replace(/\s*<div class="vez">[\s\S]*?<\/div>/, '');
  for (const tag of ['header', 'footer']) {
    for (const p of ['manuais/index.html', 'quando-vence/index.html']) assert.equal(parte(p, tag), parte('index.html', tag), `${p}: ${tag}`);
  }
});

test('quem entrou, quem usa sem conta e o tema: a mesma regra nas quatro cópias', async () => {
  // Três cópias no alto das páginas (para nada piscar) e uma em js/cabecalho.js: todas têm de decidir igual
  const HORA = 3600;
  const agora = Math.floor(Date.now() / 1000);
  const user = { id: '1' };
  const sessoes = {
    nenhuma: null, quebrada: '{', vazia: '{}', nula: 'null', 'só a pessoa': JSON.stringify({ user }), 'sem pessoa': JSON.stringify({ refresh_token: 'r' }),
    renovável: JSON.stringify({ user, refresh_token: 'r', access_token: 'a', expires_at: agora - HORA }),
    válida: JSON.stringify({ user, access_token: 'a', expires_at: agora + HORA }), 'sem prazo': JSON.stringify({ user, access_token: 'a' }),
    vencida: JSON.stringify({ user, access_token: 'a', expires_at: agora - HORA }),
    'formato antigo': JSON.stringify({ currentSession: { user, refresh_token: 'r' } }), 'outro formato': JSON.stringify({ session: { user, refresh_token: 'r' } })
  };
  const temas = [[null, null], ['dark', null], ['light', null], [null, 'dark'], [null, 'light'], ['light', 'dark'], ['dark', 'light']];
  const casos = [];
  for (const [nome, sessao] of Object.entries(sessoes)) for (const semConta of [null, '1', '0']) casos.push({ nome, sessao, semConta, tema: [null, null], escuro: false });
  for (const tema of temas) for (const escuro of [false, true]) casos.push({ nome: `tema ${tema}`, sessao: null, semConta: null, tema, escuro });
  casos.push({ nome: 'navegador sem armazenamento', bloqueado: true, escuro: true });

  function ambiente({ sessao, semConta, tema, escuro, bloqueado }) {
    const classes = new Set();
    const ouvintes = {};
    const guardados = bloqueado ? {} : { 'sb-opctsxkugbljvghcgnvj-auth-token': sessao, saldohoras_guest_active_v1: semConta, saldohoras_theme: tema[0], saldohoras_landing_theme: tema[1] };
    const ouvir = (t, f) => { ouvintes[t] = f; };
    const document = {
      documentElement: { classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c), toggle: (c, v) => (v ? classes.add(c) : classes.delete(c)) }, setAttribute() {}, removeAttribute() {}, getAttribute: () => null },
      querySelector: () => null, querySelectorAll: () => [], addEventListener: ouvir
    };
    const window = { location: { hash: '', search: '' }, matchMedia: (q) => ({ matches: q.includes('dark') ? escuro : false, addEventListener() {} }), addEventListener: ouvir };
    const localStorage = { getItem: (n) => { if (bloqueado) throw new Error('bloqueado'); return guardados[n] ?? null; } };
    return { document, window, localStorage, ouvintes, resultado: () => ['sh-has-session', 'sh-sem-conta', 'dark'].filter((c) => classes.has(c)).join(' ') };
  }

  const scripts = ['index.html', 'manuais/index.html', 'quando-vence/index.html'].map((p) => [p, ler(p).match(/<script>([\s\S]*?)<\/script>/)[1]]);
  const { montarCabecalho } = await import('../js/cabecalho.js');
  const nomes = ['document', 'window', 'localStorage'];
  const antes = nomes.map((n) => Object.getOwnPropertyDescriptor(globalThis, n));
  const vistos = new Set();
  try {
    for (const caso of casos) {
      const a = ambiente(caso);
      nomes.forEach((n) => Object.defineProperty(globalThis, n, { value: a[n], configurable: true, writable: true }));
      montarCabecalho();
      a.ouvintes.storage(); // é nesta hora que ele lê o tema de novo
      const esperado = a.resultado();
      vistos.add(esperado);
      for (const [pagina, corpo] of scripts) {
        const b = ambiente(caso);
        new Function(...nomes, corpo)(b.document, b.window, b.localStorage);
        assert.equal(b.resultado(), esperado, `${pagina} e js/cabecalho.js discordam: ${caso.nome}, sem conta ${caso.semConta}, aparelho escuro ${caso.escuro}`);
      }
    }
  } finally {
    nomes.forEach((n, i) => (antes[i] ? Object.defineProperty(globalThis, n, antes[i]) : delete globalThis[n]));
  }
  assert.deepEqual([...vistos].sort(), ['', 'dark', 'sh-has-session', 'sh-sem-conta'], 'os casos passam por todas as respostas');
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

test('nenhuma tela ou vídeo sem uso na pasta dos guias', () => {
  const usados = new Set([...html.matchAll(/(?:src|href|data-legenda|data-capa)="\.\/((?:img|video)\/[^"?]+)/g)].map((m) => m[1]));
  for (const sub of ['img/', 'img/pc/', 'video/', 'video/pc/']) {
    if (!fs.existsSync(new URL(sub, pasta))) continue;
    for (const f of fs.readdirSync(new URL(sub, pasta), { withFileTypes: true })) {
      if (f.isFile()) assert.ok(usados.has(sub + f.name), `manuais/${sub}${f.name} não aparece em nenhum guia`);
    }
  }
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
  assert.ok(ler('app.html').includes(`>Versão ${versao}<`));
  const listas = [...sw.matchAll(/const (?:APP_SHELL|OPTIONAL)_ASSETS = \[([\s\S]*?)\n\];/g)].map((m) => m[1]).join('');
  assert.ok(!listas.includes('./manuais/'), 'telas e vídeos dos guias não vão para todos os aparelhos');
  const estilo = (h) => h.match(/landing\.css\?v=\d+/)[0];
  assert.equal(estilo(html), estilo(inicial), 'as páginas usam a mesma versão do estilo');
  // Os arquivos do site são pedidos com um número só, para quem tem a cópia antiga no aparelho não misturar publicações
  const v = html.match(/manuais\.css\?v=(\d+)/)[1];
  assert.ok(html.includes(`js/manuais.js?v=${v}"`) && inicial.includes(`js/inicial.js?v=${v}"`));
  for (const f of ['js/manuais.js', 'js/inicial.js', 'js/guia.js', 'quando-vence/pagina.js']) {
    const pedidos = [...ler(f).matchAll(/^import [^\n]* from '([^']+)'/gm)].map((m) => m[1]).filter((x) => /(cabecalho|guia|video)\.js/.test(x));
    assert.ok(pedidos.length, f);
    for (const x of pedidos) assert.ok(x.endsWith(`.js?v=${v}`), `${f}: ${x}`);
  }
  for (const f of ['cabecalho', 'inicial', 'video', 'guia', 'manuais']) {
    assert.ok(listas.includes(`'./js/${f}.js?v=${v}'`), `a cópia instalada guarda o endereço exato de ${f}.js`);
  }
});

test('sw.js é código válido e não ficou com marcas de junção', () => {
  const source = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  assert.doesNotThrow(() => new Function(source));
  assert.doesNotMatch(source, /^(<{7}|={7}|>{7})/m);
});

test('sw.js: troca de versão na hora só quando não há app nem painel aberto', () => {
  const source = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  assert.match(source, /some\(\(page\) => !isSitePage\(page\.url\)\)\) await self\.skipWaiting\(\)/);
  // A inicial aberta não é recarregada pelo sw.js: ela recebe o aviso e só se recarrega se ninguém começou a usá-la
  assert.match(source, /if \(old\.length\) void tellHomePages\(\)/);
  assert.doesNotMatch(source, /\.navigate\(/);
  // A cópia antiga só fica guardada, e só é consultada, por causa da inicial que ainda está na tela
  assert.match(source, /const kept = \(await openHomePages\(\)\)\.length \? old\.at\(-1\) : null/);
  assert.match(source, /if \(cached\) return cached;[\s\S]*const previous = !isNavigation && await caches\.match\(request/);
  assert.match(ler('js/inicial.js'), /data\?\.type === 'VERSAO_NOVA' && !mexeu && window\.scrollY === 0\) window\.location\.reload\(\)/);
});
