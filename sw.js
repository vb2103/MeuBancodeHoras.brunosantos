const APP_VERSION = '1.3.0';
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
  './assets/landing.css?v=34',
  './assets/app.css?v=37',
  './assets/tailwind.css?v=31',
  './vendor/fonts/fonts.css?v=1',
  './vendor/fonts/inter-5.3.2/inter-latin-wght-normal.woff2',
  './vendor/fonts/jetbrains-mono-5.3.1/jetbrains-mono-latin-wght-normal.woff2',
  './js/config.js',
  './js/time.js',
  './js/cycles.js',
  './js/guest.js',
  './js/pwa.js',
  './js/sync-queue.js',
  './js/rules-catalog.js',
  './js/holidays.js',
  './js/db.js',
  './js/security.js',
  './js/vendor-loader.js',
  './js/ui-motion.js',
  './js/auth.js',
  './js/charts.js',
  './js/export.js',
  './js/export-modal.js',
  './js/modals.js',
  './js/profile.js',
  './js/two-step.js',
  './js/usage.js',
  './js/app.js',
  './js/inicio.js',
  './js/main.js',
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
  './assets/shots/celular-claro-420.webp',
  './assets/shots/celular-claro-640.webp',
  './assets/shots/celular-escuro-420.webp',
  './assets/shots/celular-escuro-640.webp',
  './assets/shots/computador-claro-960.webp',
  './assets/shots/computador-claro-1600.webp',
  './assets/shots/computador-escuro-960.webp',
  './assets/shots/computador-escuro-1600.webp',
  './assets/icons/icon.svg',
  './assets/icons/logo.svg',
  './assets/icons/logo-escuro.svg',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png'
];

async function download(asset) {
  const response = await fetch(new Request(asset, { cache: 'no-cache' }));
  if (!resOk(response)) throw new Error(`Falha ao baixar ${asset} (${response.status})`);
  // Lê o corpo inteiro antes de gravar: conexão cortada no meio também cancela a instalação.
  return new Response(await response.blob(), { status: response.status, headers: response.headers });
}

async function installVersion() {
  const downloaded = await Promise.all(
    APP_SHELL_ASSETS.map(async (asset) => [asset, await download(asset)])
  );
  const cache = await caches.open(CACHE_NAME);
  await Promise.all(downloaded.map(([asset, response]) => cache.put(asset, response)));
  await Promise.all(
    OPTIONAL_ASSETS.map((asset) =>
      download(asset).then((response) => cache.put(asset, response)).catch(() => null)
    )
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(installVersion());
  // Atualiza somente quando o usuário confirmar via Toast "Atualizar" (ou no próximo ciclo de abas fechadas)
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== CACHE_NAME && (k.startsWith('saldohoras-static-') || k.startsWith('saldohoras-shell-')))
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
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
