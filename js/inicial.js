// Página inicial: vídeo no lugar da capa, a dúvida pedida pelo endereço e a troca de versão.
import { montarCabecalho } from './cabecalho.js?v=5';
import { AVISO_SEM_VIDEO, criarVideo, tocar } from './video.js?v=5';

let mexeu = false; // a pessoa já rolou, tocou, digitou ou abriu algo

montarCabecalho();

document.querySelectorAll('.video').forEach((capa) => {
  // Sem internet a capa não existe: fica a moldura com o botão, sem ícone de imagem quebrada
  const imagem = capa.querySelector('img');
  imagem.addEventListener('error', () => { imagem.hidden = true; });

  capa.addEventListener('click', (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    const caixa = capa.parentElement;
    caixa.querySelector('.falhou')?.remove();
    const quadro = document.createElement('div');
    quadro.className = capa.className.replace('video', '').trim();
    const { video, legenda } = criarVideo(capa, () => {
      const aviso = document.createElement('p');
      aviso.className = 'falhou peq';
      aviso.setAttribute('role', 'status');
      aviso.textContent = AVISO_SEM_VIDEO;
      legenda.remove();
      caixa.classList.remove('tocando');
      quadro.replaceWith(capa);
      capa.after(aviso);
      capa.focus({ preventScroll: true });
    });
    quadro.append(video);
    capa.replaceWith(quadro);
    caixa.classList.add('tocando');
    quadro.after(legenda);
    legenda.classList.add(quadro.classList.contains('v-pc') ? 'v-pc' : 'v-cel');
    tocar(video);
    // Aberto, o vídeo é mais alto que a capa. À vista ficam ele e o botão da legenda; se não couberem os dois, ele
    legenda.scrollIntoView({ block: 'nearest' });
    quadro.scrollIntoView({ block: 'nearest' });
    // Girou o celular: a página muda de altura e, no Safari e no Firefox, o vídeo ficaria longe da tela e pararia
    window.matchMedia?.('(orientation: portrait)').addEventListener?.('change', () => {
      if (!video.paused) quadro.scrollIntoView({ block: 'nearest' });
    });
  });
});

// Os guias não ficam guardados no aparelho. Sem internet, a página diz isso em vez de abrir outra coisa.
// Com o app instalado, quem percebe é o sw.js, que manda para #guias-sem-internet.
function avisarSemInternet() {
  const aviso = document.querySelector('.sem-rede');
  aviso.textContent = 'Sem internet, os guias não abrem. Conecte-se e tente de novo.';
  aviso.scrollIntoView({ block: 'center' });
}
document.addEventListener('click', (e) => {
  if (navigator.onLine !== false || !e.target.closest?.('a[href*="manuais/#"], a[href$="manuais/"]')) return;
  e.preventDefault();
  avisarSemInternet();
});
if (window.location.hash === '#guias-sem-internet') {
  window.history.replaceState(null, '', window.location.pathname);
  avisarSemInternet();
}

// #instalar é uma dúvida: quem chega por esse endereço já a encontra aberta
function abrirPedida() {
  if (window.location.hash !== '#instalar') return;
  const duvida = document.getElementById('instalar');
  duvida.open = true;
  duvida.scrollIntoView();
}
abrirPedida();
window.addEventListener('hashchange', abrirPedida);

// Saiu versão nova com a página aberta: só recarrega se a pessoa ainda não começou a usar.
// Se já começou, nada muda agora e a próxima visita abre a nova.
const marcar = () => { mexeu = true; };
['pointerdown', 'keydown', 'wheel', 'touchstart', 'click'].forEach((t) => window.addEventListener(t, marcar, { capture: true, passive: true, once: true }));
window.addEventListener('scroll', marcar, { passive: true, once: true });
navigator.serviceWorker?.addEventListener('message', ({ data }) => {
  if (data?.type === 'VERSAO_NOVA' && !mexeu && window.scrollY === 0) window.location.reload();
});
