const APP_VERSION = '1.7.1';
const CACHE_NAME = `saldohoras-static-${APP_VERSION}`;

// Cada versão instalada é um conjunto fechado: os arquivos são baixados juntos na
// instalação e servidos sempre dessa cópia, até a versão seguinte ser ativada.
// Por isso TODA publicação precisa mudar APP_VERSION (aqui e em js/config.js).

// Essenciais: se um só falhar, a versão nova não é instalada e a atual continua valendo.
const APP_SHELL_ASSETS = [
  './',
  './index.html',
  './app.html',
  './manifest.json',
  './assets/landing.css?v=36',
  './assets/app.css?v=43',
  './assets/simples.css?v=3',
  './assets/simples-telas1.css?v=1',
  './assets/simples-telas2.css?v=1',
  './assets/manuais.css?v=4',
  './assets/tailwind.css?v=31',
  './vendor/fonts/fonts.css?v=1',
  './vendor/fonts/inter-5.3.2/inter-latin-wght-normal.woff2',
  './vendor/fonts/jetbrains-mono-5.3.1/jetbrains-mono-latin-wght-normal.woff2',
  './js/config.js',
  './js/time.js',
  './js/cycles.js',
  './js/guest.js',
  './js/pwa.js',
  './js/links.js',
  './js/rule-link.js',
  './js/sync-queue.js',
  './js/rules-catalog.js',
  './js/holidays.js',
  './js/db.js',
  './js/security.js',
  './js/vendor-loader.js',
  './js/telas.js',
  './js/telas1.js',
  './js/telas2.js',
  './js/ui-motion.js',
  './js/auth.js',
  './js/charts.js',
  './js/excluir-conta.js',
  './js/export.js',
  './js/export-modal.js',
  './js/extras.js',
  './js/extras-ui.js',
  './js/messages.js',
  './js/modals.js',
  './js/past-planned.js',
  './js/profile.js',
  './js/push.js',
  './js/quick-entry.js',
  './js/lembrete.js',
  './js/lixeira.js',
  './js/two-step.js',
  './js/usage.js',
  './js/app.js',
  './js/inicio.js',
  './js/cabecalho.js?v=4',
  './js/inicial.js?v=4',
  './js/video.js?v=4',
  './js/guia.js?v=4',
  './js/manuais.js?v=4',
  `./js/main.js?v=${APP_VERSION}`, // o mesmo endereço que js/inicio.js pede
  // Bibliotecas externas guardadas no próprio site (versão na pasta)
  './vendor/lucide/1.81.0/lucide-app.js',
  './vendor/supabase-js/2.119.2/supabase.js',
  './vendor/chart.js/4.4.7/chart.umd.js',
  './vendor/jspdf/2.5.1/jspdf.umd.min.js',
  './vendor/jspdf-autotable/3.8.2/jspdf.plugin.autotable.min.js'
];

// Imagens: a falta delas não impede a instalação.
const OPTIONAL_ASSETS = [
  './assets/og-cover.jpg',
  './assets/shots/anotar-claro-480.webp?v=2',
  './assets/shots/anotar-claro-780.webp?v=2',
  './assets/shots/anotar-escuro-480.webp?v=2',
  './assets/shots/anotar-escuro-780.webp?v=2',
  './assets/shots/somou-claro-480.webp?v=2',
  './assets/shots/somou-claro-780.webp?v=2',
  './assets/shots/somou-escuro-480.webp?v=2',
  './assets/shots/somou-escuro-780.webp?v=2',
  './assets/shots/pediu-claro-480.webp?v=2',
  './assets/shots/pediu-claro-780.webp?v=2',
  './assets/shots/pediu-escuro-480.webp?v=2',
  './assets/shots/pediu-escuro-780.webp?v=2',
  './assets/icons/icon.svg',
  './assets/icons/logo.svg',
  './assets/icons/logo-escuro.svg',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/aviso-96.png'
];

