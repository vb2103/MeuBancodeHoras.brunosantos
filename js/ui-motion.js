/**
 * Primitivas leves de transição, erros inline e micro-interações CSS-first.
 * Baseado em transitions-dev sem dependências externas.
 */

export function prefersReducedMotion() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function readCssMs(varName, fallbackMs = 150) {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return fallbackMs;
  const raw = getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
  if (!raw) return fallbackMs;
  const num = parseFloat(raw);
  if (!Number.isFinite(num)) return fallbackMs;
  return raw.endsWith('s') && !raw.endsWith('ms') ? num * 1000 : num;
}

export function renderLucideIcons(root = null) {
  const api = globalThis.window?.lucide;
  if (!api || typeof api.createIcons !== 'function') return;
  if (root && api.icons) {
    api.createIcons({ icons: api.icons, root });
  } else {
    api.createIcons();
  }
}

let modalSequenceCounter = 0;

// Tela de dentro do app (js/telas.js): troca na hora, sem animação, e avisa quem cuida delas
export const SCREEN_EVENT = 'sh-tela';
const isScreen = (el) => el.classList.contains('s-tela');
const announceScreen = (el) => el.dispatchEvent(new CustomEvent(SCREEN_EVENT, { bubbles: true }));

export function isLayerOpen(el) {
  return Boolean(el && !el.classList.contains('hidden') && !el.classList.contains('is-closing'));
}

export function openAnimatedModal(el) {
  if (!el) return;
  if (el._shCloseTimer) {
    clearTimeout(el._shCloseTimer);
    el._shCloseTimer = null;
  }
  const wasOpen = isLayerOpen(el) && (!isScreen(el) || el.classList.contains('is-top'));
  el.dataset.shOpenSeq = String(++modalSequenceCounter);
  el.classList.remove('hidden', 'is-closing');
  if (isScreen(el)) {
    el.classList.add('is-open');
    announceScreen(el);
  } else if (prefersReducedMotion()) {
    el.classList.add('is-open');
  } else {
    el.classList.remove('is-open');
    void el.offsetWidth;
    el.classList.add('is-open');
  }
  // A tela de login é uma página inteira, não uma janela por cima do app
  if (!wasOpen && el.id !== 'authScreen') focusModalTitle(el);
}

// Leva o teclado e o leitor de tela para dentro da janela. Focar o título não abre o teclado do celular;
// quem chamou ainda pode focar um campo logo depois.
function focusModalTitle(el) {
  const titleId = el.getAttribute?.('aria-labelledby');
  const title = titleId ? document.getElementById(titleId) : null;
  if (!title) return;
  title.setAttribute('tabindex', '-1');
  title.focus({ preventScroll: true });
}

export function closeAnimatedModal(el, onHidden = null) {
  if (!el || el.classList.contains('hidden')) {
    if (typeof onHidden === 'function') onHidden();
    return;
  }
  if (el._shCloseTimer) {
    clearTimeout(el._shCloseTimer);
    el._shCloseTimer = null;
  }

  el.classList.remove('is-open');
  if (isScreen(el) || prefersReducedMotion()) {
    el.classList.remove('is-closing');
    el.classList.add('hidden');
    if (isScreen(el)) announceScreen(el);
    if (typeof onHidden === 'function') onHidden();
    return;
  }

  el.classList.add('is-closing');
  const closeMs = readCssMs('--modal-close-dur', 150) + 16;
  el._shCloseTimer = setTimeout(() => {
    el._shCloseTimer = null;
    if (el.classList.contains('is-closing')) {
      el.classList.remove('is-closing');
      el.classList.add('hidden');
    }
    if (typeof onHidden === 'function') onHidden();
  }, closeMs);
}

export function setAccordionOpen(accOrId, isOpen) {
  const acc = typeof accOrId === 'string' ? document.getElementById(accOrId) : accOrId;
  if (!acc) return;
  const openStr = String(Boolean(isOpen));
  acc.setAttribute('data-open', openStr);
  const head = acc.querySelector('.t-acc-head');
  if (head) head.setAttribute('aria-expanded', openStr);
}

export function initAccordions(root = document) {
  if (!root?.querySelectorAll) return;
  root.querySelectorAll('.t-acc').forEach((acc) => {
    const head = acc.querySelector('.t-acc-head');
    if (!head || head.dataset.accBound === '1') return;
    head.dataset.accBound = '1';
    head.addEventListener('click', () => {
      const currentOpen = acc.getAttribute('data-open') === 'true';
      setAccordionOpen(acc, !currentOpen);
    });
  });
}

