// Lembrete para anotar as horas: a pessoa escolhe os dias da semana e uma hora cheia.
// O envio e o cadastro do aparelho ficam em push.js.
import { needsInstallForPush } from './push.js';
import { clearInlineFieldError, closeAnimatedModal, isLayerOpen, openAnimatedModal, renderLucideIcons, triggerInlineFieldError } from './ui-motion.js';

const DAY_LABELS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const FIRST_CHOICE = { days: [1, 2, 3, 4, 5], hour: 18 };

const formatHour = (hour) => `${String(hour).padStart(2, '0')}:00`;

/** "todos os dias, às 18:00", "seg a sex, às 18:00" ou "seg, qua, às 18:00". */
export function describeReminder({ days, hour }) {
  const names = days.map((day) => DAY_LABELS[day].toLowerCase());
  const inRow = days.length > 2 && days.every((day, i) => !i || day === days[i - 1] + 1);
  let when = names.join(', ');
  if (days.length === 7) when = 'todos os dias';
  else if (inRow) when = `${names[0]} a ${names.at(-1)}`;
  return `${when}, às ${formatHour(hour)}`;
}

export function createReminderPanel({ push, modals, showToast, openInstallGuide }) {
  const byId = (id) => document.getElementById(id);
  const modal = byId('reminderModal');
  const dayButtons = () => [...modal.querySelectorAll('[data-reminder-day]')];
  const readDays = () => dayButtons().filter((btn) => btn.getAttribute('aria-pressed') === 'true')
    .map((btn) => Number(btn.dataset.reminderDay));

  function syncQuestion() {
    const text = readDays().length === 1 ? 'Fez hora extra nesta semana?' : 'Fez hora extra hoje?';
    byId('reminderQuestion').textContent = `A notificação pergunta: “${text}”. O toque abre o lançamento.`;
  }

  function syncMenu() {
    const btn = byId('reminderMenuBtn');
    if (!btn) return;
    btn.classList.toggle('hidden', !push.isReminderAvailable());
    byId('reminderBadge').textContent = push.getReminder() ? 'Ligado' : 'Desligado';
  }

  function open() {
    if (needsInstallForPush()) {
      openInstallGuide();
      showToast('No iPhone, o lembrete só funciona com o app instalado. Instale e ligue por lá.');
      return;
    }
    const current = push.getReminder();
    const { days, hour } = current || FIRST_CHOICE;
    dayButtons().forEach((btn) => btn.setAttribute('aria-pressed', String(days.includes(Number(btn.dataset.reminderDay)))));
    byId('reminderHour').value = String(hour);
    byId('reminderSaveBtn').textContent = current ? 'Salvar' : 'Ligar lembrete';
    byId('reminderOffBtn').classList.toggle('hidden', !current);
    clearInlineFieldError('reminderDaysWrap');
    syncQuestion();
    modals.captureLastFocus();
    openAnimatedModal(modal);
    renderLucideIcons(modal);
  }

  function close() {
    if (!isLayerOpen(modal)) return;
    closeAnimatedModal(modal);
    modals.restoreLastFocus();
  }

  async function apply(change, doneMessage) {
    const buttons = [byId('reminderSaveBtn'), byId('reminderOffBtn')];
    buttons.forEach((btn) => { btn.disabled = true; });
    const result = await change;
    buttons.forEach((btn) => { btn.disabled = false; });
    if (result === 'on' || result === 'off') close();
    showToast({
      on: doneMessage,
      off: doneMessage,
      blocked: 'Os avisos deste app estão bloqueados no aparelho. Libere nas configurações e tente de novo.',
      dismissed: 'O lembrete continua desligado.'
    }[result] || 'Não foi possível mudar o lembrete agora. Verifique a internet e tente de novo.');
  }

  byId('reminderHour').innerHTML = Array.from({ length: 24 }, (_, hour) => `<option value="${hour}">${formatHour(hour)}</option>`).join('');
  modals.registerExternalModal('reminderModal', close);
  byId('closeReminderBtn').addEventListener('click', close);
  modal.addEventListener('click', (event) => {
    if (event.target === modal) return close();
    const day = event.target.closest('[data-reminder-day]');
    if (!day) return undefined;
    day.setAttribute('aria-pressed', String(day.getAttribute('aria-pressed') !== 'true'));
    clearInlineFieldError('reminderDaysWrap');
    return syncQuestion();
  });
  byId('reminderSaveBtn').addEventListener('click', () => {
    const choice = { days: readDays(), hour: Number(byId('reminderHour').value) };
    if (!choice.days.length) {
      triggerInlineFieldError('reminderDaysWrap', dayButtons()[1], 'Escolha pelo menos um dia.');
      return;
    }
    // Chamado direto no toque: o pedido de permissão do navegador exige isso
    void apply(push.setReminder(choice), `Lembrete ligado neste aparelho: ${describeReminder(choice)}.`);
  });
  byId('reminderOffBtn').addEventListener('click', () => void apply(push.clearReminder(), 'Lembrete desligado neste aparelho.'));

  return { open, syncMenu };
}
