import { SUPABASE_URL, escapeHtml, getAppRedirectUrl } from './config.js';
import * as db from './db.js';
import {
  evaluatePasswordPolicy,
  mapAuthErrorMessage,
  renderPasswordStrengthUI,
  wirePasswordVisibilityToggle
} from './security.js';
import {
  clearAllInlineErrors,
  closeAnimatedModal,
  openAnimatedModal,
  prefersReducedMotion,
  renderLucideIcons,
  syncSlidingTabs,
  triggerInlineFieldError
} from './ui-motion.js';
import { passSecondStep } from './two-step.js';

// Importação por namespace: logo após uma atualização o aparelho pode ter um db.js antigo,
// e uma importação nomeada que ainda não existe nele impediria o app de abrir.
const { supabaseClient } = db;

// Link de e-mail vencido ou já usado: o Supabase devolve o erro no endereço. Lido na carga, antes de sumir.
function takeLinkErrorFromUrl() {
  const location = globalThis.window?.location;
  if (!location) return false;
  const hash = new URLSearchParams(location.hash.slice(1));
  const query = new URLSearchParams(location.search);
  if (![hash, query].some((p) => p.get('error_code') || p.get('error_description'))) return false;
  ['error', 'error_code', 'error_description'].forEach((key) => query.delete(key));
  const search = query.toString();
  // Espera o Supabase ler o endereço antes de limpar
  globalThis.window.setTimeout(() => {
    globalThis.window.history.replaceState(globalThis.window.history.state, '', `${location.pathname}${search ? `?${search}` : ''}`);
  }, 1500);
  return true;
}

const hasLinkError = takeLinkErrorFromUrl();
const LINK_ERROR_MESSAGE = 'Este link venceu ou já foi usado.';

