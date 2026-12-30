// Guia com imagem interativa da página Como usar (manuais/).
// O texto dos passos vem do HTML da página; aqui só se monta a tela que avança,
// a troca entre celular e computador e o vídeo.
import { AVISO_SEM_VIDEO, criarVideo, tocar } from './video.js?v=5';

const SVG = 'http://www.w3.org/2000/svg';
const GUARDADO = 'saldohoras_tela';
const SEM_ANIMACAO = () => Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

function criar(tag, classe, texto) {
  const el = document.createElement(tag);
  if (classe) el.className = classe;
  if (texto) el.textContent = texto;
  if (tag === 'button') el.type = 'button';
  return el;
}

// Versão escolhida (celular ou computador). O <html> já chega com ela marcada em data-tela.
export const telaAtual = () => (document.documentElement.dataset.tela === 'pc' ? 'pc' : 'cel');

function marcarTroca() {
  document.querySelectorAll('.mn-troca button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.ir === telaAtual())));
}

// Liga os botões "Celular | Computador". O botão tocado fica parado no mesmo lugar da janela,
// porque as duas versões têm alturas diferentes.
export function ligarTroca(aoTrocar) {
  marcarTroca();
  document.addEventListener('click', (e) => {
    const botao = e.target.closest?.('.mn-troca button');
    if (!botao || botao.dataset.ir === telaAtual()) return;
    const antes = botao.getBoundingClientRect().top;
    document.documentElement.dataset.tela = botao.dataset.ir;
    try { localStorage.setItem(GUARDADO, botao.dataset.ir); } catch { /* navegador sem armazenamento */ }
    marcarTroca();
    aoTrocar(botao);
    const diferenca = botao.getBoundingClientRect().top - antes;
    if (Math.abs(diferenca) > 1) window.scrollBy({ top: diferenca, behavior: 'instant' });
  });
}

const limitar = (v, min, max) => Math.min(Math.max(v, min), Math.max(min, max));

// Escolhe o lado do alvo em que a seta cabe e devolve os pontos do desenho.
// alvo em pixels: { x0, y0, x1, y1 }; a seta nunca entra nele. "preferido" (data-seta no HTML)
// é o lado que tapa menos texto daquela tela; só vale se couber.
export function calcularSeta(alvo, largura, altura, preferido) {
  const FOLGA = 6;
  const BOLA = 15;
  const COMPRIMENTO = 58;
  const espaco = { cima: alvo.y0, baixo: altura - alvo.y1, esquerda: alvo.x0, direita: largura - alvo.x1 };
  const precisa = FOLGA + COMPRIMENTO + BOLA;
  const lados = ['cima', 'baixo', 'esquerda', 'direita'];
  if (lados.includes(preferido)) lados.unshift(preferido);
  const lado = lados.find((l) => espaco[l] >= precisa) || lados.reduce((a, b) => (espaco[b] > espaco[a] ? b : a));
  const tamanho = Math.min(COMPRIMENTO, espaco[lado] - FOLGA - BOLA);
  if (tamanho < 26) return null;

  const cx = (alvo.x0 + alvo.x1) / 2;
  const cy = (alvo.y0 + alvo.y1) / 2;
  const vertical = lado === 'cima' || lado === 'baixo';
  const sentido = lado === 'cima' || lado === 'esquerda' ? -1 : 1;
  // A ponta fica junto do alvo; a outra ponta abre para o meio da tela
  const ponta = vertical
    ? { x: limitar(cx, 14, largura - 14), y: (sentido < 0 ? alvo.y0 : alvo.y1) + sentido * FOLGA }
    : { x: (sentido < 0 ? alvo.x0 : alvo.x1) + sentido * FOLGA, y: limitar(cy, 14, altura - 14) };
  const abre = 26;
  const base = vertical
    ? { x: limitar(ponta.x + (cx > largura / 2 + 1 ? -abre : abre), BOLA, largura - BOLA), y: ponta.y + sentido * tamanho }
    : { x: ponta.x + sentido * tamanho, y: limitar(ponta.y + (cy > altura / 2 ? -abre : abre), BOLA, altura - BOLA) };
  const curva = vertical ? { x: ponta.x, y: (ponta.y + base.y) / 2 } : { x: (ponta.x + base.x) / 2, y: ponta.y };
  const asa = 11;
  const asas = vertical
    ? [[ponta.x - asa, ponta.y + sentido * asa], [ponta.x + asa, ponta.y + sentido * asa]]
    : [[ponta.x + sentido * asa, ponta.y - asa], [ponta.x + sentido * asa, ponta.y + asa]];
  return { lado, ponta, base, curva, asas, vai: vertical ? [0, sentido * 6] : [sentido * 6, 0] };
}

// Em tela estreita, a tela do computador aparece aproximada, com esta largura, centrada no lugar do toque.
// O terceiro número de data-foco troca a largura, quando a frase cita duas partes da tela.
const LARGURA_APROXIMADA = 860;
const LARGURA_MINIMA = 560;
const ESTREITO = 600;

// opcoes.fim: { texto, acao } do botão principal no último passo (sem isso, recomeça).
export function montarGuia(guia, opcoes = {}) {
  const demo = guia.querySelector('.mn-demo');
  const itens = [...guia.querySelectorAll('.mn-passos > li')];
  if (!demo || !itens.length) return;

  const passos = itens.map((li, i) => {
    const quadro = li.querySelector('.mn-quadro');
    const texto = li.querySelector('.mn-texto');
    const botao = criar('button');
    botao.append(...texto.childNodes);
    texto.replaceWith(botao);
    botao.addEventListener('click', () => ir(i));
    const valor = (n) => parseFloat(quadro?.style.getPropertyValue(n));
    const alvo = { x: valor('--x'), y: valor('--y'), w: valor('--w'), h: valor('--h') };
    const foco = quadro?.dataset.foco?.split(' ').map(Number);
    return { li, botao, texto: botao.textContent.trim(), img: quadro?.querySelector('img'), alvo: Number.isFinite(alvo.x) ? alvo : null, lado: quadro?.dataset.seta, foco };
  });

  const fala = criar('p', 'mn-fala');
  const falaAtual = criar('span');
  falaAtual.setAttribute('aria-atomic', 'true');
  // Cópias invisíveis reservam a altura do texto mais longo: a imagem não pula de um passo para outro
  for (const p of passos) {
    const copia = criar('span', '', `Passo 0. ${p.texto}`);
    copia.setAttribute('aria-hidden', 'true');
    fala.append(copia);
  }
  fala.append(falaAtual);

  const pc = guia.dataset.tela === 'pc';
  const gesto = pc ? 'Clicar' : 'Tocar';
  const fone = criar('div', 'moldura mn-moldura');
  const tela = criar('div', 'mn-tela');
  // O plano leva a imagem, o contorno e a seta juntos quando a tela do computador é aproximada
  const plano = criar('div', 'mn-plano');
  const contorno = criar('div', 'mn-contorno');
  const seta = document.createElementNS(SVG, 'svg');
  seta.setAttribute('class', 'mn-seta');
  seta.setAttribute('aria-hidden', 'true');
  const alvoBtn = criar('button', 'mn-alvo');
  alvoBtn.setAttribute('aria-label', `${gesto} no lugar marcado e avançar`);
  passos.forEach((p) => p.img && plano.append(p.img));
  plano.append(contorno, seta, alvoBtn);
  tela.append(plano);
  fone.append(tela);

  const botoes = criar('div', 'mn-botoes');
  const anterior = criar('button', 'bt bt-2', 'Anterior');
  const conta = criar('span');
  conta.setAttribute('aria-hidden', 'true');
  const proximo = criar('button', 'bt bt-1', 'Próximo');
  botoes.append(anterior, conta, proximo);
  demo.append(fala, fone, botoes);

  // Embaixo dos botões, o que a pessoa usa às vezes: ver a tela toda e o vídeo
  const mais = criar('div', 'mn-mais');
  demo.append(mais);
  const lupa = pc ? criar('button', 'bt-3 mn-lupa', 'Ver a tela inteira') : null;
  if (lupa) {
    lupa.addEventListener('click', () => {
      const inteira = guia.classList.toggle('inteira');
      lupa.textContent = inteira ? 'Ver de perto' : 'Ver a tela inteira';
      desenhar();
    });
    mais.append(lupa);
  }

  let fecharVideo = () => {};
  const capa = guia.querySelector('.mn-capa');
  if (capa) {
    const ver = criar('button', 'bt-3 mn-ver');
    const textoVer = `Ver o vídeo${capa.dataset.duracao ? ` (${capa.dataset.duracao} segundos)` : ''}`;
    const rotulo = criar('span', '', textoVer);
    const icone = document.createElementNS(SVG, 'svg');
    icone.setAttribute('viewBox', '0 0 24 24');
    icone.setAttribute('aria-hidden', 'true');
    const forma = document.createElementNS(SVG, 'path');
    forma.setAttribute('d', 'M7 4v16l13-8z');
    icone.append(forma);
    ver.append(icone, rotulo);
    const aviso = criar('p', 'peq mn-aviso');
    aviso.setAttribute('role', 'status');
    let aberto = null;
    fecharVideo = () => {
      if (!aberto) return;
      aberto.video.pause();
      aberto.video.remove();
      aberto.legenda.remove();
      aberto = null;
      guia.classList.remove('vendo');
      rotulo.textContent = textoVer;
      desenhar();
    };
    ver.addEventListener('click', () => {
      aviso.textContent = '';
      if (aberto) {
        fecharVideo();
        return;
      }
      aberto = criarVideo(capa, () => {
        fecharVideo();
        aviso.textContent = AVISO_SEM_VIDEO;
      });
      fone.append(aberto.video);
      ver.after(aberto.legenda);
      guia.classList.add('vendo');
      rotulo.textContent = 'Voltar aos passos';
      if (fone.getBoundingClientRect().top < 0) irAte(demo);
      else aberto.legenda.scrollIntoView({ block: 'nearest' }); // o vídeo pode ser mais alto que a tela do guia
      tocar(aberto.video);
    });
    mais.append(ver, aviso);
  }

  let atual = 0;
  let perto = false;
  let camera = null;

  // Tamanho e posição do plano. No celular a tela é mais alta que a moldura e desliza até o lugar do toque;
  // a do computador, quando não cabe, aparece aproximada.
  function enquadrar() {
    const L = tela.clientWidth;
    const A = tela.clientHeight;
    const aproxima = pc && L > 0 && L < ESTREITO && !guia.classList.contains('inteira');
    guia.classList.toggle('aproximado', aproxima);
    const { alvo, foco } = passos[atual];
    // Botão largo: a imagem afasta só o bastante para o contorno inteiro caber
    const cabe = alvo ? (L - 24) * 100 / alvo.w : LARGURA_APROXIMADA;
    const PL = aproxima ? Math.min(foco?.[2] || LARGURA_APROXIMADA, Math.max(cabe, LARGURA_MINIMA)) : L;
    const PA = pc ? PL / 1.6 : PL * 1688 / 780;
    const y = foco ? foco[1] : alvo?.y;
    camera = foco || (alvo ? [alvo.x, alvo.y] : camera || [50, 50]);
    const px = limitar(camera[0] * PL / 100 - L / 2, 0, PL - L);
    const py = limitar((y ?? camera[1]) * PA / 100 - A * 0.55, 0, PA - A);
    plano.style.cssText = `width:${PL}px;height:${PA}px;transform:translate(${-px}px,${-py}px)`;
    return { L: PL, A: PA, vista: { x: px, y: py, L, A } };
  }

  function desenhar() {
    const { alvo, lado } = passos[atual];
    const { L, A, vista } = enquadrar();
    contorno.hidden = !alvo;
    alvoBtn.hidden = !alvo;
    seta.replaceChildren();
    if (!alvo || !vista.L) return;

    alvoBtn.style.cssText = `left:${alvo.x}%;top:${alvo.y}%;width:${alvo.w}%;height:${alvo.h}%`;
    const margem = 4;
    const r = {
      x0: Math.max(3, (alvo.x - alvo.w / 2) * L / 100 - margem),
      x1: Math.min(L - 3, (alvo.x + alvo.w / 2) * L / 100 + margem),
      y0: Math.max(3, (alvo.y - alvo.h / 2) * A / 100 - margem),
      y1: Math.min(A - 3, (alvo.y + alvo.h / 2) * A / 100 + margem)
    };
    contorno.style.cssText = `left:${r.x0}px;top:${r.y0}px;width:${r.x1 - r.x0}px;height:${r.y1 - r.y0}px`;

    // A seta tem de caber no pedaço que está à vista
    const v = vista;
    const naVista = {
      x0: limitar(r.x0 - v.x, 0, v.L), x1: limitar(r.x1 - v.x, 0, v.L),
      y0: limitar(r.y0 - v.y, 0, v.A), y1: limitar(r.y1 - v.y, 0, v.A)
    };
    const s = calcularSeta(naVista, v.L, v.A, v.L < L ? '' : lado);
    if (!s) return;
    seta.setAttribute('viewBox', `0 0 ${L} ${A}`);
    const lugar = document.createElementNS(SVG, 'g');
    lugar.setAttribute('transform', `translate(${v.x} ${v.y})`);
    const g = document.createElementNS(SVG, 'g');
    g.setAttribute('class', 'aponta');
    g.style.setProperty('--vai-x', `${s.vai[0]}px`);
    g.style.setProperty('--vai-y', `${s.vai[1]}px`);
    const d = `M${s.base.x} ${s.base.y}Q${s.curva.x} ${s.curva.y} ${s.ponta.x} ${s.ponta.y}`
      + `M${s.asas[0].join(' ')}L${s.ponta.x} ${s.ponta.y}L${s.asas[1].join(' ')}`;
    for (const classe of ['fundo', 'traco']) {
      const caminho = document.createElementNS(SVG, 'path');
      caminho.setAttribute('class', classe);
      caminho.setAttribute('d', d);
      g.append(caminho);
    }
    const bola = document.createElementNS(SVG, 'circle');
    bola.setAttribute('cx', s.base.x);
    bola.setAttribute('cy', s.base.y);
    bola.setAttribute('r', 13);
    const numero = document.createElementNS(SVG, 'text');
    numero.setAttribute('x', s.base.x);
    numero.setAttribute('y', s.base.y);
    numero.textContent = String(atual + 1);
    g.append(bola, numero);
    lugar.append(g);
    seta.append(lugar);
  }

  // Baixa a tela seguinte antes do toque, só quando o guia está perto da área visível
  function adiantar() {
    const seguinte = passos[atual + 1]?.img;
    if (perto && seguinte) seguinte.loading = 'eager';
  }

  function mostrar() {
    const passo = passos[atual];
    // Passo sem tela própria mantém a anterior
    const img = passo.img || passos.slice(0, atual).reverse().find((p) => p.img)?.img;
    passos.forEach((p, i) => {
      if (p.img) p.img.hidden = p.img !== img;
      p.li.classList.toggle('atual', i === atual);
      if (i === atual) p.botao.setAttribute('aria-current', 'step');
      else p.botao.removeAttribute('aria-current');
    });
    falaAtual.replaceChildren(criar('b', '', `Passo ${atual + 1}.`), ` ${passo.texto}`);
    conta.textContent = `${atual + 1} de ${passos.length}`;
    anterior.setAttribute('aria-disabled', String(atual === 0));
    proximo.textContent = atual === passos.length - 1 ? (opcoes.fim?.texto || 'Recomeçar') : 'Próximo';
    desenhar();
    adiantar();
  }

  function ir(n) {
    if (n < 0 || n >= passos.length) return;
    fecharVideo(); // escolher um passo durante o vídeo volta para as telas
    const focoNoAlvo = document.activeElement === alvoBtn;
    atual = n;
    mostrar();
    if (focoNoAlvo && alvoBtn.hidden) proximo.focus({ preventScroll: true });
    // Tocou em Próximo com a frase fora da tela: volta ao começo do guia, para ler o passo novo
    if (demo.getBoundingClientRect().top < 0) irAte(demo);
  }

  const avancar = () => {
    if (atual < passos.length - 1) ir(atual + 1);
    else if (opcoes.fim) opcoes.fim.acao();
    else ir(0);
  };

  anterior.addEventListener('click', () => ir(atual - 1));
  proximo.addEventListener('click', avancar);

  // Deslizar o dedo para os lados; o clique que o navegador manda depois não conta
  let inicio = null;
  let deslizou = false;
  tela.addEventListener('pointerdown', (e) => {
    deslizou = false;
    inicio = e.pointerType === 'mouse' ? null : { x: e.clientX, y: e.clientY };
  });
  tela.addEventListener('pointerup', (e) => {
    if (!inicio) return;
    const dx = e.clientX - inicio.x;
    const dy = e.clientY - inicio.y;
    inicio = null;
    if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    deslizou = true;
    ir(atual + (dx < 0 ? 1 : -1));
  });
  tela.addEventListener('pointercancel', () => { inicio = null; });
  tela.addEventListener('click', (e) => {
    if (deslizou) { deslizou = false; return; }
    if (alvoBtn.contains(e.target)) avancar();
    else if (!passos[atual].alvo) ir(atual + 1);
    else desenhar(); // tocou fora: a seta aponta de novo
  });

  guia.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (!e.target.closest('.mn-demo, .mn-passos')) return;
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const naLista = e.target.closest('.mn-passos');
    ir(atual + (e.key === 'ArrowRight' ? 1 : -1));
    if (naLista) passos[atual].botao.focus();
  });

  mostrar();
  falaAtual.setAttribute('aria-live', 'polite'); // só depois do primeiro texto, para não ler todos os guias ao abrir
  // Navegadores antigos podem não ter estes dois: o guia funciona sem eles, só carrega as imagens logo
  if (window.ResizeObserver) new ResizeObserver(desenhar).observe(tela);
  else window.addEventListener('resize', desenhar);
  if (!window.IntersectionObserver) {
    perto = true;
    adiantar();
    return;
  }
  const vigia = new IntersectionObserver((entradas) => {
    if (!entradas.some((x) => x.isIntersecting)) return;
    perto = true;
    vigia.disconnect();
    adiantar();
  }, { rootMargin: '300px' });
  vigia.observe(tela);
}

// Rola até um elemento sem depender do "scroll-smooth" da página
export function irAte(el) {
  el.scrollIntoView({ block: 'start', behavior: SEM_ANIMACAO() ? 'instant' : 'smooth' });
}

