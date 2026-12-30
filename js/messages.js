// Mensagens prontas para o RH. Fica separado de export.js, que só é carregado quando a pessoa exporta algo.
import { formatDateBR, getLeaveStage, getLocalDateISO } from './config.js';
import { getRuleNameForScreen } from './rules-catalog.js';
import { formatDaysForScreen, formatHHMM } from './time.js';

/**
 * Número para o link wa.me, que exige o código do país. Devolve '' se vazio e null se inválido.
 */
export function normalizeWhatsAppNumber(raw) {
  const text = String(raw || '').trim();
  const digits = text.replace(/\D/g, '').replace(/^0+/, '');
  if (!digits) return text ? null : '';
  // Com "+" a pessoa já informou o país
  if (text.startsWith('+')) return digits.length >= 8 && digits.length <= 15 ? digits : null;
  if (digits.length === 10 || digits.length === 11) return `55${digits}`;
  return digits.length >= 12 && digits.length <= 15 ? digits : null;
}

/** Nome informado pela pessoa; "Modo Teste" é só o rótulo do uso sem conta, não assina nada. */
export function getOwnerName(settings) {
  const name = String(settings?.userName || '').trim();
  return name === 'Modo Teste' ? '' : name;
}

export function buildCommunicationTemplates(chronoEntries, settings) {
  const realizedMins = chronoEntries.filter((i) => i.status === 'realized').reduce((s, i) => s + i.deltaMinutes, 0);
  const projectedMins = chronoEntries.reduce((s, i) => s + i.deltaMinutes, 0);
  const hasProjectedDiff = projectedMins !== realizedMins;
  const plannedDebits = chronoEntries.filter((i) => i.status === 'planned' && i.type === 'debit');
  const senderName = getOwnerName(settings);
  const ruleLabel = getRuleNameForScreen(settings);

  const hasPlannedDebits = plannedDebits.length > 0;
  const hasPlannedCredits = chronoEntries.some((i) => i.status === 'planned' && i.type === 'credit');
  const plannedLines = plannedDebits
    .map((p) => `- ${formatDateBR(p.date)}: ${p.title} (${formatHHMM(-p.minutes)})${getLeaveStage(p) === 'approved' ? ', já aprovada' : ''}`)
    .join('\n');
  const balance = (mins) => `${formatHHMM(mins, true)} (${formatDaysForScreen(mins, settings.dailyMinutes)})`;
  const today = formatDateBR(getLocalDateISO());

  const summary = [
    `Saldo em ${today}: ${balance(realizedMins)}`,
    hasPlannedDebits ? `\nFolgas marcadas:\n${plannedLines}` : '',
    hasProjectedDiff ? `${hasPlannedDebits ? '' : '\n'}${hasPlannedCredits ? 'Contando o que está marcado' : 'Contando essas folgas'}, o saldo fica em ${balance(projectedMins)}.` : ''
  ].filter(Boolean).join('\n');
  const needsApproval = plannedDebits.some((p) => getLeaveStage(p) !== 'approved');
  const closing = needsApproval ? 'Podemos confirmar essas datas?' : 'Pode conferir, por favor?';

  const emailText =
    `Olá, tudo bem?

Segue o meu banco de horas.

${summary}

Horas de trabalho por dia: ${formatHHMM(settings.dailyMinutes)} (${ruleLabel}).

${closing}${senderName ? `\n\n${senderName}` : ''}`;

  const whatsappText =
    `Olá! Segue o meu banco de horas.\n\n${summary}\n\n${closing}${senderName ? `\n\n${senderName}` : ''}`;

  return { emailText, whatsappText };
}

export async function copyElementText(elementId) {
  const el = document.getElementById(elementId);
  if (!el) return false;
  const value = el.value ?? '';

  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // Continua para fallback legado
  }

  try {
    el.select();
    el.setSelectionRange(0, value.length);
    return document.execCommand('copy');
  } catch {
    return false;
  }
}
