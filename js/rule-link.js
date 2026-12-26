import { APP_PUBLIC_URL, escapeHtml } from './config.js';
import { buildRuleCode, buildRuleLink, clearPendingRule, describeRule, loadPendingRule, parseRuleCode } from './links.js';
import { closeAnimatedModal, isLayerOpen, openAnimatedModal, renderLucideIcons } from './ui-motion.js';

/** Janela de passar a regra a um colega e de decidir sobre a regra recebida. */
export function setupRuleLink({ modals, getSettings, saveSettings, showToast, copyText }) {
  const el = (id) => document.getElementById(id);
  const modal = el('ruleLinkModal');
  const mainBtn = el('ruleLinkMainBtn');
  const otherBtn = el('ruleLinkOtherBtn');
  let focusBack = null;
  let received = null; // { rule, onChoice } enquanto a pessoa decide

  function open({ title, intro, note, table, main, other }) {
    el('ruleLinkTitle').textContent = title;
    el('ruleLinkIntro').textContent = intro;
    el('ruleLinkNote').textContent = note;
    el('ruleLinkTable').innerHTML = table;
    mainBtn.textContent = main;
    otherBtn.textContent = other;
    otherBtn.classList.toggle('hidden', !other);
    // A janela da regra pode estar aberta por baixo: guarda o foco aqui, sem mexer no dela
    focusBack = document.activeElement;
    openAnimatedModal(modal);
    renderLucideIcons(modal);
  }

  function close() {
    if (!isLayerOpen(modal)) return;
    closeAnimatedModal(modal);
    if (focusBack?.isConnected) focusBack.focus({ preventScroll: true });
  }

  /** Fechar no X, no fundo ou com Esc vale como "Agora não". */
  function decide(used) {
    const choice = received;
    received = null;
    close();
    if (!choice) return;
    clearPendingRule();
    window.setTimeout(() => choice.onChoice(used), 220);
  }

  const row = ([label, ...values]) => `<tr><th scope="row">${escapeHtml(label)}</th>${values.join('')}</tr>`;

  function openShare() {
    const rule = parseRuleCode(buildRuleCode(getSettings()));
    if (!rule) {
      showToast('Confira e salve sua regra antes de passar a um colega.');
      return;
    }
    const canShare = typeof navigator.share === 'function';
    open({
      title: 'Passar minha regra a um colega',
      intro: 'O link leva a regra que está salva agora, e só isto:',
      note: 'Seu nome, e-mail, saldo e lançamentos não vão. Quem abrir escolhe se quer usar.',
      table: `<tbody>${describeRule(rule).map(([label, value]) => row([label, `<td>${escapeHtml(value)}</td>`])).join('')}</tbody>`,
      main: canShare ? 'Enviar link' : 'Copiar link',
      other: canShare ? 'Copiar link' : ''
    });
  }

  async function copyLink() {
    const url = buildRuleLink(getSettings(), APP_PUBLIC_URL);
    const copied = await copyText(url);
    showToast(copied ? 'Link copiado' : url);
    if (copied) close();
  }

  async function shareLink() {
    if (typeof navigator.share !== 'function') return copyLink();
    try {
      await navigator.share({
        title: 'Regra de banco de horas',
        text: 'Esta é a regra de banco de horas que eu uso no SaldoHoras. Abra para ver e decida se serve para você.',
        url: buildRuleLink(getSettings(), APP_PUBLIC_URL)
      });
      close();
    } catch (err) {
      if (err?.name !== 'AbortError') await copyLink();
    }
    return undefined;
  }

  async function useReceived() {
    const { rule } = received;
    mainBtn.disabled = true;
    try {
      if (await saveSettings({ ...getSettings(), ...rule })) decide(true);
    } finally {
      mainBtn.disabled = false;
    }
  }

  /** Mostra a regra recebida, se houver uma esperando. Devolve true se abriu. */
  function offer({ isNew, onChoice }) {
    const rule = loadPendingRule();
    if (!rule) return false;
    const current = describeRule(getSettings());
    const next = describeRule(rule);
    if (!isNew && buildRuleCode(getSettings()) === buildRuleCode(rule)) {
      clearPendingRule();
      showToast('A regra que seu colega passou é igual à sua.');
      return false;
    }
    received = { rule, onChoice };
    const cell = (value, changed) => `<td${changed ? ' class="sh-fd-muda"' : ''}>${escapeHtml(value)}${changed ? '<span class="sr-only"> (diferente)</span>' : ''}</td>`;
    open({
      title: 'Um colega passou esta regra',
      intro: isNew ? 'Confira se ela é igual à do seu acordo.' : 'Compare com a sua antes de escolher.',
      note: isNew
        ? 'Você pode mudar depois em Regra e jornada.'
        : 'Se você usar, ela vale para os próximos lançamentos. O que já está anotado não muda.',
      table: isNew
        ? `<tbody>${next.map(([label, value]) => row([label, cell(value)])).join('')}</tbody>`
        : `<thead><tr><td></td><th scope="col">A sua</th><th scope="col">Do colega</th></tr></thead><tbody>${next
          .map(([label, value], i) => row([label, cell(current[i][1]), cell(value, value !== current[i][1])])).join('')}</tbody>`,
      main: 'Usar esta regra',
      other: 'Agora não'
    });
    return true;
  }

  mainBtn.addEventListener('click', () => (received ? useReceived() : shareLink()));
  otherBtn.addEventListener('click', () => (received ? decide(false) : copyLink()));
  el('closeRuleLinkBtn').addEventListener('click', () => decide(false));
  modal.addEventListener('click', (e) => { if (e.target === modal) decide(false); });
  modals.registerExternalModal('ruleLinkModal', () => decide(false));
  el('shareRuleBtn').addEventListener('click', openShare);

  return { offer };
}
