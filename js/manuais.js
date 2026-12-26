// Página de manuais: imagem interativa de cada guia e o cabeçalho (tema, menu e sessão).
// O conteúdo dos passos está no HTML; aqui só se monta a tela que avança.

const SVG = 'http://www.w3.org/2000/svg';
const raiz = globalThis.document?.documentElement;

function criar(tag, classe, texto) {
  const el = document.createElement(tag);
  if (classe) el.className = classe;
  if (texto) el.textContent = texto;
  if (tag === 'button') el.type = 'button';
  return el;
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

function montarGuia(guia) {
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
    return { li, botao, texto: botao.textContent.trim(), img: quadro?.querySelector('img'), alvo: Number.isFinite(alvo.x) ? alvo : null, lado: quadro?.dataset.seta };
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

  const fone = criar('div', 'mn-fone');
  const tela = criar('div', 'mn-tela');
  const contorno = criar('div', 'mn-contorno');
  const seta = document.createElementNS(SVG, 'svg');
  seta.setAttribute('class', 'mn-seta');
  seta.setAttribute('aria-hidden', 'true');
  const alvoBtn = criar('button', 'mn-alvo');
  alvoBtn.setAttribute('aria-label', 'Tocar no lugar marcado e avançar');
  passos.forEach((p) => p.img && tela.append(p.img));
  tela.append(contorno, seta, alvoBtn);
  fone.append(tela);

  const botoes = criar('div', 'mn-botoes');
  const anterior = criar('button', '', 'Anterior');
  const conta = criar('span');
  conta.setAttribute('aria-hidden', 'true');
  const proximo = criar('button', 'mn-proximo', 'Próximo');
  botoes.append(anterior, conta, proximo);
  demo.append(fala, fone, botoes);

  let atual = 0;
  let perto = false;

  function desenhar() {
    const { alvo, lado } = passos[atual];
    const L = tela.clientWidth;
    const A = tela.clientHeight;
    contorno.hidden = !alvo;
    alvoBtn.hidden = !alvo;
    seta.replaceChildren();
    if (!alvo || !L) return;

    alvoBtn.style.cssText = `left:${alvo.x}%;top:${alvo.y}%;width:${alvo.w}%;height:${alvo.h}%`;
    const margem = 4;
    const r = {
      x0: Math.max(3, (alvo.x - alvo.w / 2) * L / 100 - margem),
      x1: Math.min(L - 3, (alvo.x + alvo.w / 2) * L / 100 + margem),
      y0: Math.max(3, (alvo.y - alvo.h / 2) * A / 100 - margem),
      y1: Math.min(A - 3, (alvo.y + alvo.h / 2) * A / 100 + margem)
    };
    contorno.style.cssText = `left:${r.x0}px;top:${r.y0}px;width:${r.x1 - r.x0}px;height:${r.y1 - r.y0}px`;

    const s = calcularSeta(r, L, A, lado);
    if (!s) return;
    seta.setAttribute('viewBox', `0 0 ${L} ${A}`);
    const g = document.createElementNS(SVG, 'g');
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
    seta.append(g);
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
    proximo.textContent = atual === passos.length - 1 ? 'Recomeçar' : 'Próximo';
    desenhar();
    adiantar();
  }

  function ir(n) {
    if (n < 0 || n >= passos.length) return;
    const focoNoAlvo = document.activeElement === alvoBtn;
    atual = n;
    mostrar();
    if (focoNoAlvo && alvoBtn.hidden) proximo.focus({ preventScroll: true });
  }

  const avancar = () => ir(atual === passos.length - 1 ? 0 : atual + 1);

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

function montarCabecalho() {
  const id = (n) => document.getElementById(n);
  id('footer-year').textContent = String(new Date().getFullYear());

  const corDoTema = document.querySelector('meta[name="theme-color"]');
  const acertarCor = () => corDoTema.setAttribute('content', raiz.classList.contains('dark') ? '#090d16' : '#f8fafc');
  acertarCor();
  id('btn-theme-toggle').addEventListener('click', () => {
    const escuro = raiz.classList.toggle('dark');
    acertarCor();
    try { localStorage.setItem('saldohoras_theme', escuro ? 'dark' : 'light'); } catch { /* navegador sem armazenamento */ }
  });

  const menuBtn = id('btn-mobile-menu');
  const gaveta = id('mobile-nav-drawer');
  const abrirMenu = (aberto) => {
    gaveta.classList.toggle('is-open', aberto);
    menuBtn.setAttribute('aria-expanded', String(aberto));
    id('mobile-menu-icon-open').classList.toggle('hidden', aberto);
    id('mobile-menu-icon-close').classList.toggle('hidden', !aberto);
  };
  menuBtn.addEventListener('click', () => abrirMenu(!gaveta.classList.contains('is-open')));
  gaveta.addEventListener('click', (e) => { if (e.target.closest('a')) abrirMenu(false); });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !gaveta.classList.contains('is-open')) return;
    abrirMenu(false);
    menuBtn.focus();
  });

  const topo = id('btn-back-to-top');
  const aoRolar = () => {
    const mostrar = window.scrollY > 420;
    topo.classList.toggle('opacity-0', !mostrar);
    topo.classList.toggle('pointer-events-none', !mostrar);
    topo.classList.toggle('translate-y-3', !mostrar);
  };
  window.addEventListener('scroll', aoRolar, { passive: true });
  aoRolar();
  topo.addEventListener('click', () => window.scrollTo({ top: 0 }));

  // Quem já entrou vai direto para o app
  if (raiz.classList.contains('sh-has-session')) {
    for (const n of ['nav-cta-btn', 'mobile-signup-btn']) id(n).setAttribute('href', '../app.html');
  }
}

if (raiz) {
  try {
    montarCabecalho();
    document.querySelectorAll('.mn-guia').forEach(montarGuia);
  } catch (erro) {
    raiz.classList.remove('com-js'); // volta a mostrar as imagens e os passos em texto
    document.querySelectorAll('.mn-demo').forEach((d) => d.remove());
    console.error(erro);
  }
}