export function syncSlidingTabs(barEl, activeTabEl, { animate = true } = {}) {
  if (!barEl || !activeTabEl) return;
  const pill = barEl.querySelector('.t-tabs-pill, .t-tabs-underline');
  if (!pill) return;

  const isUnderline = pill.classList.contains('t-tabs-underline');
  const left = activeTabEl.offsetLeft;
  const width = activeTabEl.offsetWidth;
  if (!width) return;

  if (!animate || prefersReducedMotion()) {
    pill.style.transition = 'none';
  }
  pill.style.transform = `translateX(${left}px)`;
  pill.style.width = `${width}px`;
  if (!isUnderline) {
    pill.style.height = `${activeTabEl.offsetHeight}px`;
    pill.style.top = `${activeTabEl.offsetTop}px`;
  }
  if (!animate || prefersReducedMotion()) {
    void pill.offsetWidth;
    pill.style.transition = '';
  }
}

export function initSlidingTabsGroup(barEl, selector, activeFinder, { animate = false } = {}) {
  if (!barEl || typeof activeFinder !== 'function') return;
  const active = activeFinder(barEl);
  if (active) syncSlidingTabs(barEl, active, { animate });

  if (typeof window !== 'undefined' && !barEl._shTabResizeBound) {
    barEl._shTabResizeBound = true;
    window.addEventListener('resize', () => {
      const currentActive = activeFinder(barEl);
      if (currentActive) syncSlidingTabs(barEl, currentActive, { animate: false });
    });
  }
}

export function clearInlineFieldError(wrapOrId) {
  const wrap = typeof wrapOrId === 'string' ? document.getElementById(wrapOrId) : wrapOrId;
  if (!wrap) return;
  if (wrap._revertTimer) {
    clearTimeout(wrap._revertTimer);
    wrap._revertTimer = null;
  }
  wrap.classList.remove('is-error');
  wrap.querySelectorAll('.t-input').forEach((inp) => {
    inp.classList.remove('is-error', 'is-shaking');
    inp.removeAttribute('aria-invalid');
  });
  const msgEl = wrap.querySelector('.t-error-msg');
  if (msgEl) msgEl.textContent = '';
}

export function clearAllInlineErrors(container = document) {
  if (!container?.querySelectorAll) return;
  container.querySelectorAll('.t-input-wrap.is-error').forEach((wrap) => clearInlineFieldError(wrap));
}

export function triggerInlineFieldError(wrapOrId, inputOrId, message, { autoRevertMs = 0, focusInput = true } = {}) {
  const wrap = typeof wrapOrId === 'string' ? document.getElementById(wrapOrId) : wrapOrId;
  const input = typeof inputOrId === 'string'
    ? document.getElementById(inputOrId)
    : (inputOrId || wrap?.querySelector('.t-input'));
  if (!wrap) return;

  const msgEl = wrap.querySelector('.t-error-msg');
  if (msgEl && message) msgEl.textContent = message;

  wrap.classList.add('is-error');
  if (input) {
    input.classList.add('is-error');
    input.setAttribute('aria-invalid', 'true');
    if (!prefersReducedMotion()) {
      input.classList.remove('is-shaking');
      void input.offsetWidth;
      input.classList.add('is-shaking');
      const shakeMs = readCssMs('--shake-dur-a', 80) * 2 + readCssMs('--shake-dur-b', 60) * 2;
      setTimeout(() => input.classList.remove('is-shaking'), shakeMs + 30);
    }
    if (focusInput && typeof input.focus === 'function') {
      input.focus();
    }
  }

  if (wrap.dataset.errorClearBound !== '1') {
    wrap.dataset.errorClearBound = '1';
    const clearHandler = () => clearInlineFieldError(wrap);
    wrap.addEventListener('input', clearHandler);
    wrap.addEventListener('change', clearHandler);
  }

  if (wrap._revertTimer) {
    clearTimeout(wrap._revertTimer);
    wrap._revertTimer = null;
  }
  if (autoRevertMs > 0) {
    wrap._revertTimer = setTimeout(() => clearInlineFieldError(wrap), autoRevertMs);
  }
}

