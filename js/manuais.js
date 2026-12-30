// Página Como usar: um guia aberto por vez, a troca entre celular e computador e a montagem dos guias.
import { montarCabecalho } from './cabecalho.js?v=4';
import { irAte, ligarTroca, montarGuia, telaAtual } from './guia.js?v=4';

const raiz = document.documentElement;
const escolha = document.getElementById('qual');
const secoes = [...document.querySelectorAll('.mn-secao')];
const pedido = () => secoes.find((s) => `#${s.id}` === decodeURIComponent(window.location.hash));

// Só monta o que aparece: o guia aberto, na versão escolhida
function montarVersao(secao) {
  secao.querySelectorAll('.mn-guia:not(.pronto)').forEach((guia) => {
    if (guia.dataset.tela !== telaAtual()) return;
    guia.classList.add('pronto');
    const seguinte = secoes[secoes.indexOf(secao) + 1];
    montarGuia(guia, seguinte && { fim: { texto: 'Próximo guia', acao: () => { abrir(seguinte); guardarNoEndereco(seguinte); irAte(escolha.parentElement); escolha.focus({ preventScroll: true }); } } });
  });
}

function abrir(secao) {
  secoes.forEach((s) => {
    if (s !== secao) s.querySelectorAll('video').forEach((v) => v.pause());
    s.classList.toggle('aberta', s === secao);
  });
  escolha.value = secao.id;
  montarVersao(secao);
}

// O endereço acompanha o guia aberto, para poder ser guardado ou mandado a alguém
function guardarNoEndereco(secao) {
  const url = new URL(window.location.href);
  url.searchParams.set('tela', telaAtual());
  url.hash = secao.id;
  window.history.replaceState(null, '', url);
}

// Os nomes de alguns guias mudam do celular para o computador
function nomear() {
  escolha.querySelectorAll('option').forEach((o) => { o.textContent = o.dataset[telaAtual()]; });
}

try {
  montarCabecalho();
  nomear();
  abrir(pedido() || secoes[0]);
  escolha.addEventListener('change', () => {
    const secao = document.getElementById(escolha.value);
    abrir(secao);
    guardarNoEndereco(secao);
  });
  ligarTroca(() => {
    const aberta = secoes.find((s) => s.classList.contains('aberta'));
    nomear();
    montarVersao(aberta);
    guardarNoEndereco(aberta);
  });
  window.addEventListener('hashchange', () => {
    const secao = pedido();
    if (!secao) return;
    abrir(secao);
    irAte(escolha.parentElement);
  });
  raiz.dataset.montado = 'sim';
  // Quem pediu um guia pelo endereço cai nele, com a frase, a tela e os botões à vista
  if (pedido()) pedido().scrollIntoView({ behavior: 'instant' });
} catch (erro) {
  raiz.classList.remove('com-js'); // volta a mostrar as imagens e os passos em texto
  delete raiz.dataset.tela;
  document.querySelectorAll('.mn-demo').forEach((d) => d.remove());
  console.error(erro);
}
