// Topo e rodapé das três páginas do site: tema e quem já usa neste aparelho.
// O script curto do alto de cada página marca as mesmas classes antes de ela aparecer; aqui elas são mantidas em dia.
// Nada roda ao ser importado: os testes leem quem usa este arquivo fora do navegador
const raiz = () => document.documentElement;

const guardado = (nome) => {
  try { return localStorage.getItem(nome); } catch { return null; /* navegador sem armazenamento */ }
};

function temSessao() {
  try {
    const dados = JSON.parse(guardado('sb-opctsxkugbljvghcgnvj-auth-token'));
    const sessao = dados && (dados.currentSession || dados.session || dados);
    return Boolean(sessao?.user && (sessao.refresh_token
      || (sessao.access_token && (!sessao.expires_at || Number(sessao.expires_at) * 1000 > Date.now()))));
  } catch {
    return false;
  }
}

function refreshSessionUI() {
  const hasActiveSession = temSessao();
  raiz().classList.toggle('sh-has-session', hasActiveSession);
  raiz().classList.toggle('sh-sem-conta', !hasActiveSession && guardado('saldohoras_guest_active_v1') === '1');
}

const escuroNoAparelho = () => window.matchMedia?.('(prefers-color-scheme: dark)');

function acertarTema() {
  const tema = guardado('saldohoras_theme') || guardado('saldohoras_landing_theme');
  mostrarTema(tema ? tema !== 'light' : Boolean(escuroNoAparelho()?.matches));
}

function mostrarTema(escuro) {
  raiz().classList.toggle('dark', escuro);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', escuro ? '#0b1020' : '#ffffff');
  document.querySelectorAll('.tema').forEach((b) => { b.textContent = escuro ? 'Usar tela clara' : 'Usar tela escura'; });
}

export function montarCabecalho() {
  mostrarTema(raiz().classList.contains('dark'));
  refreshSessionUI();
  document.addEventListener('click', (e) => {
    if (!e.target.closest?.('.tema')) return;
    const escuro = !raiz().classList.contains('dark');
    try { localStorage.setItem('saldohoras_theme', escuro ? 'dark' : 'light'); } catch { /* vale só nesta visita */ }
    mostrarTema(escuro);
  });
  // Mudou em outra aba, no aparelho ou enquanto a pessoa estava no app
  const reler = () => { refreshSessionUI(); acertarTema(); };
  window.addEventListener('storage', reler);
  window.addEventListener('pageshow', (e) => { if (e.persisted) reler(); });
  escuroNoAparelho()?.addEventListener?.('change', acertarTema);
}