async function download(asset) {
  const response = await fetch(new Request(asset, { cache: 'no-cache' }));
  if (!resOk(response)) throw new Error(`Falha ao baixar ${asset} (${response.status})`);
  // no-cache: o navegador sempre pergunta a esta cópia, em vez de reaproveitar da memória um arquivo da versão anterior
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', 'no-cache');
  // Lê o corpo inteiro antes de gravar: conexão cortada no meio também cancela a instalação.
  return new Response(await response.blob(), { status: response.status, headers });
}

// Logo depois de publicar, a rede do site ainda pode entregar arquivo antigo. Página e configuração
// dizem de que versão são: se não for esta, a instalação para e o navegador tenta de novo mais tarde.
async function checkSameVersion(downloaded) {
  for (const [asset, mark] of [['./app.html', `data-version="${APP_VERSION}"`], ['./js/config.js', `APP_VERSION = '${APP_VERSION}'`]]) {
    const text = await downloaded.find(([name]) => name === asset)[1].clone().text();
    if (!text.includes(mark)) throw new Error(`${asset} ainda é de outra versão`);
  }
}

async function installVersion() {
  const downloaded = await Promise.all(
    APP_SHELL_ASSETS.map(async (asset) => [asset, await download(asset)])
  );
  await checkSameVersion(downloaded);
  const cache = await caches.open(CACHE_NAME);
  await Promise.all(downloaded.map(([asset, response]) => cache.put(asset, response)));
  await Promise.all(
    OPTIONAL_ASSETS.map((asset) =>
      download(asset).then((response) => cache.put(asset, response)).catch(() => null)
    )
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(installVersion().then(async () => {
    // Com o app ou o painel aberto, quem decide a hora de trocar é a tela dele (aviso "Atualizar").
    // Só com páginas do site abertas não há o que perder: troca já, para ninguém ficar vendo a página antiga.
    if (!(await openPages()).some((page) => !isSitePage(page.url))) await self.skipWaiting();
  }));
});

const openPages = () => self.clients.matchAll({ type: 'window', includeUncontrolled: true });

function sitePath(url) {
  const base = new URL('./', self.location).pathname;
  const { pathname } = new URL(url);
  return pathname.startsWith(base) ? pathname.slice(base.length) : null;
}

const isHomePage = (url) => ['', 'index.html'].includes(sitePath(url));
const isSitePage = (url) => isHomePage(url) || /^(manuais\/|quando-vence\/|privacidade\.html$)/.test(sitePath(url) ?? '');

// A inicial aberta com a versão antiga recebe um aviso e decide sozinha (js/inicial.js): só recarrega
// se a pessoa ainda não rolou, tocou, digitou nem abriu vídeo. Senão, fica como está e a próxima visita
// já abre a versão nova. Páginas até a 1.5.2 não entendem o aviso: também só mudam na próxima visita.
const openHomePages = async () => (await openPages()).filter((page) => isHomePage(page.url));

async function tellHomePages() {
  (await openHomePages()).forEach((page) => page.postMessage({ type: 'VERSAO_NOVA' }));
}

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const old = (await caches.keys())
      .filter((k) => k !== CACHE_NAME && (k.startsWith('saldohoras-static-') || k.startsWith('saldohoras-shell-')));
    // Com a inicial antiga ainda na tela, a cópia dela fica até a publicação seguinte: a página pode pedir
    // uma foto ou um arquivo que já saiu do site
    const kept = (await openHomePages()).length ? old.at(-1) : null;
    await Promise.all(old.filter((k) => k !== kept).map((k) => caches.delete(k)));
    await self.clients.claim();
    if (old.length) void tellHomePages(); // na primeira visita não há página antiga
  })());
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