export function setSubtleNumberValue(el, nextText, prevMinutes = null, nextMinutes = null) {
  if (!el) return;
  const prevText = el.dataset.lastValue ?? el.textContent ?? '';
  el.dataset.lastValue = nextText;

  if (
    prefersReducedMotion()
    || prevMinutes === null
    || nextMinutes === null
    || prevMinutes === nextMinutes
    || !prevText
    || prevText.includes('•')
    || nextText.includes('•')
    || prevText.length !== nextText.length
    || el.dataset.skipSubtleOnce === '1'
  ) {
    delete el.dataset.skipSubtleOnce;
    el.classList.remove('is-animating');
    el.textContent = nextText;
    return;
  }

  const dir = nextMinutes > prevMinutes ? 1 : -1;
  el.classList.remove('is-animating');
  el.classList.add('t-subtle-number');
  el.style.setProperty('--subtle-dir', String(dir));

  const frag = document.createDocumentFragment();
  let changedCount = 0;
  for (let i = 0; i < nextText.length; i += 1) {
    const chNew = nextText[i];
    const chOld = prevText[i];
    if (chNew !== chOld) {
      changedCount += 1;
      const slot = document.createElement('span');
      slot.className = 't-subtle-slot';
      const oldSpan = document.createElement('span');
      oldSpan.className = 't-subtle-old';
      oldSpan.setAttribute('aria-hidden', 'true');
      oldSpan.textContent = chOld;
      const newSpan = document.createElement('span');
      newSpan.className = 't-subtle-new';
      newSpan.textContent = chNew;
      slot.append(oldSpan, newSpan);
      frag.appendChild(slot);
    } else {
      frag.appendChild(document.createTextNode(chNew));
    }
  }

  if (!changedCount) {
    el.textContent = nextText;
    return;
  }

  el.replaceChildren(frag);
  void el.offsetWidth;
  el.classList.add('is-animating');

  if (el._subtleTimer) clearTimeout(el._subtleTimer);
  const dur = readCssMs('--subtle-dur', 455) + 40;
  el._subtleTimer = setTimeout(() => {
    el._subtleTimer = null;
    el.classList.remove('is-animating');
    el.textContent = el.dataset.lastValue ?? nextText;
  }, dur);
}

/**
 * Botão Voltar (Android/navegador) fecha a janela aberta em vez de sair do app.
 * Guarda uma entrada no histórico por janela aberta e usa o mesmo caminho do Esc para fechar.
 */
export function initBackButtonClosesLayers() {
  // A tela de login fica de fora: não se fecha com Voltar, senão a pessoa fica presa nela
  const layers = Array.from(document.querySelectorAll('.t-modal:not(#authScreen)'));
  const countOpen = () => layers.filter(isLayerOpen).length;
  const depth = () => window.history.state?.shLayers || 0;
  let waitingBack = null;

  function reconcile() {
    if (waitingBack) return;
    const open = countOpen();
    let current = depth();
    if (open > current) {
      while (current < open) window.history.pushState({ shLayers: ++current }, '');
    } else if (open < current) {
      // Janela fechada pelo X ou fora dela: remove a entrada sobrando
      waitingBack = setTimeout(() => { waitingBack = null; }, 1000);
      window.history.go(open - current);
    }
  }

  window.addEventListener('popstate', () => {
    if (waitingBack) {
      clearTimeout(waitingBack);
      waitingBack = null;
    } else {
      for (let open = countOpen(); open > depth(); open = countOpen()) {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        if (countOpen() >= open) break;
      }
    }
    reconcile();
  });

  const observer = new MutationObserver(() => setTimeout(reconcile, 0));
  layers.forEach((el) => observer.observe(el, { attributes: true, attributeFilter: ['class'] }));
}

/**
 * Teclado do celular: no iPhone e no Chrome do Android ele cobre a parte de baixo sem encolher a página,
 * e o Salvar das janelas ficaria atrás dele. Aqui a janela sobe para o pedaço que continua à vista.
 */
export function initKeyboardRoom() {
  const view = window.visualViewport;
  if (!view) return;
  const layers = Array.from(document.querySelectorAll('.s-janela'));

  function sync() {
    for (const layer of layers) {
      const box = layer.querySelector('.s-caixa');
      const covered = Math.round(layer.getBoundingClientRect().bottom - view.offsetTop - view.height);
      // Menos que isso é a barra do navegador; com a página ampliada ou pouca altura (celular deitado), fica como está
      const isCovered = isLayerOpen(layer) && covered > 120 && view.scale < 1.05 && view.height >= 300;
      const room = isCovered ? `${covered}px` : '';
      if (!box || layer.style.getPropertyValue('padding-bottom') === room) continue;
      if (!isCovered) {
        layer.style.removeProperty('padding-bottom');
        box.style.removeProperty('max-height');
        continue;
      }
      layer.style.setProperty('padding-bottom', room, 'important');
      box.style.setProperty('max-height', `${Math.round(view.height) - 12}px`, 'important');
      if (box.contains(document.activeElement)) document.activeElement.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    }
  }

  view.addEventListener('resize', sync);
  view.addEventListener('scroll', sync);
  document.addEventListener('focusin', sync);
}
