// Telas 2: Mensagem para o RH, Regra e saldo inicial, primeira configuração e Ajuda.
// Relatório e cópia, Perfil e senha e Lixeira continuam em export-modal.js, profile.js e lixeira.js.
import { APP_VERSION, BRAZIL_UFS, STORAGE_KEYS, addDaysToISO, escapeHtml, getLocalDateISO } from './config.js';
import { submitFeedbackToCloud } from './db.js';
import { buildCommunicationTemplates, copyElementText, getOwnerName, normalizeWhatsAppNumber } from './messages.js';
import { runWithButtonLoading } from './modals.js';
import { clearPendingRulePreset, loadPendingRulePreset } from './pwa.js';
import { SECTOR_CATALOG, UNION_CATALOG, findSectorByCode, findUnionByCode, formatHourWorth } from './rules-catalog.js';
import { setFoldOpen, setScreenOpener } from './telas.js';
import { applyMultiplierToMinutes, computeChronologicalAndFIFO, formatHHMM, isInitialBalanceEntry, maskPrivacyTemplateText, parseDurationToMinutes } from './time.js';
import {
  clearAllInlineErrors,
  clearInlineFieldError,
  closeAnimatedModal,
  isLayerOpen,
  openAnimatedModal,
  renderLucideIcons,
  triggerInlineFieldError
} from './ui-motion.js';

const COPY_FAILED = 'Não deu para copiar. Selecione o texto e copie.';

