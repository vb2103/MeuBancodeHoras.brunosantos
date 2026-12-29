// As telas de dentro do app (class="s-tela", dentro do <main>). O Início fica sempre embaixo;
// as outras abrem por cima dele e só a última aberta aparece. Abrem e fecham pelas mesmas
// funções das janelas, por isso Esc e o Voltar do celular valem para todas.
import { SCREEN_EVENT, closeAnimatedModal, isLayerOpen, openAnimatedModal, renderLucideIcons } from './ui-motion.js';

export const HOME = 'inicio';
const HOME_PANEL = 'tabPanel-extrato';

const byId = (id) => document.getElementById(id);
const screens = () => [...document.querySelectorAll('.s-tela')];
const openHooks = new Map();
const openers = new Map(); // telas que já existiam como janela e têm preparo próprio ao abrir

let topScreen = null; // null: Início à vista
let homeScroll = 0;
let closeLayer = null;

export const isScreenOpen = (id) => isLayerOpen(byId(id));

/** A tela à vista, ou null no Início. */
export const getTopScreen = () => topScreen;

/** Roda toda vez que a tela abre, antes de ela aparecer. */
export function onScreenOpen(id, fn) {
  openHooks.set(id, [...(openHooks.get(id) || []), fn]);
}

/** Tela com função própria de abrir (ex.: Feriados busca a lista). openScreen passa a usá-la. */
export function setScreenOpener(id, fn) {
  openers.set(id, fn);
}

export function openScreen(id) {
  if (openers.has(id)) return openers.get(id)();
  const el = byId(id);
  openAnimatedModal(el);
  renderLucideIcons(el);
  return undefined;
}

export function closeScreen(id) {
  if (isScreenOpen(id)) closeLayer(id);
}

/** Fecha todas as telas de dentro e mostra o Início. */
export function goHome() {
  screens().filter(isLayerOpen)
    .sort((a, b) => Number(b.dataset.shOpenSeq) - Number(a.dataset.shOpenSeq))
    .forEach((el) => closeLayer(el.id));
}

/** Vai direto a uma tela pela barra ou pelo menu do alto, sem empilhar por cima das outras. */
export function goToScreen(id) {
  if (id === topScreen?.id) {
    window.scrollTo(0, 0);
    return undefined;
  }
  goHome();
  if (id !== HOME) return openScreen(id);
  window.scrollTo({ top: 0, behavior: 'instant' });
  return focusTitle(byId(HOME_PANEL));
}

function focusTitle(root) {
  const title = root?.querySelector('h1');
  if (!title) return;
  title.setAttribute('tabindex', '-1');
  title.focus({ preventScroll: true });
}

const isVisible = (el) => Boolean(el?.isConnected && el.getClientRects().length);

// Botões cheios da tela: com um deles à vista, o "+ Anotar" da barra fica mais claro
function syncMainAction() {
  const current = topScreen || byId(HOME_PANEL);
  document.body.classList.toggle('tem-principal', current?.hasAttribute('data-principal') || false);
}

function syncNavigation() {
  const id = topScreen?.id || HOME;
  document.querySelectorAll('[data-abre-tela]').forEach((btn) => {
    const target = btn.dataset.abreTela;
    // Na barra de baixo, "Mais" fica marcado em todas as telas de dentro
    const isCurrent = target === id || (btn.id === 'mobileNavMoreBtn' && Boolean(topScreen));
    if (isCurrent) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  });
}

function handleScreenChange(event) {
  const el = event.target;
  const isOpening = isLayerOpen(el);
  const previous = topScreen;
  topScreen = screens().filter(isLayerOpen)
    .sort((a, b) => Number(b.dataset.shOpenSeq) - Number(a.dataset.shOpenSeq))[0] || null;

  if (isOpening) {
    if (previous !== el) {
      el._shOpener = document.activeElement;
      if (previous) previous._shScroll = window.scrollY;
      else homeScroll = window.scrollY;
    }
    (openHooks.get(el.id) || []).forEach((fn) => fn());
  }

  screens().forEach((screen) => screen.classList.toggle('is-top', screen === topScreen));
  document.body.classList.toggle('tem-tela', Boolean(topScreen));
  syncNavigation();
  syncMainAction();
  if (previous === topScreen) return;
  // Direto no lugar: a rolagem suave da página faria a tela nova passar deslizando
  window.scrollTo({ top: isOpening ? 0 : (topScreen ? topScreen._shScroll : homeScroll) || 0, behavior: 'instant' });

  if (!isOpening) {
    const opener = el._shOpener;
    el._shOpener = null;
    // Depois de quem fechou terminar: se o foco se perdeu, volta ao botão que abriu a tela
    queueMicrotask(() => {
      const active = document.activeElement;
      if (active && active !== document.body && isVisible(active)) return;
      if (isVisible(opener) && opener !== document.body) opener.focus({ preventScroll: true });
      else focusTitle(topScreen || byId(HOME_PANEL));
    });
  }
}

export function initScreens({ closeLayer: close, registerLayer }) {
  closeLayer = close;
  // Sem isto o navegador mexe na rolagem quando o Voltar fecha uma tela
  if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual';
  document.addEventListener(SCREEN_EVENT, handleScreenChange);
  screens().filter((el) => el.id.startsWith('tabPanel-')).forEach((el) => {
    registerLayer(el.id, () => closeAnimatedModal(el));
  });
  document.addEventListener('click', (event) => {
    const nav = event.target.closest('[data-abre-tela]');
    if (nav) return void goToScreen(nav.dataset.abreTela);
    // Linha do Mais: entra na tela, e o Voltar traz de volta para cá
    const row = event.target.closest('[data-entra-tela]');
    if (row) return void openScreen(row.dataset.entraTela);
    const back = event.target.closest('[data-fechar-tela]');
    if (back) return void closeLayer(back.closest('.s-tela').id);
    // Parte que abre e fecha: <button data-dobra="idDoCorpo" aria-expanded="false">
    const fold = event.target.closest('[data-dobra]');
    if (fold) setFoldOpen(fold, fold.getAttribute('aria-expanded') !== 'true');
    return undefined;
  });
  byId('brandHomeBtn').addEventListener('click', () => goToScreen(HOME));
  const observer = new MutationObserver(syncMainAction);
  [byId(HOME_PANEL), ...screens()].forEach((el) => observer.observe(el, { attributes: true, attributeFilter: ['data-principal'] }));
  syncNavigation();
  syncMainAction();
}

/** Abre ou fecha uma dobra (button[data-dobra]). */
export function setFoldOpen(button, isOpen) {
  button.setAttribute('aria-expanded', String(isOpen));
  byId(button.dataset.dobra).classList.toggle('hidden', !isOpen);
}
