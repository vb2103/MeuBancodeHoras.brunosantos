// Cabeçalho das páginas de manuais e de quando vence: tema, menu, sessão e botão de voltar ao topo.
export function montarCabecalho() {
  const raiz = document.documentElement;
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