export function createSecondScreens(ctx) {
  const { draftId, clearDrafts } = ctx.modals;

  // ==================== MENSAGEM PARA O RH ====================
  let defaultTemplatesCache = { emailTemplate: '', whatsappTemplate: '' };
  let editedTemplates = {}; // textos do RH mudados pela pessoa: { text, base }

  function syncContact() {
    const settings = ctx.getSettings();
    const mgrEmailEl = document.getElementById('settingManagerEmail');
    const mgrPhoneEl = document.getElementById('settingManagerPhone');
    const mgrSummaryEl = document.getElementById('commManagerSummaryText');
    if (mgrEmailEl) mgrEmailEl.value = settings.managerEmail || '';
    if (mgrPhoneEl) mgrPhoneEl.value = settings.managerPhone || '';
    const mgrParts = [
      settings.managerEmail ? settings.managerEmail : '',
      settings.managerPhone ? `WhatsApp ${settings.managerPhone}` : ''
    ].filter(Boolean);
    if (mgrSummaryEl) {
      mgrSummaryEl.textContent = mgrParts.length ? mgrParts.join(', ') : 'Nenhum contato salvo';
    }
  }

  function getCurrentTemplateRaw(templateId) {
    return editedTemplates[templateId]?.text ?? defaultTemplatesCache[templateId] ?? '';
  }

  function getVisibleTemplateText(templateId) {
    const raw = getCurrentTemplateRaw(templateId);
    return ctx.isPrivacyMode() ? maskPrivacyTemplateText(raw) : raw;
  }

  // Nunca troca o texto que a pessoa mudou; se o resumo mudou depois, avisa abaixo do campo
  function showTemplateText(templateId) {
    const el = document.getElementById(templateId);
    if (!el) return;
    el.value = getVisibleTemplateText(templateId);
    // Mostra a mensagem inteira, sem rolar dentro do campo
    el.rows = Math.min(20, Math.max(6, el.value.split('\n').length + 1));
    // Com os valores ocultos o campo mostra "••", que não pode virar texto da mensagem
    el.readOnly = ctx.isPrivacyMode();
    el.title = ctx.isPrivacyMode() ? 'Mostre os valores para mexer no texto' : '';
    syncTemplateResetButton(templateId);
  }

  function getOutboundTemplateText(templateId) {
    const el = document.getElementById(templateId);
    if (!el) return '';
    if (ctx.isPrivacyMode() && el.value === getVisibleTemplateText(templateId)) {
      return getCurrentTemplateRaw(templateId) || el.value;
    }
    return el.value ?? '';
  }

  function syncTemplateResetButton(templateId) {
    const resetBtn = document.querySelector(`[data-for-template="${templateId}"]`);
    if (!resetBtn) return;
    const edited = editedTemplates[templateId];
    resetBtn.classList.toggle('hidden', !edited);
    resetBtn.classList.toggle('inline-flex', Boolean(edited));
    document.getElementById(`${templateId}Stale`)?.classList.toggle('hidden', !edited || edited.base === defaultTemplatesCache[templateId]);
  }

  // Comunicação RH / WhatsApp
  ['emailTemplate', 'whatsappTemplate'].forEach((templateId) => {
    document.getElementById(templateId)?.addEventListener('input', (e) => {
      const base = editedTemplates[templateId]?.base ?? defaultTemplatesCache[templateId] ?? '';
      const text = e.target.value;
      if (text === base) delete editedTemplates[templateId];
      else editedTemplates[templateId] = { text, base };
      syncTemplateResetButton(templateId);
    });
  });

  document.querySelectorAll('[data-action="regen-messages"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const { chrono } = computeChronologicalAndFIFO(ctx.getEntries());
      const { emailText, whatsappText } = buildCommunicationTemplates(chrono, ctx.getSettings());
      defaultTemplatesCache = { emailTemplate: emailText, whatsappTemplate: whatsappText };
      const targetId = btn.dataset.forTemplate;
      const ids = targetId === 'emailTemplate' || targetId === 'whatsappTemplate' ? [targetId] : ['emailTemplate', 'whatsappTemplate'];
      ids.forEach((id) => {
        delete editedTemplates[id];
        showTemplateText(id);
      });
      ctx.showToast('O texto pronto voltou');
    });
  });

  document.querySelectorAll('[data-copy-target]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const targetId = btn.dataset.copyTarget;
      let copied = false;
      if ((targetId === 'emailTemplate' || targetId === 'whatsappTemplate') && ctx.isPrivacyMode()) {
        const outbound = getOutboundTemplateText(targetId);
        try {
          if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            await navigator.clipboard.writeText(outbound);
            copied = true;
          }
        } catch { /* fallback below */ }
      }
      if (!copied) {
        copied = await copyElementText(targetId);
      }
      ctx.showToast(copied ? (btn.dataset.copyToast || 'Mensagem copiada') : COPY_FAILED);
    });
  });

  document.getElementById('openMailClientBtn').addEventListener('click', () => {
    const body = getOutboundTemplateText('emailTemplate');
    const to = ctx.getSettings().managerEmail || '';
    const subject = encodeURIComponent(`Banco de horas: ${getOwnerName(ctx.getSettings()) || getLocalDateISO().slice(0, 4)}`);
    window.open(`mailto:${to}?subject=${subject}&body=${encodeURIComponent(body)}`, '_blank');
  });

  document.getElementById('toggleCommManagerBtn')?.addEventListener('click', () => {
    const form = document.getElementById('commManagerForm');
    const btn = document.getElementById('toggleCommManagerBtn');
    if (!form) return;
    const willOpen = form.classList.contains('hidden');
    clearAllInlineErrors(form);
    form.classList.toggle('hidden', !willOpen);
    btn?.setAttribute('aria-expanded', String(willOpen));
  });

  document.getElementById('commManagerForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    clearAllInlineErrors(form);
    const rawEmail = document.getElementById('settingManagerEmail')?.value.trim() || '';
    if (rawEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
      triggerInlineFieldError('commManagerEmailWrap', 'settingManagerEmail', 'Confira o e-mail ou deixe vazio.');
      return;
    }
    const phone = normalizeWhatsAppNumber(document.getElementById('settingManagerPhone')?.value);
    if (phone === null) {
      triggerInlineFieldError('commManagerPhoneWrap', 'settingManagerPhone', 'Escreva o número com DDD, ex.: (11) 98765-4321, ou deixe vazio.');
      return;
    }
    const nextSettings = {
      ...ctx.getSettings(),
      managerEmail: rawEmail,
      managerPhone: phone
    };
    const ok = await ctx.saveSettings(nextSettings, { silentToast: true });
    if (ok) {
      document.getElementById('commManagerForm')?.classList.add('hidden');
      document.getElementById('toggleCommManagerBtn')?.setAttribute('aria-expanded', 'false');
      ctx.showToast('Contato salvo');
    }
  });

  document.getElementById('openWhatsAppBtn').addEventListener('click', () => {
    const text = encodeURIComponent(getOutboundTemplateText('whatsappTemplate'));
    // Números salvos antes ficaram sem o 55; só completa o que tem formato de telefone brasileiro
    const saved = String(ctx.getSettings().managerPhone || '').replace(/\D/g, '');
    const phone = /^[1-9]{2}(9\d{8}|[2-8]\d{7})$/.test(saved) ? `55${saved}` : saved;
    window.open(`https://wa.me/${phone}?text=${text}`, '_blank');
  });

  document.getElementById('commDownloadRealizedPdfBtn')?.addEventListener('click', () => {
    const { chrono, remainingMap } = computeChronologicalAndFIFO(ctx.getEntries());
    const realizedRows = chrono.filter((e) => e.status === 'realized');
    void ctx.savePdfReport(realizedRows, ctx.getSettings(), {
      scopeLabel: `Só o que já aconteceu (${realizedRows.length} de ${chrono.length} anotações)`,
      globalChrono: chrono,
      remainingMap,
      doneMessage: 'PDF baixado, com o que já aconteceu'
    });
  });

  document.getElementById('commDownloadIcsBtn')?.addEventListener('click', () => {
    const { chrono, remainingMap } = computeChronologicalAndFIFO(ctx.getEntries());
    void ctx.saveToCalendar(
      (exporter) => exporter.buildCalendarEventsFromEntries(chrono, remainingMap, ctx.getSettings()),
      undefined,
      (events) => (events.length === 1 ? '1 data pronta para a agenda' : `${events.length} datas prontas para a agenda`)
    );
  });

  document.getElementById('commEmptyNewBtn').addEventListener('click', () => ctx.modals.openEntryIntentModal());

  // ==================== REGRA ====================
  function populateSettingsSelects() {
    const group = (label, options) => `<optgroup label="${label}">${options}</optgroup>`;
    document.getElementById('settingRule').innerHTML = [
      group('Sindicato ou acordo', UNION_CATALOG.filter((u) => u.code !== 'outro')
        .map((u) => `<option value="union:${u.code}">${escapeHtml(u.name.split(' — ').reverse().join(', '))}</option>`).join('')),
      group('Pela área de trabalho', SECTOR_CATALOG
        .map((s) => `<option value="sector:${s.code}">${escapeHtml(s.label)}</option>`).join('')),
      group('Outra regra', '<option value="custom">Regra própria</option>')
    ].join('');

    const ufOptions = BRAZIL_UFS.map(
      (u) => `<option value="${u.code}">${escapeHtml(u.name)} (${u.code})</option>`
    ).join('');
    document.getElementById('settingStateUf').innerHTML = ufOptions;
  }

  function setSettingsAdvancedOpen(isOpen) {
    setFoldOpen(document.getElementById('toggleSettingsAdvancedBtn'), Boolean(isOpen));
  }

  function updateSettingsRuleSummaryCard() {
    const parsedDaily = parseDurationToMinutes(document.getElementById('settingDailyHHMM')?.value || '', { min: 60, max: 1440 });
    const dailyMins = parsedDaily || Number(ctx.getSettings().dailyMinutes) || 480;
    const otMult = parseFloat(document.getElementById('settingOvertimeMult')?.value) || 1.0;
    const holMult = parseFloat(document.getElementById('settingHolidayMult')?.value) || 1.0;
    const expDays = parseInt(document.getElementById('settingExpiryDays')?.value, 10) || 180;

    const day = formatHHMM(dailyMins);
    const otOneHour = formatHHMM(applyMultiplierToMinutes(60, otMult));
    const holOneDay = formatHHMM(applyMultiplierToMinutes(dailyMins, holMult));

    document.getElementById('ruleSummaryJourney').textContent = formatHourWorth(dailyMins / 60);
    document.getElementById('ruleSummaryExpiry').textContent = `${expDays} dias`;
    document.getElementById('ruleSummaryOvertime').textContent = formatHourWorth(otMult);
    document.getElementById('ruleSummaryHoliday').textContent = formatHourWorth(applyMultiplierToMinutes(dailyMins, holMult) / 60);
    document.getElementById('overtimeMultHint').textContent = `1 hora extra soma ${otOneHour}`;
    document.getElementById('holidayMultHint').textContent = `${day} no feriado somam ${holOneDay}`;
  }

  function getSelectedRule() {
    const [mode, code = ''] = document.getElementById('settingRule').value.split(':');
    const preset = mode === 'union' ? findUnionByCode(code) : (mode === 'sector' ? findSectorByCode(code) : null);
    return { mode, code, preset };
  }

  function updateRuleHint() {
    const { preset } = getSelectedRule();
    document.getElementById('unionRuleHint').textContent = preset
      ? 'Confira no seu acordo e mude o que for diferente.'
      : 'Preencha quantas horas você trabalha por dia, quanto de folga cada hora dá e o prazo.';
  }

  function applyRulePreset() {
    const { preset } = getSelectedRule();
    if (preset) {
      document.getElementById('settingDailyHHMM').value = formatHHMM(preset.dailyMinutes);
      document.getElementById('settingOvertimeMult').value = preset.overtimeMultiplier;
      document.getElementById('settingHolidayMult').value = preset.holidayMultiplier;
      document.getElementById('settingExpiryDays').value = preset.expiryDays;
      if (preset.stateUf) document.getElementById('settingStateUf').value = preset.stateUf;
    }
    setSettingsAdvancedOpen(!preset);
    updateRuleHint();
    updateSettingsRuleSummaryCard();
  }

  function openSettings() {
    const modal = document.getElementById('settingsModal');
    clearAllInlineErrors(modal);
    populateSettingsSelects();
    const settings = ctx.getSettings();

    const savedRule = settings.unionMode === 'union' ? `union:${settings.unionCode}` : (settings.unionMode === 'custom' ? 'custom' : `sector:${settings.companySector}`);
    const ruleSel = document.getElementById('settingRule');
    ruleSel.value = savedRule;
    // Regra que não está mais na lista: os números salvos continuam valendo
    if (!ruleSel.value) ruleSel.value = 'custom';
    setSettingsAdvancedOpen(ruleSel.value === 'custom');
    document.getElementById('settingStateUf').value = settings.stateUf || 'SP';
    document.getElementById('settingDailyHHMM').value = formatHHMM(settings.dailyMinutes || 480);
    document.getElementById('settingOvertimeMult').value = settings.overtimeMultiplier ?? 1.5;
    document.getElementById('settingHolidayMult').value = settings.holidayMultiplier ?? 1.4;
    document.getElementById('settingExpiryDays').value = settings.expiryDays || 180;

    updateRuleHint();
    updateSettingsRuleSummaryCard();
    openAnimatedModal(modal);
    renderLucideIcons(modal);
  }

  function closeSettings() {
    const modal = document.getElementById('settingsModal');
    clearAllInlineErrors(modal);
    closeAnimatedModal(modal);
  }

  document.getElementById('closeSettingsModalBtn').addEventListener('click', closeSettings);

  document.getElementById('settingRule').addEventListener('change', applyRulePreset);
  // Campo recusado pelo navegador dentro da parte fechada: abre, senão nada acontece ao salvar
  document.getElementById('settingsForm').addEventListener('invalid', () => setSettingsAdvancedOpen(true), true);
  ['settingDailyHHMM', 'settingOvertimeMult', 'settingHolidayMult', 'settingExpiryDays'].forEach((id) => {
    document.getElementById(id)?.addEventListener('input', updateSettingsRuleSummaryCard);
  });

  document.getElementById('settingsForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const modal = document.getElementById('settingsModal');
    clearAllInlineErrors(modal);

    const parsedMins = parseDurationToMinutes(document.getElementById('settingDailyHHMM').value, { min: 60, max: 1440 });
    if (parsedMins === null) {
      setSettingsAdvancedOpen(true);
      triggerInlineFieldError('settingDailyWrap', 'settingDailyHHMM', 'Escreva quantas horas, de 01:00 a 24:00. Para 8 horas, escreva 08:00.');
      return;
    }

    const expiryDays = parseInt(document.getElementById('settingExpiryDays').value, 10);
    if (!Number.isFinite(expiryDays) || expiryDays < 15 || expiryDays > 730) {
      setSettingsAdvancedOpen(true);
      triggerInlineFieldError('settingExpiryWrap', 'settingExpiryDays', 'Escolha um prazo entre 15 e 730 dias.');
      return;
    }

    const btn = document.getElementById('settingsSubmitBtn');
    const { mode, code, preset } = getSelectedRule();
    const current = ctx.getSettings();
    const nextSettings = {
      ...current,
      unionMode: mode,
      unionCode: mode === 'union' ? code : (preset?.unionCode || current.unionCode),
      companySector: mode === 'sector' ? code : (preset?.sector || current.companySector),
      stateUf: document.getElementById('settingStateUf').value || 'SP',
      dailyMinutes: parsedMins,
      overtimeMultiplier: parseFloat(document.getElementById('settingOvertimeMult').value) || 1.0,
      holidayMultiplier: parseFloat(document.getElementById('settingHolidayMult').value) || 1.0,
      expiryDays
    };

    await runWithButtonLoading(btn, 'Salvando...', async () => {
      const ok = await ctx.saveSettings(nextSettings);
      if (ok) {
        try {
          localStorage.setItem(STORAGE_KEYS.HOLIDAY_UF, nextSettings.stateUf);
        } catch { /* ignore */ }
        closeSettings();
      }
    });
  });

  setScreenOpener('settingsModal', openSettings);
  ctx.modals.registerExternalModal('settingsModal', closeSettings);

  // ==================== PRIMEIRA CONFIGURAÇÃO E SALDO INICIAL ====================
  let initBalanceMode = 'zero'; // 'zero' | 'custom'
  let initBalanceSign = 'credit'; // 'credit' | 'debit'
  // Quem não sabe a regra começa pela conta mais simples, sem um valor a mais que talvez não tenha
  const UNKNOWN_RULE = { unionMode: 'custom', dailyMinutes: 480, overtimeMultiplier: 1.0, holidayMultiplier: 1.0, expiryDays: 180 };

  function updateInitRuleHint() {
    const u = findUnionByCode(document.getElementById('initUnionSelect')?.value);
    document.getElementById('initUnionHint').textContent = u
      ? `São ${formatHourWorth(u.dailyMinutes / 60)} de trabalho por dia. As horas vencem em ${u.expiryDays} dias. Confira no seu acordo e mude o que for diferente.`
      : 'Começa simples: 8 horas de trabalho por dia, cada hora extra dá 1 hora de folga, o prazo é de 180 dias e os feriados são os de São Paulo. Mude quando quiser em Regra e saldo inicial.';
  }
  document.getElementById('initUnionSelect')?.addEventListener('change', updateInitRuleHint);

  function syncInitialSetupUI() {
    const step1 = document.getElementById('initStep1Box');
    const titleEl = document.getElementById('initialSetupTitle');
    const subtitleEl = document.getElementById('initialSetupSubtitle');
    const customBox = document.getElementById('initCustomBalanceBox');

    const isStep1Visible = step1 && !step1.classList.contains('hidden');
    if (titleEl && subtitleEl) {
      if (isStep1Visible) {
        titleEl.textContent = 'Qual é a sua regra?';
        subtitleEl.textContent = 'A regra diz quanto vale a hora extra e em quanto tempo ela vence. Se não souber, siga em frente: dá para mudar depois.';
        document.getElementById('initNextToStep2Btn').textContent = step1.dataset.ruleOnly === '1' ? 'Começar' : 'Continuar';
      } else {
        titleEl.textContent = 'Saldo inicial';
        subtitleEl.textContent = 'Quantas horas você já tinha antes de usar o app?';
      }
    }

    document.getElementById('initModeZeroBtn').setAttribute('aria-pressed', String(initBalanceMode === 'zero'));
    document.getElementById('initModeCustomBtn').setAttribute('aria-pressed', String(initBalanceMode === 'custom'));
    customBox?.classList.toggle('hidden', initBalanceMode !== 'custom');
    document.getElementById('initSignCreditBtn').setAttribute('aria-pressed', String(initBalanceSign === 'credit'));
    document.getElementById('initSignDebitBtn').setAttribute('aria-pressed', String(initBalanceSign === 'debit'));
  }

  function openInitialSetupModal({ startStep = 1, adjustOnly = false, ruleOnly = false } = {}) {
    ctx.modals.captureLastFocus();
    const modal = document.getElementById('initialSetupModal');
    if (!modal) return;

    const s = ctx.getSettings();
    const pendingPreset = !adjustOnly && startStep === 1 ? loadPendingRulePreset() : null;
    const chosenRule = findUnionByCode(pendingPreset?.unionCode || (s.unionMode === 'union' ? s.unionCode : ''))?.code || '';

    const unionSel = document.getElementById('initUnionSelect');
    if (unionSel) {
      unionSel.innerHTML = '<option value="">Não sei ainda</option>'
        + UNION_CATALOG.filter((u) => u.code !== 'outro').map((u) => `<option value="${u.code}">${escapeHtml(u.name.split(' — ').reverse().join(', '))}</option>`).join('');
      unionSel.value = chosenRule;
      updateInitRuleHint();
    }

    const presetBadge = document.getElementById('initPresetAppliedBadge');
    if (presetBadge) {
      if (pendingPreset?.label) {
        presetBadge.textContent = `Você já tinha escolhido: ${pendingPreset.label}. Confirme ou troque.`;
        presetBadge.classList.remove('hidden');
      } else {
        presetBadge.classList.add('hidden');
        presetBadge.textContent = '';
      }
    }

    const existingInitial = ctx.getEntries().find((e) => isInitialBalanceEntry(e));
    if (existingInitial) {
      initBalanceMode = 'custom';
      initBalanceSign = existingInitial.type === 'debit' ? 'debit' : 'credit';
      const total = Math.max(0, Math.round(Number(existingInitial.minutes) || 0));
      document.getElementById('initHoursPart').value = String(Math.floor(total / 60)).padStart(2, '0');
      document.getElementById('initMinutesPart').value = String(total % 60).padStart(2, '0');
    } else {
      initBalanceMode = 'zero';
      initBalanceSign = 'credit';
      document.getElementById('initHoursPart').value = '00';
      document.getElementById('initMinutesPart').value = '00';
    }

    const step1 = document.getElementById('initStep1Box');
    const step2 = document.getElementById('initStep2Box');
    if (step1 && step2) {
      step1.dataset.adjustOnly = adjustOnly ? '1' : '0';
      step1.dataset.ruleOnly = ruleOnly ? '1' : '0';
      step1.classList.toggle('hidden', startStep === 2);
      step2.classList.toggle('hidden', startStep !== 2);
      document.getElementById('initBackToStep1Btn')?.classList.toggle('hidden', adjustOnly);
    }

    clearAllInlineErrors(modal);
    modal.classList.toggle('s-regra1', !adjustOnly);
    syncInitialSetupUI();
    openAnimatedModal(modal);
    renderLucideIcons(modal);
    ctx.modals.focusDesktopOnly(startStep === 1 ? unionSel : document.getElementById('initModeZeroBtn'));
  }

  function closeInitialSetupModal(markDone = true) {
    const modal = document.getElementById('initialSetupModal');
    if (!modal || !isLayerOpen(modal)) return;
    closeAnimatedModal(modal);
    if (markDone) {
      clearPendingRulePreset();
      ctx.onOnboardingCompleted?.();
    }
    ctx.modals.restoreLastFocus();
  }

  document.getElementById('closeInitialSetupBtn')?.addEventListener('click', () => closeInitialSetupModal(true));
  document.getElementById('initialSetupModal')?.addEventListener('click', (e) => {
    if (e.target.id === 'initialSetupModal') closeInitialSetupModal(true);
  });

  document.getElementById('initNextToStep2Btn')?.addEventListener('click', async () => {
    const u = findUnionByCode(document.getElementById('initUnionSelect')?.value);
    const current = ctx.getSettings();
    await ctx.saveSettings({
      ...current,
      ...(u ? {
        unionMode: 'union',
        unionCode: u.code,
        companySector: u.sector || current.companySector,
        dailyMinutes: u.dailyMinutes,
        overtimeMultiplier: u.overtimeMultiplier,
        holidayMultiplier: u.holidayMultiplier,
        expiryDays: u.expiryDays,
        stateUf: u.stateUf || current.stateUf
      } : UNKNOWN_RULE)
    }, { silentToast: true });
    clearPendingRulePreset();
    if (document.getElementById('initStep1Box')?.dataset.ruleOnly === '1') {
      closeInitialSetupModal(true);
      return;
    }
    document.getElementById('initStep1Box')?.classList.add('hidden');
    document.getElementById('initStep2Box')?.classList.remove('hidden');
    syncInitialSetupUI();
  });

  document.getElementById('initBackToStep1Btn')?.addEventListener('click', () => {
    document.getElementById('initStep2Box')?.classList.add('hidden');
    document.getElementById('initStep1Box')?.classList.remove('hidden');
    syncInitialSetupUI();
  });

  document.getElementById('initModeZeroBtn')?.addEventListener('click', () => {
    initBalanceMode = 'zero';
    clearInlineFieldError('initCustomHoursWrap', 'initHoursPart');
    syncInitialSetupUI();
  });
  document.getElementById('initModeCustomBtn')?.addEventListener('click', () => {
    initBalanceMode = 'custom';
    syncInitialSetupUI();
    document.getElementById('initHoursPart')?.focus();
  });
  document.getElementById('initSignCreditBtn')?.addEventListener('click', () => {
    initBalanceSign = 'credit';
    syncInitialSetupUI();
  });
  document.getElementById('initSignDebitBtn')?.addEventListener('click', () => {
    initBalanceSign = 'debit';
    syncInitialSetupUI();
  });

  ['initHoursPart', 'initMinutesPart'].forEach((id) => {
    const input = document.getElementById(id);
    if (!input) return;
    input.addEventListener('focus', () => input.select());
    input.addEventListener('input', () => {
      const clean = input.value.replace(/\D/g, '');
      if (input.value !== clean) input.value = clean;
      clearInlineFieldError('initCustomHoursWrap', 'initHoursPart');
    });
    input.addEventListener('blur', () => {
      const v = parseInt(input.value, 10) || 0;
      const clamped = id === 'initHoursPart' ? Math.min(999, Math.max(0, v)) : Math.min(59, Math.max(0, v));
      input.value = String(clamped).padStart(2, '0');
    });
  });

  document.getElementById('saveInitialSetupBtn')?.addEventListener('click', async () => {
    const btn = document.getElementById('saveInitialSetupBtn');
    const existingInitial = ctx.getEntries().find((e) => isInitialBalanceEntry(e));

    if (initBalanceMode === 'zero') {
      if (existingInitial && typeof ctx.removeEntryQuiet === 'function') {
        await runWithButtonLoading(btn, 'Salvando...', async () => {
          const ok = await ctx.removeEntryQuiet(existingInitial.id);
          if (ok) {
            ctx.showToast('Saldo inicial zerado');
            closeInitialSetupModal(true);
          }
        });
      } else {
        ctx.showToast('Tudo pronto');
        closeInitialSetupModal(true);
      }
      return;
    }

    const hh = Math.max(0, parseInt(document.getElementById('initHoursPart')?.value, 10) || 0);
    const mm = Math.min(59, Math.max(0, parseInt(document.getElementById('initMinutesPart')?.value, 10) || 0));
    const totalMins = hh * 60 + mm;
    if (totalMins <= 0) {
      triggerInlineFieldError('initCustomHoursWrap', 'initHoursPart', 'Falta dizer quantas horas são.');
      return;
    }
    clearInlineFieldError('initCustomHoursWrap', 'initHoursPart');

    const s = ctx.getSettings();
    const todayIso = getLocalDateISO();
    const entryObj = {
      id: existingInitial?.id || draftId('saldo-inicial'),
      type: initBalanceSign,
      date: existingInitial?.date || todayIso,
      minutes: totalMins,
      workedMinutes: totalMins,
      multiplier: 1.0,
      category: 'adjustment',
      title: 'Saldo inicial informado',
      status: 'realized',
      expiry: initBalanceSign === 'credit' ? (existingInitial?.expiry || addDaysToISO(todayIso, s.expiryDays)) : '',
      notes: '',
      createdAt: existingInitial?.createdAt || new Date().toISOString()
    };

    await runWithButtonLoading(btn, 'Salvando...', async () => {
      const ok = await ctx.saveEntry(entryObj);
      if (ok) {
        clearDrafts();
        closeInitialSetupModal(true);
      }
    });
  });

  ctx.modals.registerExternalModal('initialSetupModal', () => closeInitialSetupModal(true), {
    onCloseAll: () => closeInitialSetupModal(false)
  });

  // ==================== AJUDA ====================
  const helpFeedbackModal = document.getElementById('helpFeedbackModal');
  let lastFeedbackFallbackText = '';

  function setFeedbackType(typeVal) {
    const next = typeVal === 'problema' ? 'problema' : 'sugestao';
    const hidden = document.getElementById('feedbackTypeValue');
    if (hidden) hidden.value = next;
    ['sugestao', 'problema'].forEach((type) => {
      document.querySelector(`[data-feedback-type="${type}"]`)?.setAttribute('aria-checked', String(type === next));
    });
  }

  function showFeedbackAlert(msg, tone = 'success') {
    const el = document.getElementById('feedbackAlert');
    if (!el) return;
    el.classList.remove(
      'hidden',
      'bg-emerald-50', 'text-emerald-800', 'border-emerald-200', 'dark:bg-emerald-950/60', 'dark:text-emerald-200', 'dark:border-emerald-800',
      'bg-rose-50', 'text-rose-800', 'border-rose-200', 'dark:bg-rose-950/60', 'dark:text-rose-200', 'dark:border-rose-800'
    );
    if (tone === 'error') {
      el.classList.add('bg-rose-50', 'text-rose-800', 'border-rose-200', 'dark:bg-rose-950/60', 'dark:text-rose-200', 'dark:border-rose-800');
    } else {
      el.classList.add('bg-emerald-50', 'text-emerald-800', 'border-emerald-200', 'dark:bg-emerald-950/60', 'dark:text-emerald-200', 'dark:border-emerald-800');
    }
    el.textContent = msg;
  }

  function openHelp() {
    if (!helpFeedbackModal) return;
    clearAllInlineErrors(helpFeedbackModal);
    document.getElementById('feedbackAlert')?.classList.add('hidden');
    document.getElementById('feedbackOfflineFallback')?.classList.add('hidden');
    setFeedbackType(document.getElementById('feedbackTypeValue')?.value || 'sugestao');
    openAnimatedModal(helpFeedbackModal);
    renderLucideIcons(helpFeedbackModal);
  }

  function closeHelp() {
    if (!helpFeedbackModal || !isLayerOpen(helpFeedbackModal)) return;
    closeAnimatedModal(helpFeedbackModal);
  }

  ctx.modals.registerExternalModal('helpFeedbackModal', closeHelp);
  setScreenOpener('helpFeedbackModal', openHelp);
  document.getElementById('closeHelpFeedbackBtn')?.addEventListener('click', closeHelp);
  document.getElementById('feedbackTypeSugestaoBtn')?.addEventListener('click', () => setFeedbackType('sugestao'));
  document.getElementById('feedbackTypeProblemaBtn')?.addEventListener('click', () => setFeedbackType('problema'));

  document.getElementById('feedbackForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const msgInput = document.getElementById('feedbackMessageInput');
    const msgWrap = document.getElementById('feedbackMessageWrap');
    const submitBtn = document.getElementById('feedbackSubmitBtn');
    const fallbackBox = document.getElementById('feedbackOfflineFallback');
    clearAllInlineErrors(helpFeedbackModal);
    document.getElementById('feedbackAlert')?.classList.add('hidden');
    fallbackBox?.classList.add('hidden');

    const rawMsg = msgInput?.value.trim() || '';
    if (rawMsg.length < 5) {
      triggerInlineFieldError(msgWrap, msgInput, 'Escreva um pouco mais para enviar.');
      return;
    }

    const feedbackType = document.getElementById('feedbackTypeValue')?.value === 'problema' ? 'problema' : 'sugestao';
    const platform = typeof window !== 'undefined' && window.innerWidth < 1024 ? 'mobile' : 'desktop';
    if (submitBtn) submitBtn.disabled = true;

    try {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        throw new Error('OFFLINE');
      }
      await submitFeedbackToCloud({
        userId: ctx.getUserId(),
        type: feedbackType,
        message: rawMsg,
        appVersion: APP_VERSION,
        platform
      });
      if (msgInput) msgInput.value = '';
      showFeedbackAlert('Mensagem enviada. Obrigado!', 'success');
      ctx.showToast('Mensagem enviada. Obrigado!');
    } catch {
      const typeLabel = feedbackType === 'problema' ? 'Relato de problema' : 'Sugestão';
      lastFeedbackFallbackText = `[${typeLabel}] SaldoHoras v${APP_VERSION} (${platform})\n${rawMsg}`;
      // O Safari recusa a cópia quando a resposta demora: aí só o botão Copiar resolve
      const copied = await ctx.copyText(lastFeedbackFallbackText);
      const mailLink = document.getElementById('feedbackMailFallbackLink');
      if (mailLink) {
        mailLink.href = `mailto:?subject=${encodeURIComponent(`Sobre o SaldoHoras (${typeLabel})`)}&body=${encodeURIComponent(lastFeedbackFallbackText)}`;
      }
      fallbackBox?.classList.remove('hidden');
      ctx.showToast(copied ? 'Não deu para enviar agora. Seu texto foi copiado.' : 'Não deu para enviar agora. Toque em Copiar mensagem ou mande por e-mail.');
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  document.getElementById('feedbackCopyFallbackBtn')?.addEventListener('click', async () => {
    if (!lastFeedbackFallbackText) return;
    const ok = await ctx.copyText(lastFeedbackFallbackText);
    ctx.showToast(ok ? 'Mensagem copiada' : COPY_FAILED);
  });

  /** Chamado a cada mudança nos dados. */
  function render(chrono) {
    const hasAnyEntries = chrono.length > 0;
    document.getElementById('commEmptyState').classList.toggle('hidden', hasAnyEntries);
    document.getElementById('commChannelTabs').classList.toggle('hidden', !hasAnyEntries);
    document.getElementById('commChannelsGrid').classList.toggle('hidden', !hasAnyEntries);
    const { emailText, whatsappText } = buildCommunicationTemplates(chrono, ctx.getSettings());
    defaultTemplatesCache = { emailTemplate: emailText, whatsappTemplate: whatsappText };
    showTemplateText('emailTemplate');
    showTemplateText('whatsappTemplate');
  }

  return {
    render,
    syncContact,
    openInitialSetupModal,
    /** Texto do RH mudado pela pessoa e ainda na tela. */
    hasEditedText: () => Object.keys(editedTemplates).length > 0,
    reset() {
      defaultTemplatesCache = { emailTemplate: '', whatsappTemplate: '' };
      editedTemplates = {};
    }
  };
}
