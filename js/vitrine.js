// Vitrine da página inicial: abre os guias ali mesmo, com as telas e os textos da página de manuais.
// Só é baixada quando a pessoa chega perto da seção. Se algo falhar, ficam os links para os manuais.
import { irAte, ligarTroca, montarGuia, telaAtual } from './guia.js?v=2';

const BASE = new URL('./manuais/', document.baseURI);
const secao = document.getElementById('manuais');
const palco = document.getElementById('vt-palco');

// Lê os guias da própria página de manuais, para o texto existir num lugar só
async function lerGuias() {
  const resposta = await fetch(BASE);
  if (!resposta.ok) throw new Error(`Manuais: ${resposta.status}`);
  const pagina = new DOMParser().parseFromString(await resposta.text(), 'text/html');
  for (const [seletor, atributos] of [['.mn-guia img', ['src']], ['.mn-capa', ['href', 'data-legenda']]]) {
    pagina.querySelectorAll(seletor).forEach((el) => atributos.forEach((a) => {
      if (el.hasAttribute(a)) el.setAttribute(a, new URL(el.getAttribute(a), BASE).href);
    }));
  }
  return pagina;
}

function ligar(pagina) {
  const links = [...secao.querySelectorAll('.vt-lista a')];
  const ids = links.map((a) => a.hash.slice(1));
  let aberto = palco.dataset.guia;
  let trocando = false;

  const botoes = links.map((a, i) => {
    const botao = document.createElement('button');
    botao.type = 'button';
    botao.addEventListener('click', () => abrir(ids[i]));
    return botao;
  });

  // focar: leva o foco ao título (quem veio do botão "Próximo guia")
  function abrir(id, focar) {
    const origem = pagina.getElementById(id);
    const tela = telaAtual();
    const guia = origem.querySelector(`.mn-guia[data-tela="${tela}"]`) || origem.querySelector('.mn-guia');
    const novo = document.importNode(guia, true);
    aberto = id;

    const topo = document.createElement('div');
    topo.className = 'vt-topo';
    const titulo = document.createElement('h3');
    titulo.tabIndex = -1;
    titulo.textContent = guia.dataset.titulo;
    const frase = document.createElement('p');
    frase.textContent = guia.dataset.frase;
    topo.append(titulo, frase);
    const aviso = guia.dataset.tela === tela ? null : guia.querySelector('.mn-so-cel');
    if (aviso) topo.append(document.importNode(aviso, true));

    palco.dataset.guia = id;
    palco.replaceChildren(topo, novo);
    const proximo = ids[(ids.indexOf(id) + 1) % ids.length];
    montarGuia(novo, { videoNoPalco: true, fim: { texto: 'Próximo guia', acao: () => abrir(proximo, true) } });
    botoes.forEach((b, i) => b.setAttribute('aria-pressed', String(ids[i] === id)));
    secao.querySelector('.vt-todos').href = `./manuais/?tela=${tela}#${id}`;

    // No celular a lista fica embaixo do palco: volta para o começo do guia
    const fora = secao.classList.contains('viva') && palco.getBoundingClientRect().top < 0;
    if (fora && !trocando) irAte(palco);
    if (focar || (fora && !trocando)) titulo.focus({ preventScroll: true });
  }

  // Os nomes dos guias podem mudar de uma versão para a outra
  function nomear() {
    botoes.forEach((b, i) => {
      const o = pagina.getElementById(ids[i]);
      const g = o.querySelector(`.mn-guia[data-tela="${telaAtual()}"]`) || o.querySelector('.mn-guia');
      b.textContent = g.dataset.titulo;
    });
  }

  nomear();
  abrir(aberto);
  links.forEach((a, i) => a.replaceWith(botoes[i]));
  ligarTroca(() => {
    trocando = true;
    nomear();
    abrir(aberto);
    trocando = false;
  });
  secao.classList.add('viva');
}

const simples = [...palco.childNodes];
lerGuias().then(ligar).catch((erro) => {
  palco.replaceChildren(...simples);
  console.warn('Vitrine dos manuais indisponível:', erro.message);
});
