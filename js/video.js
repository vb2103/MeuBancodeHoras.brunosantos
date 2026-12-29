// Vídeo dos guias, na página inicial e em manuais/. A capa é um link para o arquivo:
// sem JavaScript ela abre o vídeo; com ele, o vídeo toca ali mesmo. Só no toque algo é baixado.

// capa: o link, com data-legenda (arquivo .vtt) e data-nome ou aria-label.
// Devolve o vídeo e o botão de legenda; quem chama escolhe onde pôr cada um.
export function criarVideo(capa, aoFalhar) {
  const video = document.createElement('video');
  video.controls = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.poster = capa.dataset.capa || capa.querySelector('img')?.src || '';
  video.setAttribute('aria-label', capa.dataset.nome || capa.getAttribute('aria-label') || 'Vídeo do guia');
  video.src = capa.href;
  video.addEventListener('error', () => aoFalhar?.());

  const legenda = document.createElement('button');
  legenda.type = 'button';
  legenda.className = 'bt-3 legenda';
  legenda.textContent = 'Ligar legenda';
  legenda.hidden = !capa.dataset.legenda;
  if (capa.dataset.legenda) {
    const faixa = document.createElement('track');
    faixa.kind = 'captions';
    faixa.srclang = 'pt-BR';
    faixa.label = 'Português';
    faixa.src = capa.dataset.legenda;
    video.append(faixa);
    const trilha = faixa.track;
    legenda.addEventListener('click', () => { trilha.mode = trilha.mode === 'showing' ? 'disabled' : 'showing'; });
    // A legenda também pode ser ligada no menu do próprio vídeo: o botão acompanha
    video.textTracks.addEventListener?.('change', () => {
      legenda.textContent = trilha.mode === 'showing' ? 'Desligar legenda' : 'Ligar legenda';
    });
  }

  // A voz não continua quando o vídeo sai da tela. No iPhone, a tela cheia e a janelinha flutuante são do próprio
  // vídeo e não aparecem em fullscreenElement: ali a página fica escondida, mas a pessoa está assistindo
  const foraDaPagina = () => document.fullscreenElement || (video.webkitPresentationMode ?? 'inline') !== 'inline';
  if (window.IntersectionObserver) {
    new IntersectionObserver((entradas) => {
      if (!entradas[entradas.length - 1].isIntersecting && !foraDaPagina()) video.pause();
    }).observe(video);
  }
  return { video, legenda };
}

export function tocar(video) {
  video.focus({ preventScroll: true });
  video.play()?.catch(() => { /* o navegador pediu outro toque: os controles estão à vista */ });
}

export const AVISO_SEM_VIDEO = 'O vídeo não abriu. Confira a internet e toque de novo.';
