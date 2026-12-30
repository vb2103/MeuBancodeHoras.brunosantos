import { getAppRedirectUrl } from './config.js';
import { supabaseClient } from './db.js';
import { formatHourWorth, getRuleNameForScreen } from './rules-catalog.js';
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
  triggerInlineFieldError
} from './ui-motion.js';
import { setFoldOpen } from './telas.js';

export function createProfileManager(ctx) {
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
    // O formulário pode estar bem abaixo do aviso
    alertBox.scrollIntoView({ block: 'center' });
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
      pwdMatchHint.className = '';
    } else if (val === confirmVal) {
      pwdMatchHint.textContent = 'As senhas são iguais';
      pwdMatchHint.className = 's-forte s-ganho';
    } else {
      pwdMatchHint.textContent = 'As senhas estão diferentes';
      pwdMatchHint.className = 's-forte s-folga';
    }
  }

  const foldButton = (panelId) => modal.querySelector(`[data-dobra="${panelId}"]`);

  // 'seguranca' já entra com "Trocar senha" aberto
  function openFolds(section) {
    clearProfileAlert();
    clearAllInlineErrors(modal);
    setFoldOpen(foldButton('profileEmailPanel'), false);
    setFoldOpen(foldButton('profilePanel-seguranca'), section === 'seguranca');
  }

  function syncProfileHeaderSummary() {
    const user = ctx.getUser();
    const settings = ctx.getSettings();
    const displayName = settings.userName || user?.user_metadata?.full_name || 'Sua conta';

    document.getElementById('profileModalAvatar').textContent = getUserInitials(displayName, user?.email || '');
    document.getElementById('profileModalDisplayName').textContent = displayName;
    document.getElementById('profileModalEmail').textContent = user?.email || '—';
    const hiddenUserEl = document.getElementById('profileUsernameHidden');
    if (hiddenUserEl) hiddenUserEl.value = user?.email || '';

    const statusBadge = document.getElementById('profileEmailStatusBadge');
    const isConfirmed = Boolean(user?.email_confirmed_at || user?.confirmed_at);
    statusBadge.textContent = isConfirmed ? 'E-mail confirmado' : 'Falta confirmar o e-mail';

    document.getElementById('profileCreatedAt').textContent = formatAuthTimestampBR(user?.created_at);
    document.getElementById('profileLastLoginAt').textContent = formatAuthTimestampBR(user?.last_sign_in_at);
    document.getElementById('profileRuleSummary').textContent =
      `${getRuleNameForScreen(settings)}, ${formatHourWorth((settings.dailyMinutes || 480) / 60)} de trabalho por dia`;
  }

  function openProfileModal(section = 'perfil') {
    // Sem conta não há perfil: o "Sair" desta tela apagaria dados do aparelho
    if (!ctx.getUser()) return;
    clearAllInlineErrors(modal);
    syncProfileHeaderSummary();
    const settings = ctx.getSettings();
    nameInput.value = settings.userName || '';
    newEmailInput.value = '';
    clearSensitiveInputs();
    openAnimatedModal(modal);
    openFolds(section);
    renderLucideIcons(modal);
  }

  function closeProfileModal() {
    clearSensitiveInputs();
    clearProfileAlert();
    clearAllInlineErrors(modal);
    closeAnimatedModal(modal);
  }

  ctx.registerExternalModal('profileModal', closeProfileModal);

  document.getElementById('closeProfileModalBtn').addEventListener('click', closeProfileModal);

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
      triggerInlineFieldError(nameWrap, nameInput, 'Escreva seu nome.');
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
        showProfileAlert('O nome foi salvo no app, mas não no cadastro da conta. Tente salvar de novo.', 'warning');
      } else if (data?.user) {
        ctx.setUser(data.user);
      }
      syncProfileHeaderSummary();
      ctx.showToast('Nome salvo');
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
      triggerInlineFieldError(newEmailWrap, newEmailInput, 'Confira o e-mail.');
      return;
    }
    if (nextEmail === user.email.toLowerCase()) {
      triggerInlineFieldError(newEmailWrap, newEmailInput, 'Este já é o seu e-mail.');
      return;
    }
    if (!currentPwd) {
      triggerInlineFieldError(emailPwdWrap, emailPwdInput, 'Digite sua senha para trocar o e-mail.');
      return;
    }

    const btn = document.getElementById('profileSaveEmailBtn');
    await runWithButtonLoading(btn, 'Conferindo...', async () => {
      try {
        const { error: reauthErr } = await supabaseClient.auth.signInWithPassword({
          email: user.email,
          password: currentPwd
        });
        if (reauthErr) {
          triggerInlineFieldError(emailPwdWrap, emailPwdInput, 'Senha errada. O e-mail não mudou.');
          return;
        }

        if (!(await passSecondStep('Para trocar o e-mail, digite também o segundo código.'))) {
          showProfileAlert('O e-mail não mudou: faltou o segundo código.', 'warning');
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
          `Falta confirmar. Mandamos um link para o e-mail atual e outro para ${nextEmail}. Abra os dois para a troca valer.`,
          'success'
        );
        ctx.showToast('Links enviados');
      } catch {
        showProfileAlert('Sem internet. O e-mail não mudou.', 'error');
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
      triggerInlineFieldError(curPwdWrap, curPwdInput, 'Digite sua senha atual.');
      return;
    }

    const policy = evaluatePasswordPolicy(newPwd, {
      email: user.email,
      currentPassword: currentPwd
    });
    if (!policy.valid) {
      triggerInlineFieldError(newPwdWrap, newPwdInput, policy.reason || 'A senha nova ainda está fraca. Veja o que falta abaixo.');
      return;
    }

    if (newPwd !== confirmPwd) {
      triggerInlineFieldError(confirmPwdWrap, confirmPwdInput, 'As senhas estão diferentes.');
      return;
    }

    const btn = document.getElementById('profileSavePasswordBtn');
    await runWithButtonLoading(btn, 'Salvando...', async () => {
      try {
        // 1. Reautenticação obrigatória (protege contra sessão deixada aberta)
        const { error: reauthErr } = await supabaseClient.auth.signInWithPassword({
          email: user.email,
          password: currentPwd
        });
        if (reauthErr) {
          triggerInlineFieldError(curPwdWrap, curPwdInput, 'Senha errada. Nada mudou.');
          return;
        }

        if (!(await passSecondStep('Para trocar a senha, digite também o segundo código.'))) {
          showProfileAlert('A senha não mudou: faltou o segundo código.', 'warning');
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
        showProfileAlert(`Senha trocada${sessionMsg}`, 'success');
        ctx.showToast('Senha trocada');
      } catch {
        showProfileAlert('Sem internet. A senha não mudou.', 'error');
      }
    });
  });

  document.getElementById('profileForgotCurrentPwdBtn').addEventListener('click', async () => {
    const user = ctx.getUser();
    if (!user?.email) return;
    const ok = await ctx.confirmDialog({
      title: 'Trocar a senha por e-mail?',
      message: `Vamos mandar um link para ${user.email}.`,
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
        showProfileAlert(`Link enviado para ${user.email}.`, 'success');
        ctx.showToast(`Link enviado para ${user.email}`);
      }
    } catch {
      showProfileAlert('Sem internet. O e-mail não foi enviado.', 'error');
    }
  });

  document.getElementById('profileRevokeOthersBtn').addEventListener('click', async () => {
    const ok = await ctx.confirmDialog({
      title: 'Desconectar os outros aparelhos?',
      message: 'Os outros celulares e computadores saem da conta. Aqui você continua.',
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
      showProfileAlert('Sem internet. Os outros aparelhos continuam na conta.', 'error');
    }
  });

  document.getElementById('profileLogoutGlobalBtn').addEventListener('click', async () => {
    const ok = await ctx.confirmDialog({
      title: 'Sair de todos os aparelhos?',
      message: 'Você sai da conta aqui e em todos os outros aparelhos.',
      confirmText: 'Sair de todos',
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
      ctx.showToast('Cópia salva neste aparelho');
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
