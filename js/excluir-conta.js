// Excluir a própria conta. Quem decide e exclui é o banco (migração 017): aqui ficam a janela,
// a confirmação da senha e do código, e a certeza de que a conta saiu mesmo antes de dizer isso.
import { checkCode, getActiveFactors, needsSecondStep } from './two-step.js';
import { wirePasswordVisibilityToggle } from './security.js';
import {
  clearAllInlineErrors,
  closeAnimatedModal,
  isLayerOpen,
  openAnimatedModal,
  renderLucideIcons,
  triggerInlineFieldError
} from './ui-motion.js';

export const ACCOUNT_DELETED = 'Sua conta foi excluída.';
export const ACCOUNT_DELETED_ELSEWHERE = 'Sua conta foi excluída. O que era dela também saiu deste aparelho.';

const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/**
 * A conta ainda existe? 'gone' só quando o serviço de login responde, com todas as letras, que o
 * usuário desta sessão não existe. Falta de rede, servidor fora do ar e sessão vencida são 'unknown'.
 */
export async function checkAccount(client, userId) {
  try {
    const { data } = await client.auth.getSession();
    const session = data?.session;
    if (!userId || session?.user?.id !== userId) return 'unknown';
    const { data: found, error } = await client.auth.getUser(session.access_token);
    if (!error) return found?.user?.id === userId ? 'exists' : 'unknown';
    // O código só chega se o cabeçalho de versão não se perder no caminho; o texto diz a mesma coisa
    const says = error.code === 'user_not_found' || /user from sub claim in jwt does not exist/i.test(error.message || '');
    return error.status === 403 && says ? 'gone' : 'unknown';
  } catch {
    return 'unknown';
  }
}

/** O que aconteceu com o pedido: 'deleted', 'lost' (não dá para saber) ou o código da recusa. */
export function readDeleteAnswer({ data, error, status }) {
  if (!error) return typeof data === 'boolean' ? 'deleted' : 'lost';
  return error.code && status >= 400 && status < 500 ? error.code : 'lost';
}

const REFUSALS = {
  BH003: 'Esta conta administra o app e não pode ser excluída por aqui. Nada foi excluído.',
  PGRST202: 'Não dá para excluir a conta agora. Nada foi excluído. Tente de novo mais tarde.'
};
const OFFLINE_TEXT = 'Para excluir a conta é preciso internet. Nada foi excluído.';
const FAILED_TEXT = 'Não deu para excluir a conta agora. Nada foi excluído. Tente de novo daqui a pouco.';
const UNSURE_TEXT = 'A conexão caiu no meio do pedido e ainda não dá para saber se a conta foi excluída. Quando a internet voltar, o app confere e avisa aqui.';
const STILL_HERE_TEXT = 'A conexão falhou, mas já conferimos: sua conta continua aqui. Tente de novo.';

