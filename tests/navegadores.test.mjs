// Defeitos que só aparecem no Safari do iPhone ou no Firefox. Os testes daqui não abrem navegador: conferem a regra no código.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const ler = (arquivo) => readFileSync(new URL(`../${arquivo}`, import.meta.url), 'utf8');

test('Inicial: girar o celular não esconde nem para o vídeo aberto', () => {
  const css = ler('assets/landing.css');
  // A regra do vídeo aberto vem depois da que troca a capa pela largura, senão perde para ela
  assert.ok(css.indexOf('.vid.tocando > .moldura { display: block; }') > css.indexOf('.v-cel { display: none; }'));
  const js = ler('js/inicial.js');
  assert.match(js, /classList\.add\('tocando'\)/);
  assert.match(js, /classList\.remove\('tocando'\)/);
  assert.match(js, /orientation: portrait/);
});

test('Vídeo: sair da tela para, mas não quando está em tela cheia ou na janelinha do iPhone', async () => {
  const antes = { document: globalThis.document, window: globalThis.window, io: globalThis.IntersectionObserver };
  let avisar;
  let paradas = 0;
  const peca = () => ({ dataset: {}, setAttribute() {}, addEventListener() {}, append() {}, pause() { paradas += 1; } });
  globalThis.IntersectionObserver = class { constructor(f) { avisar = f; } observe() {} };
  globalThis.window = { IntersectionObserver: globalThis.IntersectionObserver };
  globalThis.document = { fullscreenElement: null, createElement: peca };
  try {
    const { criarVideo } = await import('../js/video.js');
    const { video } = criarVideo({ dataset: {}, href: 'x.mp4', querySelector: () => null, getAttribute: () => null });
    const saiu = () => avisar([{ isIntersecting: false }]);
    saiu();
    assert.equal(paradas, 1, 'navegador sem webkitPresentationMode');
    video.webkitPresentationMode = 'inline';
    saiu();
    assert.equal(paradas, 2);
    for (const modo of ['fullscreen', 'picture-in-picture']) { video.webkitPresentationMode = modo; saiu(); }
    assert.equal(paradas, 2, 'assistindo fora da página');
  } finally {
    globalThis.document = antes.document;
    globalThis.window = antes.window;
    globalThis.IntersectionObserver = antes.io;
  }
});

test('Quando vence: no iPhone a data fica à esquerda, como os outros campos', () => {
  assert.match(ler('quando-vence/pagina.css'), /::-webkit-date-and-time-value \{ text-align: left; \}/);
});

test('Quando vence: voltar do app não troca o dia nem o prazo escolhidos', () => {
  const js = ler('quando-vence/pagina.js');
  assert.match(js, /if \(!dia\.value\) dia\.value = getLocalDateISO\(\)/);
  assert.match(js, /history\.replaceState\(\{ prazo: botao\.dataset\.prazo \}, ''\)/);
});

test('Feriados: a lista não some em tela baixa', () => {
  const css = ler('assets/app.css');
  assert.match(css, /#holidaysListContainer \{ flex: none; \}/);
  const blocos = [...css.matchAll(/\.sh-holidays-body \{([^}]*)\}/g)].map((m) => m[1]).join('');
  assert.doesNotMatch(blocos, /overflow(-y)?: hidden/);
});

