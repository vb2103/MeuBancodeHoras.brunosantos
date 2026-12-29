// Entrada do app: só abre se página e arquivos forem da mesma versão.
//
// Até a 1.1.10, o aparelho atualizava os arquivos um a um. Com a internet falhando no
// meio, ficavam arquivos de duas versões juntos e o app parava no carregamento. Aqui a
// atualização é concluída antes de abrir. Os lançamentos guardados não são tocados.
// O nome é novo de propósito: o aparelho não pode ter uma cópia antiga deste arquivo.

const RETRY_KEY = 'saldohoras_retomada';
const INSTALL_TIMEOUT_MS = 60000;

function showStatus(text, onRetry = null) {
  const overlay = document.getElementById('loadingOverlay');
  const label = overlay?.querySelector('span.text-xs');
  if (!label) return;
  label.textContent = text;
  document.getElementById('bootFallback')?.remove(); // daqui em diante quem avisa é este arquivo
  document.getElementById('bootRetryBtn')?.remove();
  if (!onRetry) return;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.id = 'bootRetryBtn';
  btn.textContent = 'Tentar de novo';
  btn.className = 'shrink-0 whitespace-nowrap min-h-[44px] px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition';
  btn.addEventListener('click', onRetry, { once: true });
  label.insertAdjacentElement('afterend', btn);
  overlay.setAttribute('aria-busy', 'false');
}

function tries(next) {
  try {
    if (next === undefined) return Number(sessionStorage.getItem(RETRY_KEY)) || 0;
    if (next === 0) sessionStorage.removeItem(RETRY_KEY);
    else sessionStorage.setItem(RETRY_KEY, String(next));
  } catch { /* sem sessionStorage: mostra o botão em vez de recarregar sozinho */ }
  return next ?? 1;
}

/** Instala a versão nova inteira e passa a usá-la. Rejeita se não deu para baixar tudo. */
async function installWholeVersion() {
  if (!('serviceWorker' in navigator)) return;
  const reg = await navigator.serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' });
  if (!reg.installing && !reg.waiting) await reg.update();
  const worker = reg.installing || reg.waiting;
  if (!worker) return;

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('tempo esgotado')), INSTALL_TIMEOUT_MS);
    const check = () => {
      if (worker.state === 'installed') worker.postMessage({ type: 'SKIP_WAITING' });
      if (worker.state === 'activated') { clearTimeout(timer); resolve(); }
      if (worker.state === 'redundant') { clearTimeout(timer); reject(new Error('download incompleto')); }
    };
    worker.addEventListener('statechange', check);
    check();
  });
}

/** Queda rápida de internet não precisa de toque: tenta mais duas vezes antes de avisar. */
async function installWithRetries(waits = [2000, 5000]) {
  for (const wait of [...waits, null]) {
    try {
      return await installWholeVersion();
    } catch (err) {
      if (wait === null) throw err;
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
}

async function recover() {
  showStatus('Terminando de atualizar...');
  try {
    await installWithRetries();
    if (tries() < 2) {
      tries(tries() + 1);
      window.location.reload();
      return;
    }
  } catch (err) {
    console.error('Atualização incompleta:', err);
  }
  showStatus('Não deu para abrir. Confira a internet. Seus lançamentos continuam guardados.', () => {
    tries(0);
    void recover();
  });
}

async function start() {
  try {
    const { APP_VERSION } = await import('./config.js');
    if (document.documentElement.dataset.version !== APP_VERSION) throw new Error('página e arquivos de versões diferentes');
    // Endereço próprio por versão: no iPhone, ao recarregar para atualizar, o main.js pedido
    // pelo endereço de sempre voltava da memória com o código antigo, junto dos arquivos novos.
    await import(`./main.js?v=${APP_VERSION}`);
    tries(0);
  } catch (err) {
    console.error('O app não abriu:', err);
    await recover();
  }
}

void start();