export function createAccountDeletion(ctx) {
  const byId = (id) => document.getElementById(id);
  const modal = byId('deleteAccountModal');
  const form = byId('deleteAccountForm');
  const password = byId('deleteAccountPassword');
  const code = byId('deleteAccountCode');
  const codeWrap = byId('deleteAccountCodeWrap');
  const submitBtn = byId('deleteAccountSubmitBtn');
  const keepBtn = byId('deleteAccountKeepBtn');
  const alertBox = byId('deleteAccountAlert');
  const entryBtn = byId('profileDeleteAccountBtn');
  const resetToggle = wirePasswordVisibilityToggle(byId('toggleDeleteAccountPwdBtn'), password);
  let busy = false;
  let unsure = false; // o pedido saiu e a resposta não chegou

  const isOffline = () => navigator.onLine === false;
  const showAlert = (text) => {
    alertBox.textContent = text;
    alertBox.classList.toggle('hidden', !text);
    if (text) alertBox.scrollIntoView?.({ block: 'nearest' });
  };

  function syncButton() {
    const codeMissing = !codeWrap.classList.contains('hidden') && !code.value.trim();
    submitBtn.disabled = busy || !password.value || codeMissing;
  }

  function setBusy(value) {
    busy = value;
    submitBtn.textContent = value ? 'Excluindo…' : 'Excluir para sempre';
    form.setAttribute('aria-busy', String(value));
    [password, code, keepBtn, byId('closeDeleteAccountBtn'), byId('deleteAccountCopyBtn')].forEach((el) => { el.disabled = value; });
    syncButton();
  }

  function askCode() {
    codeWrap.classList.remove('hidden');
    syncButton();
  }

  function clearForm() {
    password.value = '';
    code.value = '';
    codeWrap.classList.add('hidden');
    resetToggle?.();
    clearAllInlineErrors(modal);
    showAlert('');
    syncButton();
  }

  function open() {
    if (!ctx.getUser()) return;
    clearForm();
    if (ctx.getUser().factors?.some((factor) => factor.status === 'verified')) askCode();
    if (unsure) showAlert(UNSURE_TEXT);
    else if (isOffline()) showAlert(OFFLINE_TEXT);
    openAnimatedModal(modal);
    renderLucideIcons(modal);
    keepBtn.focus({ preventScroll: true });
    if (unsure) void settleUnsure();
  }

  function close() {
    if (busy || !isLayerOpen(modal)) return;
    clearForm();
    closeAnimatedModal(modal);
    entryBtn.focus();
  }

  /** Confere mais de uma vez: o servidor pode ainda estar terminando o pedido que ficou sem resposta. */
  async function findOut(userId) {
    let answer = 'unknown';
    for (const wait of [1000, 3000]) {
      await pause(wait);
      answer = await checkAccount(ctx.client, userId);
      if (answer === 'gone') break;
    }
    return answer;
  }

  /** Devolve true quando a conta já saiu e não há mais nada a fazer nesta janela. */
  async function settleLost(userId, stillHereText = STILL_HERE_TEXT) {
    const answer = await findOut(userId);
    if (answer === 'gone') {
      await ctx.onDeleted(userId, ACCOUNT_DELETED);
      return true;
    }
    unsure = answer !== 'exists';
    showAlert(unsure ? UNSURE_TEXT : stillHereText);
    return false;
  }

  async function settleUnsure() {
    const userId = ctx.getUser()?.id;
    if (!unsure || busy || !userId || isOffline()) return;
    setBusy(true);
    submitBtn.textContent = 'Conferindo…';
    try {
      await settleLost(userId);
    } finally {
      if (busy) setBusy(false);
    }
  }

  /** Confirma a senha no servidor. Devolve true quando pode seguir. */
  async function confirmPassword(user) {
    const { data, error } = await ctx.client.auth.signInWithPassword({ email: user.email, password: password.value });
    if (!error) {
      if (data?.user?.id === user.id) return true;
      showAlert(FAILED_TEXT); // o e-mail já é de outra conta: não exclui o que não é desta
      return false;
    }
    if (error.status === 429) {
      showAlert('Muitas tentativas seguidas. Espere alguns minutos e tente de novo. Nada foi excluído.');
    } else if (error.code === 'invalid_credentials' || /invalid login credentials/i.test(error.message || '')) {
      // Conta que já saiu por outro aparelho também responde "senha errada"
      if (await checkAccount(ctx.client, user.id) === 'gone') {
        await ctx.onDeleted(user.id, ACCOUNT_DELETED);
        return false;
      }
      setBusy(false);
      password.value = '';
      syncButton();
      triggerInlineFieldError('deleteAccountPwdWrap', password, 'Senha errada. Nada foi excluído.');
    } else {
      showAlert(FAILED_TEXT);
    }
    return false;
  }

  /** Confirma o segundo código, se a conta tiver. Devolve true quando pode seguir. */
  async function confirmCode() {
    if (!(await needsSecondStep())) return true;
    const factors = await getActiveFactors();
    if (!factors.length) return true;
    const problem = code.value.trim()
      ? await checkCode(factors.map((factor) => factor.id), code.value)
      : 'Sua conta pede um segundo código. Digite o código.';
    if (!problem) return true;
    setBusy(false);
    code.value = '';
    askCode();
    triggerInlineFieldError(codeWrap, code, problem);
    return false;
  }

  async function run(user) {
    if (unsure) {
      if (await settleLost(user.id) || unsure) return;
      showAlert('');
    }
    try {
      if (!(await confirmPassword(user)) || !(await confirmCode())) return;
    } catch {
      showAlert(FAILED_TEXT); // o pedido de exclusão ainda não tinha saído
      return;
    }
    unsure = true; // daqui em diante, só uma resposta clara diz o que aconteceu
    const answer = readDeleteAnswer(await Promise.resolve(ctx.client.rpc('bh_excluir_conta')).catch((error) => ({ error })));
    if (answer === 'deleted') {
      await ctx.onDeleted(user.id, ACCOUNT_DELETED);
      return;
    }
    if (answer === 'lost') {
      await settleLost(user.id);
      return;
    }
    unsure = false;
    if (answer === 'BH002') {
      setBusy(false);
      askCode();
      triggerInlineFieldError(codeWrap, code, 'Digite o código para continuar. Nada foi excluído.');
    } else {
      showAlert(REFUSALS[answer] || 'O pedido não foi aceito. Nada foi excluído. Digite a senha e tente de novo.');
    }
  }

  async function submit() {
    const user = ctx.getUser();
    if (busy || submitBtn.disabled || !user?.email) return;
    clearAllInlineErrors(modal);
    showAlert('');
    if (isOffline()) {
      showAlert(unsure ? UNSURE_TEXT : OFFLINE_TEXT);
      return;
    }
    setBusy(true);
    try {
      await run(user);
    } catch {
      showAlert(unsure ? UNSURE_TEXT : FAILED_TEXT);
    } finally {
      if (busy) setBusy(false);
    }
  }

  /** Ao abrir a conta. Sem internet a opção aparece e explica; com o banco sem a função, fica escondida. */
  async function start() {
    const userId = ctx.getUser()?.id;
    entryBtn.classList.add('hidden');
    if (!userId) return;
    let ready = isOffline();
    if (!ready) {
      const { data, error } = await ctx.client.rpc('bh_excluir_conta_pronto');
      ready = error ? ctx.isNetworkError(error) : data === true;
    }
    if (ctx.getUser()?.id === userId) entryBtn.classList.toggle('hidden', !ready);
  }

  /** Saiu da conta: nada desta janela pode sobrar para a próxima pessoa. */
  function reset() {
    unsure = false;
    setBusy(false);
    clearForm();
    closeAnimatedModal(modal);
    entryBtn.classList.add('hidden');
  }

  ctx.registerExternalModal('deleteAccountModal', close);
  entryBtn.addEventListener('click', open);
  keepBtn.addEventListener('click', close);
  byId('closeDeleteAccountBtn').addEventListener('click', close);
  modal.addEventListener('click', (event) => {
    if (event.target === modal) close();
  });
  form.addEventListener('input', syncButton);
  // Enter no campo só leva ao botão: excluir pede um toque nele
  form.addEventListener('submit', (event) => event.preventDefault());
  form.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.target.tagName !== 'INPUT') return;
    event.preventDefault();
    if (!submitBtn.disabled) submitBtn.focus();
  });
  submitBtn.addEventListener('click', () => void submit());
  byId('deleteAccountCopyBtn').addEventListener('click', () => void ctx.downloadCopy());
  window.addEventListener('online', () => void settleUnsure());

  return { start, reset, isBusy: () => busy };
}
