// Segundo código (aplicativo autenticador) para quem ativou a verificação em duas etapas.
import { supabaseClient } from './db.js';
import {
  clearAllInlineErrors,
  closeAnimatedModal,
  openAnimatedModal,
  triggerInlineFieldError
} from './ui-motion.js';

let finish = null;

export const cleanCode = (text) => String(text || '').replace(/\D/g, '').slice(0, 6);

/** A conta tem segundo código e a sessão atual ainda não passou por ele. */
export async function needsSecondStep() {
  const { data, error } = await supabaseClient.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error) throw error;
  return data?.nextLevel === 'aal2' && data.currentLevel !== 'aal2';
}

/** Confere o código no servidor. Devolve '' quando deu certo ou o motivo da recusa. */
export async function checkCode(factorId, text) {
  const code = cleanCode(text);
  if (code.length !== 6) return 'Digite os 6 números do código.';
  // O servidor exige o mesmo endereço de internet nos dois passos; no celular ele pode mudar no meio
  let error = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    ({ error } = await supabaseClient.auth.mfa.challengeAndVerify({ factorId, code }));
    if (error?.code !== 'mfa_ip_address_mismatch') break;
  }
  if (!error) return '';
  if (error.code === 'mfa_ip_address_mismatch') {
    return 'Sua internet mudou durante a conferência. Fique no Wi-Fi ou nos dados móveis e tente de novo.';
  }
  if (error.status === 429) return 'Muitas tentativas seguidas. Espere um minuto e tente de novo.';
  if (error.code === 'mfa_verification_failed' || error.status === 422 || error.status === 400) {
    return 'Código incorreto ou vencido. Use o que está aparecendo agora no aplicativo.';
  }
  return 'Não foi possível conferir o código. Verifique a internet e tente de novo.';
}

export async function getActiveFactor() {
  const { data, error } = await supabaseClient.auth.mfa.listFactors();
  if (error) throw error;
  return (data?.totp || [])[0] || null;
}

export function cancelSecondStep() {
  const modal = document.getElementById('twoStepModal');
  if (modal) closeAnimatedModal(modal);
  const done = finish;
  finish = null;
  done?.(false);
}

/**
 * Pede o segundo código quando a conta tem um. Quem não ativou passa direto.
 * @returns {Promise<boolean>} false quando a pessoa desistiu
 */
export async function passSecondStep(reason) {
  if (!(await needsSecondStep())) return true;
  const factor = await getActiveFactor();
  if (!factor) return true;

  const modal = document.getElementById('twoStepModal');
  const form = document.getElementById('twoStepForm');
  const input = document.getElementById('twoStepCode');
  const submit = document.getElementById('twoStepSubmitBtn');
  if (finish) cancelSecondStep();
  clearAllInlineErrors(modal);
  document.getElementById('twoStepReason').textContent = reason;
  input.value = '';
  submit.disabled = false;

  return new Promise((resolve) => {
    finish = resolve;
    document.getElementById('twoStepCancelBtn').onclick = cancelSecondStep;
    form.onsubmit = async (event) => {
      event.preventDefault();
      if (submit.disabled) return;
      submit.disabled = true;
      const problem = await checkCode(factor.id, input.value)
        .catch(() => 'Não foi possível conferir o código. Verifique a internet e tente de novo.');
      submit.disabled = false;
      if (finish !== resolve) return;
      if (problem) {
        input.value = '';
        triggerInlineFieldError('twoStepCodeWrap', input, problem);
        return;
      }
      finish = null;
      closeAnimatedModal(modal);
      resolve(true);
    };
    openAnimatedModal(modal);
    input.focus();
  });
}