test('iPhone: nenhum campo do app faz a tela aproximar sozinha', () => {
  const css = ler('assets/app.css');
  const mensagem = css.slice(css.indexOf('  .sh-comm-textarea {'));
  assert.match(mensagem.slice(0, mensagem.indexOf('}')), /font-size: 1rem !important/);
  assert.match(css, /@media \(pointer: coarse\) and \(max-height: 500px\) \{\s*input,\s*select,\s*textarea \{\s*font-size: max\(16px, 1rem\) !important/);
});

test('iPhone deitado: conteúdo do app fora do entalhe', () => {
  const css = ler('assets/simples.css');
  const largo = css.slice(css.indexOf('@media (min-width: 48em) {'));
  for (const alvo of ['.s-main {', '.s-topo > div {', '.s-janela {']) {
    const regra = largo.slice(largo.indexOf(alvo)).split('}')[0];
    assert.match(regra, /safe-area-inset-left/, alvo);
    assert.match(regra, /safe-area-inset-right/, alvo);
  }
});

test('Celular: a página de trás não rola com janela aberta', () => {
  assert.match(ler('assets/app.css'), /html:has\(\.t-modal\.is-open:not\(\.s-tela\)\) \{\s*overflow: hidden/);
});

test('iPhone: data e hora do app começam à esquerda, como os outros campos', () => {
  assert.match(ler('assets/app.css'), /::-webkit-date-and-time-value \{\s*text-align: left;/);
});

test('iPhone: o arquivo baixado continua disponível enquanto o Safari pergunta', () => {
  const js = ler('js/export.js');
  assert.match(js, /setTimeout\(\(\) => URL\.revokeObjectURL\(url\), 40000\)/);
  assert.equal(js.match(/revokeObjectURL/g).length, 1);
});

test('Sugestão que não foi enviada: só diz "copiada" quando o navegador copiou', () => {
  const js = ler('js/telas2.js');
  assert.match(js, /const copied = await ctx\.copyText\(lastFeedbackFallbackText\)/);
  assert.match(js, /showToast\(copied \? 'Não deu para enviar agora\. Seu texto foi copiado/);
  assert.doesNotMatch(ler('app.html'), /Seu texto foi copiado/);
});

test('iPhone sem conta: avisa que o navegador pode apagar os dados', () => {
  assert.match(ler('js/main.js'), /getElementById\('guestBannerIosNote'\)\.classList\.toggle\('hidden', window\.navigator\.standalone !== false\)/);
  assert.match(ler('app.html'), /id="guestBannerIosNote" class="hidden">O iPhone pode apagar tudo após 7 dias sem uso/);
});

test('iPhone sem conta: a ajuda de instalar avisa que o app instalado abre vazio', () => {
  assert.match(ler('app.html'), /id="iosInstallGuestNote" class="hidden [^>]*>O app instalado abre vazio/);
  assert.match(ler('js/main.js'), /getElementById\('iosInstallGuestNote'\)\.classList\.toggle\('hidden', !losesEntries\)/);
});

test('Trocar de tela não deixa a página deslizar da posição antiga', () => {
  const js = ler('js/telas.js');
  assert.match(js, /window\.scrollTo\(\{ top: isOpening \? 0 : .*behavior: 'instant' \}\)/);
});

test('Sem conta: a tela não mostra o rótulo interno "Modo Teste" como nome', () => {
  const js = ler('js/main.js');
  const cabecalho = js.slice(js.indexOf('function updateHeaderUserInfo()')).split('\n}')[0];
  assert.match(cabecalho, /if \(isGuestMode && !currentUser\) syncGuestModeUI\(\);$/);
});

test('Depois de usar o ponto, a saída vazia não trava o Salvar no Safari', () => {
  const js = ler('js/modals.js');
  const limpa = js.slice(js.indexOf('function resetPunchCalc(')).split('\n  }')[0];
  assert.equal(limpa.match(/exitInput\.value = '';/g).length, 2);
});

test('Com o teclado do celular aberto, a janela sobe e o Salvar continua à vista', () => {
  const js = ler('js/ui-motion.js');
  const sala = js.slice(js.indexOf('export function initKeyboardRoom()'));
  assert.match(sala, /window\.visualViewport/);
  assert.match(sala, /setProperty\('padding-bottom', room, 'important'\)/);
  assert.match(sala, /removeProperty\('max-height'\)/);
  assert.match(ler('js/main.js'), /\ninitKeyboardRoom\(\);/);
});

test('Aviso com janela aberta fica acima dos botões dela', () => {
  const js = ler('js/main.js');
  const aviso = js.slice(js.indexOf('function showToast(')).split('\n}')[0];
  assert.match(aviso, /\.s-janela\.is-open:not\(\.is-closing\) \.s-jan-pe/);
  assert.match(aviso, /toast\.style\.bottom = footer \?/);
});

test('Limpar a busca não recebe o teclado enquanto está escondido', () => {
  assert.match(ler('assets/simples.css'), /\.s-busca \.sh-clear-btn:not\(\.is-visible\) \{ visibility: hidden; \}/);
});

test('Sem conta: o botão do alto mostra uma pessoa, não um "?" com cara de ajuda', () => {
  const js = ler('js/main.js');
  const guia = js.slice(js.indexOf('function syncGuestModeUI(')).split('\n}')[0];
  assert.match(guia, /data-lucide="user"/);
  assert.doesNotMatch(guia, /avatarEl\.textContent = '\?'/);
});

test('No iPhone, os botões não mudam de altura quando a barra do navegador some', () => {
  const css = ler('assets/simples.css');
  const bloco = css.slice(css.indexOf('@supports (height: 1svh)')).split('\n}')[0];
  assert.match(bloco, /--alto: clamp\(3rem, calc\(\(100svh/);
  assert.match(bloco, /--barra: clamp\(4\.25rem, calc\(\(100svh/);
  assert.match(ler('js/main.js'), /addEventListener\('touchstart', \(\) => \{\}, \{ passive: true \}\)/);
});