// Aviso de vencimento: chega só a data; o texto é montado aqui para valer mesmo se chegar atrasado
// O aviso junta todas as datas próximas da conta e cita a primeira
function describeExpiry(dateISO, now = new Date()) {
  const [year, month, day] = String(dateISO).split('-').map(Number);
  const days = Math.round((Date.UTC(year, month - 1, day) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
  if (!Number.isFinite(days)) return 'Você tem horas perto de vencer. Abra para ver.';
  if (days < 0) return 'Você tem horas que passaram do prazo. Elas continuam no seu saldo.';
  if (days === 0) return 'Você tem horas que começam a vencer hoje. Abra para agendar a folga.';
  if (days === 1) return 'Você tem horas que começam a vencer amanhã. Abra para agendar a folga.';
  const label = `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}`;
  return `Você tem horas que começam a vencer em ${days} dias, no dia ${label}. Abra para agendar a folga.`;
}

self.addEventListener('push', (event) => {
  let data = null;
  try {
    data = event.data?.json();
  } catch { /* mostra o texto geral */ }
  const reminder = data?.lembrete;
  const title = reminder
    ? (reminder === 'semana' ? 'Fez hora extra nesta semana?' : 'Fez hora extra hoje?')
    : 'Horas perto de vencer';
  event.waitUntil(self.registration.showNotification(title, {
    body: reminder ? 'Toque para anotar.' : describeExpiry(data?.vence),
    lang: 'pt-BR',
    tag: reminder ? 'lembrete' : 'vencimento',
    icon: './assets/icons/icon-192.png',
    badge: './assets/icons/aviso-96.png'
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const shortcut = event.notification.tag === 'lembrete' ? 'ganho' : '';
  event.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const app = open.find((client) => /\/app\.html$/.test(new URL(client.url).pathname));
    if (app) {
      // App já aberto: ele mesmo abre o lançamento, sem recarregar e perder o que estiver na tela
      if (shortcut) app.postMessage({ type: 'ATALHO', shortcut });
      return app.focus();
    }
    return self.clients.openWindow(shortcut ? `./app.html?atalho=${shortcut}` : './app.html');
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  if (request.cache === 'only-if-cached' && request.mode !== 'same-origin') return;

  const url = new URL(request.url);

  // Nunca cachear chamadas autenticadas ou APIs dinâmicas
  if (
    url.hostname.includes('supabase.co')
    || url.hostname.includes('brasilapi.com.br')
    || url.pathname.includes('/rest/v1/')
    || url.pathname.includes('/auth/v1/')
    || request.headers.has('authorization')
  ) {
    return;
  }

  // Manuais (telas e vídeos) e a página de prazo ficam fora da cópia do app: vêm sempre da internet.
  // Sem conexão, essas páginas dão lugar à inicial, que avisa quando era um guia (js/inicial.js).
  if (['./manuais/', './quando-vence/'].some((folder) => url.href.startsWith(new URL(folder, self.location).href))) {
    if (request.mode === 'navigate') {
      const home = url.href.startsWith(new URL('./manuais/', self.location).href) ? './#guias-sem-internet' : './';
      event.respondWith(fetch(request).catch(() => Response.redirect(new URL(home, self.location).href)));
    }
    return;
  }

  if (url.origin === self.location.origin) {
    event.respondWith(serveFromVersion(request, url));
  }
});

// Cache-First sem atualização por arquivo: nunca grava na cópia da versão durante o uso,
// para não misturar arquivos de publicações diferentes.
async function serveFromVersion(request, url) {
  const cache = await caches.open(CACHE_NAME);
  const isNavigation = request.mode === 'navigate' || request.destination === 'document';
  // Em navegação, ?mode=, ?atalho= e ?code= não mudam o documento
  const key = isNavigation ? new URL(url.pathname, self.location.origin).toString() : request;
  const cached = await cache.match(key, { ignoreVary: true });
  if (cached) return cached;
  // Só uma inicial antiga pede o que não está na versão atual (veja activate)
  const previous = !isNavigation && await caches.match(request, { ignoreVary: true });
  if (previous) return previous;

  try {
    return await fetch(request);
  } catch {
    const similar = await cache.match(request, { ignoreSearch: true });
    if (similar) return similar;
    if (!isNavigation) return Response.error();
    const isAppRoute = /\/app\.html$/i.test(url.pathname);
    return (isAppRoute ? await cache.match('./app.html') : ((await cache.match('./index.html')) || (await cache.match('./'))))
      || Response.error();
  }
}

function resOk(response) {
  return Boolean(response && response.ok);
}
