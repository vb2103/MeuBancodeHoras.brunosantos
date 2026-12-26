// Página de manuais: troca entre celular e computador e montagem dos guias.
import { montarCabecalho } from './cabecalho.js';
import { ligarTroca, montarGuia, telaAtual } from './guia.js?v=2';

const raiz = document.documentElement;

// Só monta a versão escolhida; a outra fica para quando a pessoa trocar
function montarVersao() {
  document.querySelectorAll('.mn-guia:not(.pronto)').forEach((guia) => {
    if (!guia.classList.contains('mn-ambos') && guia.dataset.tela !== telaAtual()) return;
    guia.classList.add('pronto');
    montarGuia(guia);
  });
}

try {
  montarCabecalho();
  montarVersao();
  ligarTroca((botao) => {
    montarVersao();
    const guia = botao.closest('section[id]');
    const url = new URL(window.location.href);
    url.searchParams.set('tela', telaAtual());
    if (guia) url.hash = guia.id;
    window.history.replaceState(null, '', url);
  });
  // A montagem muda a altura da página: volta ao guia pedido no endereço
  const pedido = window.location.hash.length > 1 && document.getElementById(decodeURIComponent(window.location.hash.slice(1)));
  if (pedido) pedido.scrollIntoView({ behavior: 'instant' });
  raiz.dataset.montado = 'sim';
} catch (erro) {
  raiz.classList.remove('com-js'); // volta a mostrar as imagens e os passos em texto
  delete raiz.dataset.tela;
  document.querySelectorAll('.mn-demo').forEach((d) => d.remove());
  console.error(erro);
}
