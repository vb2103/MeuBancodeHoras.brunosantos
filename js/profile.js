import { getAppRedirectUrl } from './config.js';
import { supabaseClient } from './db.js';
import { getActiveRuleSummary } from './rules-catalog.js';
import {
  evaluatePasswordPolicy,
  formatAuthTimestampBR,
  getUserInitials,
  mapAuthErrorMessage,
  renderPasswordStrengthUI,
  wirePasswordVisibilityToggle
} from './security.js';
import { formatHHMM } from './time.js';
import { passSecondStep } from './two-step.js';
import { runWithButtonLoading } from './modals.js';
import {
  clearAllInlineErrors,
  closeAnimatedModal,
  openAnimatedModal,
  renderLucideIcons,
  syncSlidingTabs,
  triggerInlineFieldError
} from './ui-motion.js';

export function createProfileManager(ctx) {
  let activeTab = 'perfil';

  const modal = document.getElementById('profileModal');
  const alertBox = document.getElementById('profileAlert');
  const nameWrap = document.getElementById('profileNameWrap');
  const nameInput = document.getElementById('profileNameInput');
  const newEmailWrap = document.getElementById('profileNewEmailWrap');
  const newEmailInput = document.getElementById('profileNewEmail');
  const emailPwdWrap = document.getElementById('profileEmailPwdWrap');
  const emailPwdInput = document.getElementById('profileEmailPassword');
  const curPwdWrap = document.getElementById('profileCurrentPwdWrap');
  const curPwdInput = document.getElementById('profileCurrentPassword');
  const newPwdWrap = document.getElementById('profileNewPwdWrap');
  const newPwdInput = document.getElementById('profileNewPassword');
  const confirmPwdWrap = document.getElementById('profileConfirmPwdWrap');
  const confirmPwdInput = document.getElementById('profileConfirmPassword');
  const pwdMatchHint = document.getElementById('profilePwdMatchHint');

  const resetEmailPwdToggle = wirePasswordVisibilityToggle(
    document.getElementById('toggleProfileEmailPwdBtn'),
    emailPwdInput
  );
  const resetCurPwdToggle = wirePasswordVisibilityToggle(
    document.getElementById('toggleProfileCurrentPwdBtn'),
    curPwdInput
  );
  const resetNewPwdToggle = wirePasswordVisibilityToggle(
    document.getElementById('toggleProfileNewPwdBtn'),
    newPwdInput
  );
  const resetConfirmPwdToggle = wirePasswordVisibilityToggle(
    document.getElementById('toggleProfileConfirmPwdBtn'),
    confirmPwdInput
  );

  function showProfileAlert(message, type = 'info') {
    alertBox.classList.remove(
      'hidden',
      'bg-rose-50', 'text-rose-800', 'border-rose-200', 'dark:bg-rose-950/60', 'dark:text-rose-200', 'dark:border-rose-800',
      'bg-emerald-50', 'text-emerald-800', 'border-emerald-200', 'dark:bg-emerald-950/60', 'dark:text-emerald-200', 'dark:border-emerald-800',
      'bg-amber-50', 'text-amber-800', 'border-amber-200', 'dark:bg-amber-950/60', 'dark:text-amber-200', 'dark:border-amber-800',
      'bg-sky-50', 'text-sky-800', 'border-sky-200', 'dark:bg-sky-950/60', 'dark:text-sky-200', 'dark:border-sky-800'
    );
    if (type === 'success') {
      alertBox.classList.add('bg-emerald-50', 'text-emerald-800', 'border-emerald-200', 'dark:bg-emerald-950/60', 'dark:text-emerald-200', 'dark:border-emerald-800');
    } else if (type === 'error') {
      alertBox.classList.add('bg-rose-50', 'text-rose-800', 'border-rose-200', 'dark:bg-rose-950/60', 'dark:text-rose-200', 'dark:border-rose-800');
    } else if (type === 'warning') {
      alertBox.classList.add('bg-amber-50', 'text-amber-800', 'border-amber-200', 'dark:bg-amber-950/60', 'dark:text-amber-200', 'dark:border-amber-800');
    } else {
      alertBox.classList.add('bg-sky-50', 'text-sky-800', 'border-sky-200', 'dark:bg-sky-950/60', 'dark:text-sky-200', 'dark:border-sky-800');
    }
    alertBox.textContent = message;
  }

  function clearProfileAlert() {
    alertBox.classList.add('hidden');
    alertBox.textContent = '';
  }

  function clearSensitiveInputs() {
    emailPwdInput.value = '';
    curPwdInput.value = '';
    newPwdInput.value = '';
    confirmPwdInput.value = '';
    resetEmailPwdToggle?.();
    resetCurPwdToggle?.();
    resetNewPwdToggle?.();
    resetConfirmPwdToggle?.();
    refreshPasswordFeedback();
  }

  function refreshPasswordFeedback() {
    const user = ctx.getUser();
    const val = newPwdInput.value;
    const evaluation = evaluatePasswordPolicy(val, {
      email: user?.email || '',
      currentPassword: curPwdInput.value
    });

    renderPasswordStrengthUI(
      {
        barEl: document.getElementById('profilePwdStrengthBar'),
        labelEl: document.getElementById('profilePwdStrengthLabel'),
        listEl: document.getElementById('profilePwdRequirementsList')
      },
      evaluation,
      val.length > 0
    );

    const confirmVal = confirmPwdInput.value;
    if (!confirmVal) {
      pwdMatchHint.textContent = '';
      pwdMatchHint.className = 'text-xs min-h-[1rem]';
    } else if (val === confirmVal) {
      pwdMatchHint.textContent = 'As senhas coincidem ✓';
      pwdMatchHint.className = 'text-xs font-medium text-emerald-700 dark:text-emerald-400 min-h-[1rem]';
    } else {
      pwdMatchHint.textContent = 'A confirmação não coincide com a nova senha';
      pwdMatchHint.className = 'text-xs font-medium text-rose-600 dark:text-rose-400 min-h-[1rem]';
    }
  }

  function switchTab(tabName) {
    activeTab = tabName;
    clearProfileAlert();
    clearAllInlineErrors(modal);
    const tabsBar = document.getElementById('profileTabs');
    ['perfil', 'seguranca'].forEach((t) => {
      document.getElementById(`profilePanel-${t}`).classList.toggle('hidden', t !== tabName);
      const btn = document.getElementById(`profileTabBtn-${t}`);
      const selected = t === tabName;
      btn.setAttribute('aria-selected', String(selected));
      btn.className = selected
        ? 'profile-tab-btn t-tab sh-touch-h44 px-3.5 py-2 text-xs font-semibold rounded-lg text-slate-900 dark:text-white'
        : 'profile-tab-btn t-tab sh-touch-h44 px-3.5 py-2 text-xs font-medium rounded-lg text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white';
    });
    const activeBtn = document.getElementById(`profileTabBtn-${tabName}`);
    if (tabsBar && activeBtn && !modal.classList.contains('hidden')) {
      syncSlidingTabs(tabsBar, activeBtn, { animate: true });
    }
  }

  function syncProfileHeaderSummary() {
    const user = ctx.getUser();
    const settings = ctx.getSettings();
    const displayName = settings.userName || user?.user_metadata?.full_name || user?.email?.split('@')[0] || 'Usuário';

    document.getElementById('profileModalAvatar').textContent = getUserInitials(displayName, user?.email || '');
    document.getElementById('profileModalDisplayName').textContent = displayName;
    document.getElementById('profileModalEmail').textContent = user?.email || '—';
    const hiddenUserEl = document.getElementById('profileUsernameHidden');
    if (hiddenUserEl) hiddenUserEl.value = user?.email || '';

    const statusBadge = document.getElementById('profileEmailStatusBadge');
    const isConfirmed = Boolean(user?.email_confirmed_at || user?.confirmed_at);
    statusBadge.textContent = isConfirmed ? 'E-mail verificado' : 'Aguardando confirmação';
    statusBadge.className = isConfirmed
      ? 'px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
      : 'px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300';

    document.getElementById('profileCreatedAt').textContent = formatAuthTimestampBR(user?.created_at);
    document.getElementById('profileLastLoginAt').textContent = formatAuthTimestampBR(user?.last_sign_in_at);
    document.getElementById('profileRuleSummary').textContent =
      `${getActiveRuleSummary(settings)} (${settings.stateUf || 'SP'}) • ${formatHHMM(settings.dailyMinutes)}/dia`;
  }

  function openProfileModal(defaultTab = 'perfil') {
    // Sem conta não há perfil: o "Sair" desta tela apagaria dados do aparelho
    if (!ctx.getUser()) return;
    ctx.captureLastFocus();
    clearAllInlineErrors(modal);
    syncProfileHeaderSummary();
    const settings = ctx.getSettings();
    nameInput.value = settings.userName || '';
    newEmailInput.value = '';
    clearSensitiveInputs();
    openAnimatedModal(modal);
    switchTab(defaultTab);
    const tabsBar = document.getElementById('profileTabs');
    requestAnimationFrame(() => {
      syncSlidingTabs(tabsBar, document.getElementById(`profileTabBtn-${defaultTab}`), { animate: false });
    });
    renderLucideIcons(modal);
    if (window.innerWidth >= 768) {
      if (defaultTab === 'seguranca') curPwdInput.focus();
      else nameInput.focus();
    }
  }

  function closeProfileModal() {
    clearSensitiveInputs();
    clearProfileAlert();
    clearAllInlineErrors(modal);
    closeAnimatedModal(modal);
    ctx.restoreLastFocus();
  }

  window.addEventListener('resize', () => {
    if (!modal.classList.contains('hidden')) {
      syncSlidingTabs(document.getElementById('profileTabs'), document.getElementById(`profileTabBtn-${activeTab}`), { animate: false });
    }
  });

  ctx.registerExternalModal('profileModal', closeProfileModal);

  document.getElementById('closeProfileModalBtn').addEventListener('click', closeProfileModal);
  document.getElementById('closeProfileFooterBtn').addEventListener('click', closeProfileModal);
  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeProfileModal();
  });

  document.querySelectorAll('.profile-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.profileTab));
  });

  document.getElementById('profileOpenSettingsBtn').addEventListener('click', () => {
    closeProfileModal();
    ctx.openSettingsModal();
  });

  curPwdInput.addEventListener('input', refreshPasswordFeedback);
  newPwdInput.addEventListener('input', refreshPasswordFeedback);
  confirmPwdInput.addEventListener('input', refreshPasswordFeedback);

  // Salvar Nome do Perfil (sincroniza bh_params + Supabase Auth user_metadata)
  document.getElementById('profileIdentityForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    clearProfileAlert();
    clearAllInlineErrors(modal);
    const user = ctx.getUser();
    if (!user) return;
    const cleanName = nameInput.value.trim();
    if (!cleanName) {
      triggerInlineFieldError(nameWrap, nameInput, 'Informe como deseja ser chamado no app e nos relatórios.');
      showProfileAlert('Informe um nome válido para exibição.', 'error');
      return;
    }

    const btn = document.getElementById('profileSaveNameBtn');
    await runWithButtonLoading(btn, 'Salvando...', async () => {
      const ok = await ctx.saveSettings({ ...ctx.getSettings(), userName: cleanName }, { silentToast: true });
      if (!ok) return;

      const { data, error } = await supabaseClient.auth.updateUser({
        data: { full_name: cleanName }
      });
      if (error) {
        showProfileAlert(`Nome salvo nos parâmetros, mas houve aviso no Auth: ${mapAuthErrorMessage(error)}`, 'warning');
      } else if (data?.user) {
        ctx.setUser(data.user);
      }
      syncProfileHeaderSummary();
      showProfileAlert('Nome atualizado.', 'success');
      ctx.showToast('Perfil atualizado');
    });
  });

  // Solicitar alteração de E-mail com reautenticação prévia
  document.getElementById('profileEmailForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    clearProfileAlert();
    clearAllInlineErrors(modal);
    const user = ctx.getUser();
    if (!user?.email) return;

    const nextEmail = newEmailInput.value.trim().toLowerCase();
    const currentPwd = emailPwdInput.value;

    if (!nextEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
      triggerInlineFieldError(newEmailWrap, newEmailInput, 'Digite um endereço de e-mail válido.');
      showProfileAlert('Informe um endereço de e-mail válido.', 'error');
      return;
    }
    if (nextEmail === user.email.toLowerCase()) {
      triggerInlineFieldError(newEmailWrap, newEmailInput, 'Escolha um endereço diferente do atual.');
      showProfileAlert('O novo e-mail precisa ser diferente do e-mail atual.', 'error');
      return;
    }
    if (!currentPwd) {
      triggerInlineFieldError(emailPwdWrap, emailPwdInput, 'Digite sua senha atual para confirmar esta mudança.');
      showProfileAlert('Por segurança, informe sua senha atual para alterar o e-mail.', 'error');
      return;
    }

    const btn = document.getElementById('profileSaveEmailBtn');
    await runWithButtonLoading(btn, 'Validando...', async () => {
      try {
        const { error: reauthErr } = await supabaseClient.auth.signInWithPassword({
          email: user.email,
          password: currentPwd
        });
        if (reauthErr) {
          triggerInlineFieldError(emailPwdWrap, emailPwdInput, 'Senha atual incorreta.');
          showProfileAlert('Senha atual incorreta. A alteração de e-mail foi bloqueada.', 'error');
          return;
        }

        if (!(await passSecondStep('Sua conta tem segundo código. Ele é pedido para trocar o e-mail.'))) {
          showProfileAlert('O e-mail não foi alterado: faltou o segundo código.', 'warning');
          return;
        }

        const redirectTo = getAppRedirectUrl();
        const { error: updateErr } = await supabaseClient.auth.updateUser(
          { email: nextEmail },
          { emailRedirectTo: redirectTo }
        );
        if (updateErr) {
          showProfileAlert(mapAuthErrorMessage(updateErr), 'error');
          return;
        }

        newEmailInput.value = '';
        emailPwdInput.value = '';
        resetEmailPwdToggle?.();
        showProfileAlert(
          `Solicitação enviada! Confirme no(s) e-mail(s) enviado(s) para concluir a troca para ${nextEmail}.`,
          'success'
        );
        ctx.showToast('Link de confirmação enviado');
      } catch {
        showProfileAlert('Falha de conexão ao solicitar alteração de e-mail.', 'error');
      } finally {
        emailPwdInput.value = '';
      }
    });
  });

  // Alterar Senha com reautenticação obrigatória, política de força e revogação de outras sessões
  document.getElementById('profilePasswordForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    clearProfileAlert();
    clearAllInlineErrors(modal);
    const user = ctx.getUser();
    if (!user?.email) return;

    const currentPwd = curPwdInput.value;
    const newPwd = newPwdInput.value;
    const confirmPwd = confirmPwdInput.value;
    const revokeOthers = Boolean(document.getElementById('profileRevokeOthersCheckbox')?.checked);

    if (!currentPwd) {
      triggerInlineFieldError(curPwdWrap, curPwdInput, 'Informe sua senha atual para continuar.');
      showProfileAlert('Informe sua senha atual para confirmar sua identidade.', 'error');
      return;
    }

    const policy = evaluatePasswordPolicy(newPwd, {
      email: user.email,
      currentPassword: currentPwd
    });
    if (!policy.valid) {
      triggerInlineFieldError(newPwdWrap, newPwdInput, policy.reason || 'Nova senha não atende aos critérios.');
      showProfileAlert(policy.reason || 'A nova senha não atende aos requisitos mínimos de segurança.', 'error');
      return;
    }

    if (newPwd !== confirmPwd) {
      triggerInlineFieldError(confirmPwdWrap, confirmPwdInput, 'As senhas digitadas não coincidem.');
      showProfileAlert('A confirmação de senha não coincide com a nova senha.', 'error');
      return;
    }

    const btn = document.getElementById('profileSavePasswordBtn');
    await runWithButtonLoading(btn, 'Atualizando...', async () => {
      try {
        // 1. Reautenticação obrigatória (protege contra sessão deixada aberta)
        const { error: reauthErr } = await supabaseClient.auth.signInWithPassword({
          email: user.email,
          password: currentPwd
        });
        if (reauthErr) {
          triggerInlineFieldError(curPwdWrap, curPwdInput, 'Senha atual incorreta.');
          showProfileAlert('Senha atual incorreta. Nenhuma alteração foi realizada.', 'error');
          return;
        }

        if (!(await passSecondStep('Sua conta tem segundo código. Ele é pedido para trocar a senha.'))) {
          showProfileAlert('A senha não foi alterada: faltou o segundo código.', 'warning');
          return;
        }

        // 2. Atualização segura da senha no Supabase Auth
        const { data, error: updateErr } = await supabaseClient.auth.updateUser({
          password: newPwd
        });
        if (updateErr) {
          showProfileAlert(mapAuthErrorMessage(updateErr), 'error');
          return;
        }
        if (data?.user) {
          ctx.setUser(data.user);
        }

        // 3. Revoga tokens de outros dispositivos se marcado (mantém sessão atual)
        let sessionMsg = '';
        if (revokeOthers) {
          const { error: revokeErr } = await supabaseClient.auth.signOut({ scope: 'others' });
          sessionMsg = revokeErr
            ? '. Os outros aparelhos continuam conectados.'
            : '. Os outros aparelhos saíram da conta.';
        }

        clearSensitiveInputs();
        showProfileAlert(`Senha alterada${sessionMsg}`, 'success');
        ctx.showToast('Senha alterada');
      } catch {
        showProfileAlert('Erro de rede ao alterar a senha. Tente novamente.', 'error');
      }
    });
  });

  document.getElementById('profileForgotCurrentPwdBtn').addEventListener('click', async () => {
    const user = ctx.getUser();
    if (!user?.email) return;
    const ok = await ctx.confirmDialog({
      title: 'Enviar redefinição por e-mail?',
      message: `Enviaremos um link seguro de recuperação de senha para ${user.email}.`,
      confirmText: 'Enviar link',
      cancelText: 'Cancelar',
      variant: 'primary'
    });
    if (!ok) return;

    try {
      const redirectTo = getAppRedirectUrl();
      const { error } = await supabaseClient.auth.resetPasswordForEmail(user.email, { redirectTo });
      if (error) {
        showProfileAlert(mapAuthErrorMessage(error), 'error');
      } else {
        showProfileAlert(`Link de recuperação enviado para ${user.email}.`, 'success');
        ctx.showToast('E-mail de recuperação enviado');
      }
    } catch {
      showProfileAlert('Falha de conexão ao enviar e-mail de recuperação.', 'error');
    }
  });

  document.getElementById('profileRevokeOthersBtn').addEventListener('click', async () => {
    const ok = await ctx.confirmDialog({
      title: 'Desconectar os outros aparelhos?',
      message: 'Sua conta sai de todos os outros celulares e navegadores. Neste aparelho você continua conectado.',
      confirmText: 'Desconectar',
      cancelText: 'Cancelar',
      variant: 'warning'
    });
    if (!ok) return;

    try {
      const { error } = await supabaseClient.auth.signOut({ scope: 'others' });
      if (error) {
        showProfileAlert(mapAuthErrorMessage(error), 'error');
      } else {
        showProfileAlert('Os outros aparelhos saíram da conta.', 'success');
        ctx.showToast('Os outros aparelhos saíram da conta');
      }
    } catch {
      showProfileAlert('Sem conexão. Os outros aparelhos continuam conectados.', 'error');
    }
  });

  document.getElementById('profileLogoutGlobalBtn').addEventListener('click', async () => {
    const ok = await ctx.confirmDialog({
      title: 'Sair de todos os aparelhos?',
      message: `Sua sessão será encerrada aqui e em qualquer outro navegador ou celular logado na sua conta.`,
      confirmText: 'Sair de tudo',
      cancelText: 'Cancelar',
      variant: 'danger'
    });
    if (!ok) return;
    closeProfileModal();
    await ctx.onLogout('global');
  });

  document.getElementById('profileLogoutLocalBtn').addEventListener('click', async () => {
    closeProfileModal();
    await ctx.onLogout('local');
  });

  document.getElementById('profileExportJsonBtn').addEventListener('click', async () => {
    try {
      (await ctx.loadExporter()).exportJSONBackup(ctx.getSettings(), ctx.getEntries());
      ctx.showToast('Backup baixado');
    } catch (err) {
      ctx.showToast(err.message);
    }
  });

  return {
    openProfileModal,
    closeProfileModal,
    syncProfileHeaderSummary,
    resetForSignOut() {
      clearSensitiveInputs();
      if (nameInput) nameInput.value = '';
      if (newEmailInput) newEmailInput.value = '';
      clearProfileAlert();
      closeAnimatedModal(modal);
    }
  };
}