export function setupAuth({
  onSessionReady,
  onUserUpdated,
  onBeforeLogout,
  onSignedOut,
  onToast,
  onConfirmLinkAccount,
  onEnterGuestMode,
  shouldRestoreGuest,
  canOpenOffline,
  onSessionRestored,
  initialMode = null,
  onAuthModalOpen,
  onDiscardPending
}) {
  const requestedInitialMode = initialMode === 'signup' || initialMode === 'login' || initialMode === 'guest'
    ? initialMode
    : null;
  let authMode = requestedInitialMode === 'signup' ? 'signup' : 'login'; // 'login' | 'signup' | 'reset' | 'update_password'
  let consumedInitialModeRedirect = false;
  let loadedUserId = null;
  let isAuthBusy = false;
  let explicitLogoutInFlight = false;
  let offlineSession = false; // conta aberta só com o que está no aparelho
  let sawAuthEvent = false;

  const authScreen = document.getElementById('authScreen');
  const authAlert = document.getElementById('authAlert');
  const resendBtn = document.getElementById('resendConfirmBtn');
  const tabLogin = document.getElementById('tabAuthLogin');
  const tabSignup = document.getElementById('tabAuthSignup');
  const nameWrap = document.getElementById('authNameWrapper');
  const emailWrap = document.getElementById('authEmailWrapper');
  const emailInput = document.getElementById('authEmail');
  const pwdWrap = document.getElementById('authPasswordWrapper');
  const pwdInput = document.getElementById('authPassword');
  const confirmWrap = document.getElementById('authConfirmPasswordWrapper');
  const confirmInput = document.getElementById('authConfirmPassword');
  const strengthWrap = document.getElementById('authPwdStrengthWrapper');
  const forgotBtn = document.getElementById('forgotPwdBtn');
  const submitBtn = document.getElementById('authSubmitBtn');
  const backBtn = document.getElementById('backToLoginBtn');
  const authTabs = document.getElementById('authTabs');
  const loadingOverlay = document.getElementById('loadingOverlay');

  function showLoadingOverlay() {
    if (!loadingOverlay) return;
    loadingOverlay.classList.remove('hidden', 'is-revealed');
  }

  function revealLoadingOverlay() {
    if (!loadingOverlay || loadingOverlay.classList.contains('hidden')) return;
    if (prefersReducedMotion()) {
      loadingOverlay.classList.add('hidden');
      loadingOverlay.classList.remove('is-revealed');
      return;
    }
    loadingOverlay.classList.add('is-revealed');
    const ms = 240;
    setTimeout(() => {
      loadingOverlay.classList.add('hidden');
      loadingOverlay.classList.remove('is-revealed');
    }, ms);
  }

  const resetPwdToggle = wirePasswordVisibilityToggle(document.getElementById('toggleAuthPwdBtn'), pwdInput);
  const resetConfirmToggle = wirePasswordVisibilityToggle(document.getElementById('toggleAuthConfirmPwdBtn'), confirmInput);

  function getSubmitHtmlForMode(mode) {
    if (mode === 'signup') {
      return '<span>Criar conta</span>';
    }
    if (mode === 'reset') {
      return '<span>Enviar link por e-mail</span>';
    }
    if (mode === 'update_password') {
      return '<span>Salvar nova senha</span>';
    }
    return '<span>Entrar</span>';
  }

  function showAuthAlert(message, type = 'error') {
    authAlert.classList.remove(
      'hidden',
      'bg-rose-50', 'text-rose-800', 'border-rose-200', 'dark:bg-rose-950/60', 'dark:text-rose-200', 'dark:border-rose-800',
      'bg-emerald-50', 'text-emerald-800', 'border-emerald-200', 'dark:bg-emerald-950/60', 'dark:text-emerald-200', 'dark:border-emerald-800',
      'bg-amber-50', 'text-amber-800', 'border-amber-200', 'dark:bg-amber-950/60', 'dark:text-amber-200', 'dark:border-amber-800'
    );
    if (type === 'success') {
      authAlert.classList.add('bg-emerald-50', 'text-emerald-800', 'border-emerald-200', 'dark:bg-emerald-950/60', 'dark:text-emerald-200', 'dark:border-emerald-800');
    } else if (type === 'warning') {
      authAlert.classList.add('bg-amber-50', 'text-amber-800', 'border-amber-200', 'dark:bg-amber-950/60', 'dark:text-amber-200', 'dark:border-amber-800');
    } else {
      authAlert.classList.add('bg-rose-50', 'text-rose-800', 'border-rose-200', 'dark:bg-rose-950/60', 'dark:text-rose-200', 'dark:border-rose-800');
    }
    authAlert.innerHTML = message;
  }

  function updateAuthStrengthFeedback() {
    if (authMode !== 'signup' && authMode !== 'update_password') return;
    const evaluation = evaluatePasswordPolicy(pwdInput.value, { email: emailInput.value });
    renderPasswordStrengthUI(
      {
        barEl: document.getElementById('authPwdStrengthBar'),
        labelEl: document.getElementById('authPwdStrengthLabel'),
        listEl: document.getElementById('authPwdRequirementsList')
      },
      evaluation,
      pwdInput.value.length > 0
    );
  }

  function switchAuthMode(mode) {
    authMode = mode;
    clearAllInlineErrors(authScreen);
    authAlert.classList.add('hidden');
    resendBtn.classList.add('hidden');
    emailWrap.classList.remove('hidden');
    emailInput.required = true;
    forgotBtn?.classList.toggle('hidden', mode !== 'login');

    if (mode === 'login') {
      authTabs.classList.remove('hidden');
      tabLogin.setAttribute('aria-selected', 'true');
      tabSignup.setAttribute('aria-selected', 'false');
      tabLogin.className = 't-tab sh-touch-h44 py-2 rounded-lg text-slate-900 dark:text-white font-semibold';
      tabSignup.className = 't-tab sh-touch-h44 py-2 rounded-lg text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white';
      nameWrap.classList.add('hidden');
      pwdWrap.classList.remove('hidden');
      pwdInput.required = true;
      pwdInput.minLength = 6;
      pwdInput.autocomplete = 'current-password';
      pwdInput.placeholder = 'Sua senha de acesso';
      confirmWrap?.classList.add('hidden');
      if (confirmInput) confirmInput.required = false;
      strengthWrap?.classList.add('hidden');
      backBtn.classList.add('hidden');
    } else if (mode === 'signup') {
      authTabs.classList.remove('hidden');
      tabSignup.setAttribute('aria-selected', 'true');
      tabLogin.setAttribute('aria-selected', 'false');
      tabSignup.className = 't-tab sh-touch-h44 py-2 rounded-lg text-slate-900 dark:text-white font-semibold';
      tabLogin.className = 't-tab sh-touch-h44 py-2 rounded-lg text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white';
      nameWrap.classList.remove('hidden');
      pwdWrap.classList.remove('hidden');
      pwdInput.required = true;
      pwdInput.minLength = 8;
      pwdInput.autocomplete = 'new-password';
      pwdInput.placeholder = 'Mínimo 8 caracteres fortes';
      confirmWrap?.classList.remove('hidden');
      if (confirmInput) confirmInput.required = true;
      strengthWrap?.classList.remove('hidden');
      backBtn.classList.add('hidden');
    } else if (mode === 'reset') {
      authTabs.classList.add('hidden');
      nameWrap.classList.add('hidden');
      pwdWrap.classList.add('hidden');
      pwdInput.required = false;
      confirmWrap?.classList.add('hidden');
      if (confirmInput) confirmInput.required = false;
      strengthWrap?.classList.add('hidden');
      backBtn.classList.remove('hidden');
    } else if (mode === 'update_password') {
      authTabs.classList.add('hidden');
      nameWrap.classList.add('hidden');
      emailWrap.classList.add('hidden');
      emailInput.required = false;
      forgotBtn.classList.add('hidden');
      pwdWrap.classList.remove('hidden');
      pwdInput.required = true;
      pwdInput.minLength = 8;
      pwdInput.autocomplete = 'new-password';
      pwdInput.value = '';
      pwdInput.placeholder = 'Nova senha (mín. 8 caracteres)';
      confirmWrap?.classList.remove('hidden');
      if (confirmInput) {
        confirmInput.required = true;
        confirmInput.value = '';
      }
      strengthWrap?.classList.remove('hidden');
      backBtn.classList.add('hidden');
    }

    if (confirmInput && mode !== 'login') confirmInput.value = '';
    resetPwdToggle?.();
    resetConfirmToggle?.();
    updateAuthStrengthFeedback();
    submitBtn.innerHTML = getSubmitHtmlForMode(mode);
    renderLucideIcons(authScreen);
    if (!authTabs.classList.contains('hidden')) {
      syncSlidingTabs(authTabs, mode === 'signup' ? tabSignup : tabLogin, {
        animate: !authScreen.classList.contains('hidden')
      });
    }
  }

  window.addEventListener('resize', () => {
    if (!authScreen.classList.contains('hidden') && !authTabs.classList.contains('hidden')) {
      syncSlidingTabs(authTabs, authMode === 'signup' ? tabSignup : tabLogin, { animate: false });
    }
  });

  pwdInput.addEventListener('input', updateAuthStrengthFeedback);
  emailInput.addEventListener('input', updateAuthStrengthFeedback);
  tabLogin.addEventListener('click', () => switchAuthMode('login'));
  tabSignup.addEventListener('click', () => switchAuthMode('signup'));
  forgotBtn.addEventListener('click', () => switchAuthMode('reset'));
  backBtn.addEventListener('click', () => switchAuthMode('login'));

  document.getElementById('authForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (isAuthBusy) return;
    clearAllInlineErrors(authScreen);
    authAlert.classList.add('hidden');

    const email = emailInput.value.trim();
    const password = pwdInput.value;
    const confirmPwd = confirmInput?.value || '';
    const fullName = document.getElementById('authName').value.trim();

    if (authMode !== 'update_password' && (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
      triggerInlineFieldError(emailWrap, emailInput, 'Informe um e-mail válido (ex.: voce@empresa.com.br).');
      return;
    }

    if (authMode === 'signup') {
      if (!fullName) {
        triggerInlineFieldError(nameWrap, 'authName', 'Informe seu nome completo para criar a conta.');
        return;
      }
      const policy = evaluatePasswordPolicy(password, { email });
      if (!policy.valid) {
        triggerInlineFieldError(pwdWrap, pwdInput, policy.reason || 'A senha precisa atender aos critérios abaixo.');
        return;
      }
      if (password !== confirmPwd) {
        triggerInlineFieldError(confirmWrap, confirmInput, 'As duas senhas precisam ser iguais.');
        return;
      }
    } else if (authMode === 'update_password') {
      const policy = evaluatePasswordPolicy(password, { email });
      if (!policy.valid) {
        triggerInlineFieldError(pwdWrap, pwdInput, policy.reason || 'A senha precisa atender aos critérios abaixo.');
        return;
      }
      if (password !== confirmPwd) {
        triggerInlineFieldError(confirmWrap, confirmInput, 'As duas senhas precisam ser iguais.');
        return;
      }
    } else if (authMode === 'login' && !password) {
      triggerInlineFieldError(pwdWrap, pwdInput, 'Digite sua senha para entrar.');
      return;
    }

    isAuthBusy = true;
    resendBtn.classList.add('hidden');
    submitBtn.disabled = true;
    submitBtn.innerHTML = '<span class="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></span> Processando...';

    try {
      const redirectTo = getAppRedirectUrl();

      if (authMode === 'login') {
        const { error } = await supabaseClient.auth.signInWithPassword({ email, password });
        if (error) {
          const msg = error.message.toLowerCase();
          if (msg.includes('email not confirmed')) {
            showAuthAlert('<strong>E-mail ainda não confirmado.</strong> Verifique sua caixa de entrada (ou spam) e clique no link enviado antes de entrar.', 'warning');
            resendBtn.classList.remove('hidden');
          } else if (msg.includes('invalid login credentials')) {
            triggerInlineFieldError(pwdWrap, pwdInput, 'E-mail ou senha incorretos. Confira e tente novamente.');
            showAuthAlert('E-mail ou senha incorretos. Verifique seus dados ou use "Esqueci a senha".', 'error');
          } else {
            showAuthAlert(mapAuthErrorMessage(error), 'error');
          }
        }
      } else if (authMode === 'signup') {
        const { error } = await supabaseClient.auth.signUp({
          email,
          password,
          options: {
            emailRedirectTo: redirectTo,
            data: { full_name: fullName }
          }
        });
        if (error) {
          showAuthAlert(mapAuthErrorMessage(error), 'error');
        } else {
          pwdInput.value = '';
          if (confirmInput) confirmInput.value = '';
          switchAuthMode('login');
          // O Supabase responde igual para e-mail já cadastrado; a mensagem vale para os dois casos
          showAuthAlert(
            `<strong>Confira seu e-mail.</strong> Se <strong>${escapeHtml(email)}</strong> ainda não tinha conta, enviamos um link de confirmação (veja também o spam). Se já tinha, entre abaixo ou use “Esqueci a senha”.`,
            'success'
          );
        }
      } else if (authMode === 'reset') {
        const { error } = await supabaseClient.auth.resetPasswordForEmail(email, { redirectTo });
        if (error) {
          showAuthAlert(mapAuthErrorMessage(error), 'error');
        } else {
          showAuthAlert(`Enviamos um link de redefinição para <strong>${escapeHtml(email)}</strong>. Confira também a caixa de spam.`, 'success');
        }
      } else if (authMode === 'update_password') {
        if (!(await passSecondStep('Sua conta tem segundo código. Ele é pedido para trocar a senha.'))) {
          showAuthAlert('A senha não foi alterada: faltou o segundo código.', 'warning');
          return;
        }
        const { data, error } = await supabaseClient.auth.updateUser({ password });
        if (error) {
          showAuthAlert('Erro ao atualizar senha: ' + mapAuthErrorMessage(error), 'error');
        } else {
          pwdInput.value = '';
          if (confirmInput) confirmInput.value = '';
          if (window.location.hash || window.location.search.includes('code=')) {
            window.history.replaceState({}, document.title, window.location.pathname);
          }
          onToast('Senha atualizada');
          switchAuthMode('login');
          if (data?.user) {
            showLoadingOverlay();
            closeAnimatedModal(authScreen);
            loadedUserId = data.user.id;
            await onSessionReady(data.user);
          } else {
            closeAnimatedModal(authScreen);
          }
        }
      }
    } catch {
      showAuthAlert('Falha de conexão ao autenticar. Verifique sua internet e tente novamente.', 'error');
    } finally {
      isAuthBusy = false;
      submitBtn.disabled = false;
      submitBtn.innerHTML = getSubmitHtmlForMode(authMode);
      renderLucideIcons(authScreen);
    }
  });

  resendBtn.addEventListener('click', async () => {
    const email = emailInput.value.trim();
    if (!email) {
      triggerInlineFieldError(emailWrap, emailInput, 'Digite seu e-mail para reenviarmos o link.');
      return;
    }
    const redirectTo = getAppRedirectUrl();
    try {
      const { error } = await supabaseClient.auth.resend({
        type: 'signup',
        email,
        options: { emailRedirectTo: redirectTo }
      });
      if (error) {
        showAuthAlert('Erro ao reenviar: ' + mapAuthErrorMessage(error), 'error');
      } else {
        showAuthAlert(`Novo e-mail de confirmação enviado para <strong>${escapeHtml(email)}</strong>.`, 'success');
        resendBtn.classList.add('hidden');
      }
    } catch {
      showAuthAlert('Erro de rede ao reenviar confirmação.', 'error');
    }
  });

  // Sessão que o Supabase ainda guarda (ninguém saiu), mesmo sem conseguir renová-la agora
  function readStoredSession() {
    try {
      const projectRef = new URL(SUPABASE_URL).hostname.split('.')[0];
      const stored = JSON.parse(localStorage.getItem(`sb-${projectRef}-auth-token`));
      return stored?.user?.id && stored.refresh_token ? stored : null;
    } catch {
      return null;
    }
  }

  async function openOfflineSession(user) {
    offlineSession = true;
    loadedUserId = user.id;
    closeAnimatedModal(authScreen);
    await onSessionReady(user, { offline: true });
  }

  window.addEventListener('online', () => {
    // Renova a sessão assim que a internet volta (dispara TOKEN_REFRESHED)
    if (offlineSession) void supabaseClient.auth.getSession();
  });

  async function performLogout(scope = 'local') {
    if (explicitLogoutInFlight) return false;
    if (typeof onBeforeLogout === 'function') {
      const allowed = await onBeforeLogout(scope);
      if (allowed === false) return false;
    }

    explicitLogoutInFlight = true;
    let signOutFailed = false;
    try {
      const { error } = await supabaseClient.auth.signOut({ scope });
      signOutFailed = Boolean(error);
    } catch {
      signOutFailed = true;
    }
    if (signOutFailed && scope === 'global') {
      // Os outros aparelhos continuam conectados: não fingir que deu certo
      explicitLogoutInFlight = false;
      onToast('Não foi possível sair dos outros aparelhos. Verifique a internet e tente de novo.');
      return false;
    }
    try {
      if (signOutFailed) await supabaseClient.auth.signOut({ scope: 'local' }).catch(() => null);
    } finally {
      await returnToLogin({ clearStorage: true });
      onToast(scope === 'global' ? 'Todas as sessões foram encerradas' : 'Sessão encerrada');
      explicitLogoutInFlight = false;
    }
    return true;
  }

  async function returnToLogin(signedOutOptions) {
    loadedUserId = null;
    offlineSession = false;
    emailInput.value = '';
    const authNameEl = document.getElementById('authName');
    if (authNameEl) authNameEl.value = '';
    pwdInput.value = '';
    if (confirmInput) confirmInput.value = '';
    switchAuthMode('login');
    await onSignedOut(signedOutOptions);
    openAnimatedModal(authScreen);
    requestAnimationFrame(() => syncSlidingTabs(authTabs, tabLogin, { animate: false }));
  }

  /** A conta não existe mais (já conferido): sai sem perguntar nada e explica na tela de entrada. */
  async function leaveDeletedAccount(userId, message) {
    if (explicitLogoutInFlight || loadedUserId !== userId) return;
    explicitLogoutInFlight = true;
    try {
      await supabaseClient.auth.signOut({ scope: 'local' }).catch(() => null);
      await returnToLogin({ deletedUserId: userId });
      showAuthAlert(escapeHtml(message), 'success');
    } finally {
      explicitLogoutInFlight = false;
    }
  }

  authAlert.addEventListener('click', async (event) => {
    if (event.target.closest('[data-discard-pending]') && await onDiscardPending?.()) authAlert.classList.add('hidden');
  });

  document.getElementById('logoutBtn')?.addEventListener('click', () => performLogout('local'));
  document.getElementById('startGuestModeBtn')?.addEventListener('click', () => {
    closeAnimatedModal(authScreen);
    onEnterGuestMode?.();
  });

  if (requestedInitialMode === 'signup' || requestedInitialMode === 'login') {
    switchAuthMode(requestedInitialMode);
  }

  function openAuthModal(targetMode = 'login') {
    switchAuthMode(targetMode);
    onAuthModalOpen?.({ mode: targetMode });
    openAnimatedModal(authScreen);
    requestAnimationFrame(() => syncSlidingTabs(authTabs, targetMode === 'signup' ? tabSignup : tabLogin, { animate: false }));
  }

  let linkErrorShown = false;
  let pendingRecovery = false;
  let markFirstEventHandled;
  const firstEventHandled = new Promise((resolve) => { markFirstEventHandled = resolve; });

  let sessionLoad = null;

  async function handleAuthEvent(event, session) {
    sawAuthEvent = true;
    if ((event === 'PASSWORD_RECOVERY' || (pendingRecovery && event !== 'INITIAL_SESSION')) && session?.user) {
      pendingRecovery = false;
      revealLoadingOverlay();
      onAuthModalOpen?.({ mode: 'update_password' });
      openAnimatedModal(authScreen);
      switchAuthMode('update_password');
      showAuthAlert('Defina sua nova senha forte abaixo para acessar o aplicativo.', 'warning');
      return;
    }

    // Segundo código aceito: a sessão é a mesma, nada a recarregar
    if (event === 'MFA_CHALLENGE_VERIFIED') return;

    if (event !== 'SIGNED_OUT' && !session?.user) {
      // Sessão vencida e sem rede não é "saiu da conta": abre com o que está no aparelho
      const stored = readStoredSession();
      if (offlineSession && stored) return;
      if (stored && !explicitLogoutInFlight && requestedInitialMode !== 'guest' && canOpenOffline?.(stored.user.id)) {
        await openOfflineSession(stored.user);
        return;
      }
    }

    if (offlineSession) {
      offlineSession = false;
      if (session?.user && session.user.id === loadedUserId) {
        setTimeout(() => onSessionRestored?.(session.user), 0);
        return;
      }
    }

    if (event === 'SIGNED_OUT' || !session?.user) {
      loadedUserId = null;
      revealLoadingOverlay();
      if (explicitLogoutInFlight) {
        return;
      }
      if (event !== 'SIGNED_OUT' && !consumedInitialModeRedirect && requestedInitialMode === 'guest') {
        consumedInitialModeRedirect = true;
        onEnterGuestMode?.();
        return;
      }
      if (event !== 'SIGNED_OUT' && shouldRestoreGuest?.() && !requestedInitialMode && !hasLinkError) {
        onEnterGuestMode?.({ restoring: true });
        return;
      }
      if (!consumedInitialModeRedirect && (requestedInitialMode === 'signup' || requestedInitialMode === 'login')) {
        consumedInitialModeRedirect = true;
        switchAuthMode(requestedInitialMode);
      }
      emailInput.value = '';
      pwdInput.value = '';
      if (confirmInput) confirmInput.value = '';
      const signedOutInfo = await onSignedOut({ clearStorage: event === 'SIGNED_OUT', keepPendingSync: true });
      onAuthModalOpen?.({ mode: authMode });
      openAnimatedModal(authScreen);
      requestAnimationFrame(() => syncSlidingTabs(authTabs, authMode === 'signup' ? tabSignup : tabLogin, { animate: false }));
      if (hasLinkError && !linkErrorShown) {
        linkErrorShown = true;
        switchAuthMode('login');
        showAuthAlert(
          `<strong>${LINK_ERROR_MESSAGE}</strong> Para trocar a senha, toque em “Esqueci a senha” e peça outro. Para confirmar o cadastro, digite seu e-mail e toque em “Reenviar”.`,
          'warning'
        );
        resendBtn.classList.remove('hidden');
      }
      const pendingCount = Number(signedOutInfo?.pendingCount) || 0;
      if (event !== 'SIGNED_OUT' && readStoredSession()) {
        showAuthAlert('Não foi possível confirmar sua sessão agora. Verifique a internet e abra o app de novo.', 'warning');
      } else if (pendingCount > 0) {
        showAuthAlert(
          `${pendingCount === 1
            ? 'Há <strong>1 alteração não enviada</strong> guardada neste aparelho.'
            : `Há <strong>${pendingCount} alterações não enviadas</strong> guardadas neste aparelho.`
          } Entre com a mesma conta para sincronizar. Se essa conta foi excluída, <button type="button" data-discard-pending class="sh-touch-h44 font-semibold hover:underline">toque aqui para descartar</button>.`,
          'warning'
        );
      } else if (event === 'SIGNED_OUT') {
        // Sessão encerrada por outro aparelho ou vencida: o servidor não diz qual foi o motivo
        showAuthAlert('Você saiu desta conta. Para continuar, entre de novo. Se ela foi excluída em outro aparelho, não precisa fazer nada.', 'warning');
      }
      return;
    }

    if (event === 'USER_UPDATED' && loadedUserId === session.user.id) {
      onUserUpdated?.(session.user);
      return;
    }

    if (event === 'TOKEN_REFRESHED' && loadedUserId === session.user.id) {
      return;
    }

    if (loadedUserId === session.user.id && event === 'SIGNED_IN') {
      closeAnimatedModal(authScreen);
      return;
    }

    // Ao abrir, chegam dois avisos seguidos da mesma sessão: só carrega de novo se o primeiro falhou
    if (loadedUserId === session.user.id && event === 'INITIAL_SESSION' && (await sessionLoad?.catch(() => false)) !== false) {
      closeAnimatedModal(authScreen);
      return;
    }

    if (hasLinkError && !linkErrorShown) {
      linkErrorShown = true;
      onToast(`${LINK_ERROR_MESSAGE} Você continua na sua conta.`);
    }
    loadedUserId = session.user.id;
    showLoadingOverlay();
    closeAnimatedModal(authScreen);
    sessionLoad = onSessionReady(session.user, { event });
    await sessionLoad;
  }

  supabaseClient.auth.onAuthStateChange(async (event, session) => {
    try {
      await handleAuthEvent(event, session);
    } finally {
      if (event === 'INITIAL_SESSION') markFirstEventHandled();
    }
  });

  // Renovar uma sessão vencida sem rede leva quase meio minuto: não espera isso para mostrar o saldo
  const storedAtStart = readStoredSession();
  if (storedAtStart && !db.linkSession && requestedInitialMode !== 'guest'
    && Number(storedAtStart.expires_at) * 1000 < Date.now() + 90000 && canOpenOffline?.(storedAtStart.user.id)) {
    setTimeout(() => {
      if (!sawAuthEvent && !offlineSession && !loadedUserId) void openOfflineSession(storedAtStart.user);
    }, navigator.onLine === false ? 0 : 5000);
  }

  async function consumeLinkSession() {
    // Espera a tela inicial se montar, senão ela fecharia a pergunta
    await firstEventHandled;
    const failMessage = 'Não foi possível usar este link. Ele pode ter vencido, ou você está sem internet.';
    try {
      const { data, error } = await supabaseClient.auth.getUser(db.linkSession.accessToken);
      if (error || !data?.user) {
        onToast(failMessage);
        return;
      }
      const { data: current } = await supabaseClient.auth.getSession();
      if (current?.session?.user?.id !== data.user.id) {
        if (!(await onConfirmLinkAccount(data.user.email || 'sem e-mail'))) return;
      }
      pendingRecovery = db.linkSession.type === 'recovery';
      const { error: sessionError } = await supabaseClient.auth.setSession({
        access_token: db.linkSession.accessToken,
        refresh_token: db.linkSession.refreshToken
      });
      if (sessionError) {
        pendingRecovery = false;
        onToast(failMessage);
      }
    } catch {
      pendingRecovery = false;
      onToast(failMessage);
    }
  }

  if (db.linkSession) void consumeLinkSession();

  return { switchAuthMode, openAuthModal, performLogout, leaveDeletedAccount, showLoadingOverlay, revealLoadingOverlay, isOfflineSession: () => offlineSession };
}
