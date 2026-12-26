// Painel de quem administra o app. Só é baixado na conta de administrador; quem decide
// o acesso é o banco (migração 008), que também exige o segundo código.
import { supabaseClient } from '../js/db.js';
import { APP_VERSION, escapeHtml } from '../js/config.js';
import { checkCode, getActiveFactors, needsSecondStep } from '../js/two-step.js';
import {
  closeAnimatedModal,
  openAnimatedModal,
  syncSlidingTabs,
  triggerInlineFieldError
} from '../js/ui-motion.js';

const modal = document.getElementById('adminPanelModal');
const body = document.getElementById('adminPanelBody');
const TABS = [['geral', 'Geral'], ['usuarios', 'Usuários'], ['uso', 'Uso'], ['dores', 'Dores']];
const APP_NAMES = { mobile: 'Celular', desktop: 'Computador' };
const OUTSIDE = { admin: 'Sua conta', teste: 'Teste' };
const STOPS = [
  ['sem_confirmar_email', 'Cadastrou e não confirmou o e-mail'],
  ['confirmou_e_nunca_lancou', 'Confirmou e nunca lançou'],
  ['lancou_em_um_dia_so', 'Lançou em um dia só'],
  ['sem_usar_ha_30_dias', 'Não usa há mais de 30 dias']
];
const BACKUP_NAME = 'Reserva';

let showToast = () => {};
let confirmDialog = async () => false;
let data = null;
let tab = 'geral';
let run = 0;

const num = (n) => Number(n || 0).toLocaleString('pt-BR');
const plural = (n, one, many) => `${num(n)} ${Number(n) === 1 ? one : many}`;
const day = (iso) => (iso ? new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—');
const localDay = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });

export function ago(iso, now = new Date()) {
  if (!iso) return 'nunca';
  const start = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((start(now) - start(new Date(iso))) / 86400000);
  if (days <= 0) return 'hoje';
  if (days === 1) return 'ontem';
  return days < 60 ? `há ${days} dias` : day(iso);
}

// ------------------------------------------------------------- Telas de acesso

function showMessage(title, text, retry) {
  body.innerHTML = `<div class="sh-pn-center"><h3>${escapeHtml(title)}</h3><p>${escapeHtml(text)}</p>
    ${retry ? '<button type="button" id="painelRetryBtn" class="sh-pn-btn">Tentar de novo</button>' : ''}</div>`;
  if (retry) document.getElementById('painelRetryBtn').onclick = retry;
}

const codeField = (label) => `
  <div id="painelCodeWrap" class="t-input-wrap">
    <label for="painelCode">${label}</label>
    <input id="painelCode" class="t-input sh-pn-code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="000000" />
    <p class="t-error-msg" aria-live="polite"></p>
  </div>`;

function wireCode(factorIds, done = enter) {
  const form = document.getElementById('painelCodeForm');
  const input = document.getElementById('painelCode');
  const button = form.querySelector('[type=submit]');
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (button.disabled) return;
    button.disabled = true;
    const problem = await checkCode(factorIds, input.value)
      .catch(() => 'Não foi possível conferir o código. Verifique a internet e tente de novo.');
    button.disabled = false;
    if (!problem) return void done();
    input.value = '';
    triggerInlineFieldError('painelCodeWrap', input, problem);
  };
}

function showCode(factors) {
  body.innerHTML = `<form id="painelCodeForm" class="sh-pn-center" novalidate>
      <h3>Digite o segundo código</h3>
      <p>Abra seu aplicativo autenticador e veja o código do SaldoHoras.${factors.length > 1 ? ' Vale o de qualquer aparelho cadastrado.' : ''}</p>
      ${codeField('Código de 6 números')}
      <button type="submit" class="sh-pn-btn sh-pn-btn-main">Entrar no painel</button>
    </form>`;
  wireCode(factors.map((f) => f.id));
  document.getElementById('painelCode').focus();
}

function showIntro() {
  body.innerHTML = `<div class="sh-pn-center">
      <h3>Proteja o painel com um segundo código</h3>
      <p>Além da senha, o painel pede um código que muda a cada 30 segundos no seu celular. Você precisa de um aplicativo autenticador, como o Google Authenticator, o Microsoft Authenticator ou o app Senhas do iPhone.</p>
      <p>Trocar a senha ou o e-mail da conta também vai pedir o código.</p>
      <button type="button" id="painelSetupBtn" class="sh-pn-btn sh-pn-btn-main">Ativar segundo código</button>
    </div>`;
  document.getElementById('painelSetupBtn').onclick = (event) => {
    event.currentTarget.disabled = true;
    void setup();
  };
}

async function setup({ backup = false } = {}) {
  const mine = run;
  try {
    // Tentativas que ficaram pela metade ocupam o lugar da nova
    const { data: list, error: listError } = await supabaseClient.auth.mfa.listFactors();
    if (listError) throw listError;
    for (const factor of list?.all || []) {
      if (factor.status === 'unverified') await supabaseClient.auth.mfa.unenroll({ factorId: factor.id });
    }
    const { data: factor, error } = await supabaseClient.auth.mfa.enroll({
      factorType: 'totp',
      issuer: 'SaldoHoras',
      ...(backup ? { friendlyName: `${BACKUP_NAME} ${new Date().toISOString()}` } : {})
    });
    if (error) throw error;
    if (mine !== run) return;
    body.innerHTML = `<form id="painelCodeForm" class="sh-pn-center" novalidate>
        <h3>${backup ? 'Cadastre o aparelho reserva' : 'Ligue o SaldoHoras ao autenticador'}</h3>
        <p>${backup ? 'Use outro celular ou tablet. No aplicativo autenticador dele, adicione uma conta e leia este código. Se você perder o celular principal, entra com esse. Seus outros aparelhos podem pedir a senha do app de novo.' : 'No aplicativo autenticador, adicione uma conta e leia este código.'}</p>
        <img id="painelQr" class="sh-pn-qr" width="180" height="180" alt="Código QR para o aplicativo autenticador" />
        <details class="sh-pn-key"><summary>Está no mesmo celular? Use a chave</summary>
          <code>${escapeHtml(factor.totp.secret.replace(/(.{4})/g, '$1 ').trim())}</code>
          <button type="button" id="painelCopyKeyBtn" class="sh-pn-btn">Copiar chave</button>
        </details>
        ${codeField('Agora digite o código que apareceu')}
        <button type="submit" class="sh-pn-btn sh-pn-btn-main">${backup ? 'Cadastrar aparelho reserva' : 'Ativar e entrar'}</button>
        ${backup ? '<button type="button" id="painelCancelBtn" class="sh-pn-btn">Agora não</button>' : ''}
      </form>`;
    const svg = factor.totp.qr_code.slice(factor.totp.qr_code.indexOf('<'));
    document.getElementById('painelQr').src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
    document.getElementById('painelCopyKeyBtn').onclick = async () => {
      try {
        await navigator.clipboard.writeText(factor.totp.secret);
        showToast('Chave copiada');
      } catch {
        showToast('Não deu para copiar. Selecione a chave e copie.');
      }
    };
    wireCode(factor.id, backup ? () => { showToast('Aparelho reserva cadastrado'); void enter(); } : enter);
    if (backup) {
      document.getElementById('painelCancelBtn').onclick = () => {
        supabaseClient.auth.mfa.unenroll({ factorId: factor.id }).catch(() => {});
        render();
      };
    }
  } catch {
    if (mine !== run) return;
    showMessage('Não foi possível ativar agora', 'Verifique a internet e tente de novo. Nada mudou na sua conta.', enter);
  }
}

async function removeFactor(id) {
  const sure = await confirmDialog({
    title: 'Remover este autenticador?',
    message: 'O código dele deixa de valer para entrar no painel. O outro aparelho continua funcionando.',
    confirmText: 'Remover',
    variant: 'danger'
  });
  if (!sure || !data) return;
  const { error } = await supabaseClient.auth.mfa.unenroll({ factorId: id });
  if (error) return void showToast('Não foi possível remover. Tente de novo.');
  if (!data) return;
  data.fatores = data.fatores.filter((f) => f.id !== id);
  showToast('Autenticador removido');
  openTab(tab);
}

// ----------------------------------------------------------------- Conteúdo

const stat = (value, label, note = '') => `<div class="sh-pn-stat"><strong>${value}</strong><span>${label}</span>${note ? `<small>${note}</small>` : ''}</div>`;
const line = (label, value) => `<li><span>${label}</span><strong>${value}</strong></li>`;
const sum = (obj) => Object.values(obj).reduce((a, n) => a + Number(n), 0);
const empty = (text) => `<p class="sh-pn-empty">${text}</p>`;

function renderGeral() {
  const t = data.resumo.totais;
  const open = data.sugestoes.filter((s) => !s.resolvido).length;
  const failures = data.resumo.erros.length;
  const attention = [
    open && `<li><button type="button" data-ir="dores"><span>${plural(open, 'sugestão ou problema aberto', 'sugestões ou problemas abertos')}</span><b>Ver</b></button></li>`,
    failures && `<li><button type="button" data-ir="dores"><span>${plural(failures, 'erro do app em 30 dias', 'erros do app em 30 dias')}</span><b>Ver</b></button></li>`
  ].filter(Boolean);
  return `<div class="sh-pn-stats">
      ${stat(num(t.contas), 'contas', `${plural(t.novas_30_dias, 'nova', 'novas')} em 30 dias`)}
      ${stat(num(t.ativas_7_dias), 'usaram em 7 dias', `${num(t.ativas_30_dias)} em 30 dias`)}
      ${stat(num(t.lancamentos), 'lançamentos', `de ${plural(t.com_lancamento, 'conta', 'contas')}`)}
    </div>
    <h3>Precisa de atenção</h3>
    ${attention.length ? `<ul class="sh-pn-list sh-pn-links">${attention.join('')}</ul>` : empty('Nada em aberto.')}
    <h3>Novidades</h3>
    <ul class="sh-pn-list">
      ${line('Ligaram o aviso no celular', `${num(t.com_aviso)} de ${plural(t.contas, 'conta', 'contas')}`)}
      ${line(`Já usam a versão ${escapeHtml(APP_VERSION)}`, `${num(data.resumo.versoes[APP_VERSION])} de ${plural(sum(data.resumo.versoes), 'conta', 'contas')}`)}
    </ul>
    <p class="sh-pn-note">A versão conta quem abriu o app em 30 dias.${data.usuarios.some((u) => u.fora) ? ' Sua conta e as de teste ficam fora das contagens; os erros do app incluem os da sua conta.' : ''}</p>
    <h3>Segundo código</h3>
    ${renderFactors()}`;
}

function renderFactors() {
  const list = data.fatores;
  const name = (f, i) => (String(f.friendly_name || '').startsWith(BACKUP_NAME) ? 'Aparelho reserva' : i ? 'Outro aparelho' : 'Aparelho principal');
  return `<ul class="sh-pn-list">${list.map((f, i) => `<li><span>${name(f, i)}<small>desde ${day(f.created_at)}</small></span>
      ${list.length > 1 ? `<button type="button" class="sh-pn-btn" data-remover="${escapeHtml(f.id)}" aria-label="Remover ${name(f, i).toLowerCase()}">Remover</button>` : ''}</li>`).join('')}</ul>
    ${list.length > 1 ? '' : `<p>Se você perder esse celular, fica sem entrar no painel. Cadastre um segundo aparelho para não depender só dele.</p>
    <button type="button" class="sh-pn-btn sh-pn-btn-main" data-reserva>Cadastrar aparelho reserva</button>`}`;
}

function renderUsuarios() {
  return `<p class="sh-pn-note">O painel não mostra lançamentos, horas nem observações de ninguém.</p>
    <ul class="sh-pn-people">${data.usuarios.map((u) => `<li>
      <div class="sh-pn-person"><strong>${escapeHtml(u.email || 'sem e-mail')}${OUTSIDE[u.fora] ? ` <small class="sh-pn-tag">${OUTSIDE[u.fora]}</small>` : ''}</strong>
        <span>${u.confirmado ? `usou ${ago(u.ultimo_uso)}` : 'e-mail não confirmado'}</span></div>
      <dl>
        <div><dt>Cadastro</dt><dd>${day(u.cadastrado_em)}</dd></div>
        <div><dt>Último login</dt><dd>${day(u.ultimo_login)}</dd></div>
        <div><dt>Lançamentos</dt><dd>${num(u.lancamentos)}</dd></div>
        <div><dt>Aparelho</dt><dd>${u.plataforma ? `${APP_NAMES[u.plataforma] || ''} · ${escapeHtml(u.versao_app)}` : '—'}</dd></div>
        <div><dt>Aviso no celular</dt><dd>${Number(u.avisos) ? 'Ligado' : 'Desligado'}</dd></div>
      </dl></li>`).join('')}</ul>`;
}

function bars(title, key, one, many, since) {
  const weeks = data.resumo.semanas;
  const max = Math.max(1, ...weeks.map((w) => w[key]));
  return `<h3>${title}</h3><ol class="sh-pn-bars">${weeks.map((w, i) => {
    const end = new Date(`${w.semana}T12:00:00`);
    end.setDate(end.getDate() + 6);
    const unknown = since && end < new Date(`${since}T00:00:00`);
    const text = `Semana de ${localDay(w.semana)}: ${unknown ? 'sem registro' : plural(w[key], one, many)}`;
    return `<li tabindex="0" title="${text}"><span class="sr-only">${text}</span>
      <b aria-hidden="true">${unknown || !w[key] ? '' : num(w[key])}</b><i aria-hidden="true" style="height:${unknown ? 0 : Math.round((w[key] / max) * 72)}px"></i>
      <small aria-hidden="true">${i % 4 === 3 || i === 0 ? localDay(w.semana) : ''}</small></li>`;
  }).join('')}</ol>`;
}

function renderUso() {
  const r = data.resumo;
  const since = r.registro_de_uso_desde;
  const pairs = (obj, names = {}) => Object.entries(obj).sort((a, b) => b[1] - a[1])
    .map(([k, n]) => line(escapeHtml(names[k] || k), plural(n, 'conta', 'contas'))).join('');
  return `${since ? bars('Contas que usaram, por semana', 'ativas', 'conta', 'contas', since) : `<h3>Contas que usaram, por semana</h3>${empty('O registro começa quando alguém abrir esta versão do app.')}`}
    ${since ? `<p class="sh-pn-note">Registro de uso desde ${localDay(since)}.</p>` : ''}
    ${bars('Lançamentos feitos, por semana', 'lancamentos', 'lançamento', 'lançamentos')}
    ${bars('Contas novas, por semana', 'cadastros', 'conta nova', 'contas novas')}
    <div class="sh-pn-two"><div><h3>Aparelho</h3>${Object.keys(r.aparelhos).length ? `<ul class="sh-pn-list">${pairs(r.aparelhos, APP_NAMES)}</ul>` : empty('Ainda sem registro.')}</div>
    <div><h3>Versão do app</h3>${Object.keys(r.versoes).length ? `<ul class="sh-pn-list">${pairs(r.versoes)}</ul>` : empty('Ainda sem registro.')}</div></div>`;
}

function renderStop(key, label) {
  const people = data.usuarios.filter((u) => !u.fora && u.paradas?.includes(key));
  if (!people.length) return line(label, '0');
  return `<li><details><summary><span>${label}</span><strong>${num(people.length)}</strong></summary>
    <ul>${people.map((u) => `<li><b>${escapeHtml(u.email || 'sem e-mail')}</b>
      <span>cadastro em ${day(u.cadastrado_em)}${u.confirmado ? `, usou ${ago(u.ultimo_uso)}` : ''}</span></li>`).join('')}</ul></details></li>`;
}

// Abre o e-mail da pessoa que administra, já endereçado: nada é enviado pelo app
function replyLink(s) {
  const quote = s.mensagem.length > 500 ? `${s.mensagem.slice(0, 500)}…` : s.mensagem;
  const text = `Olá!\n\n\n\nVocê escreveu em ${day(s.enviado_em)}:\n${quote.split('\n').map((l) => `> ${l}`).join('\n')}`;
  const subject = s.tipo === 'problema' ? 'Sobre o problema que você relatou no SaldoHoras' : 'Sobre a sua sugestão para o SaldoHoras';
  return `mailto:${encodeURIComponent(s.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`;
}

function renderDores() {
  return `<h3>Onde as pessoas param</h3>
    <ul class="sh-pn-list sh-pn-stops">${STOPS.map(([key, label]) => renderStop(key, label)).join('')}</ul>
    <h3>Sugestões e problemas</h3>
    ${data.sugestoes.length ? `<ul class="sh-pn-cards">${data.sugestoes.map((s) => `<li${s.resolvido ? ' class="sh-pn-done"' : ''}>
      <p class="sh-pn-meta">${s.tipo === 'problema' ? 'Problema' : 'Sugestão'} · ${ago(s.enviado_em)} · ${escapeHtml(s.email || 'sem conta')} · ${APP_NAMES[s.plataforma] || ''} ${escapeHtml(s.versao_app || '')}</p>
      <p>${escapeHtml(s.mensagem)}</p>
      <div class="sh-pn-actions">${s.email ? `<a class="sh-pn-btn" href="${escapeHtml(replyLink(s))}">Responder por e-mail</a>` : ''}
      <button type="button" class="sh-pn-btn" data-resolver="${escapeHtml(s.id)}">${s.resolvido ? 'Reabrir' : 'Marcar como resolvido'}</button></div></li>`).join('')}</ul>`
    : empty('Ninguém enviou sugestão ainda.')}
    <h3>Erros do app em 30 dias</h3>
    ${data.resumo.erros.length ? `<ul class="sh-pn-cards">${data.resumo.erros.map((e) => `<li>
      <p class="sh-pn-meta">${ago(e.ultimo)} · ${num(e.vezes)} ${Number(e.vezes) === 1 ? 'vez' : 'vezes'} · ${plural(e.contas, 'conta', 'contas')} · versão ${escapeHtml(e.versao_app)}</p>
      <p class="sh-pn-error">${escapeHtml(e.mensagem)}</p><p class="sh-pn-meta">${escapeHtml(e.onde)}</p></li>`).join('')}</ul>`
    : empty('Nenhum erro registrado.')}`;
}

const VIEWS = { geral: renderGeral, usuarios: renderUsuarios, uso: renderUso, dores: renderDores };

function openTab(name, { focus = false } = {}) {
  tab = name;
  const bar = document.getElementById('painelTabs');
  bar.querySelectorAll('[role=tab]').forEach((b) => {
    const on = b.dataset.aba === name;
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on ? 0 : -1;
    if (on) {
      syncSlidingTabs(bar, b);
      if (focus) b.focus();
    }
  });
  const view = document.getElementById('painelView');
  view.setAttribute('aria-labelledby', `painelTab-${name}`);
  view.innerHTML = VIEWS[name]();
  body.scrollTop = 0;
}

function showTime() {
  const time = new Date(data.resumo.gerado_em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  document.getElementById('painelHora').textContent = `Dados das ${time}`;
}

function render() {
  body.innerHTML = `<div id="painelTabs" role="tablist" aria-label="Partes do painel" class="t-tabs sh-pn-tabs">
      <span class="t-tabs-pill" aria-hidden="true"></span>
      ${TABS.map(([id, label]) => `<button type="button" role="tab" id="painelTab-${id}" aria-controls="painelView" data-aba="${id}" class="t-tab">${label}</button>`).join('')}
    </div>
    <div class="sh-pn-fresh"><span id="painelHora"></span><button type="button" class="sh-pn-btn" data-atualizar>Atualizar</button></div>
    <div id="painelView" role="tabpanel" class="sh-pn-view"></div>`;
  showTime();
  openTab(tab);
}

body.addEventListener('click', async (event) => {
  const target = event.target.closest('[data-aba], [data-ir], [data-resolver], [data-atualizar], [data-reserva], [data-remover]');
  if (!target || !data) return;
  if (target.dataset.aba || target.dataset.ir) return void openTab(target.dataset.aba || target.dataset.ir, { focus: Boolean(target.dataset.ir) });
  if ('atualizar' in target.dataset) return void refresh(target);
  if ('reserva' in target.dataset) {
    target.disabled = true;
    return void setup({ backup: true });
  }
  if (target.dataset.remover) return void removeFactor(target.dataset.remover);
  const item = data.sugestoes.find((s) => s.id === target.dataset.resolver);
  if (!item || target.disabled) return;
  target.disabled = true;
  const { error } = await supabaseClient.rpc('bh_painel_resolver', { p_id: item.id, p_resolvido: !item.resolvido });
  if (error) {
    target.disabled = false;
    showToast('Não foi possível salvar. Tente de novo.');
    return;
  }
  item.resolvido = !item.resolvido;
  showToast(item.resolvido ? 'Marcado como resolvido' : 'Reaberto');
  if (data && tab === 'dores') openTab('dores');
});

body.addEventListener('keydown', (event) => {
  if (!event.target.matches?.('[data-aba]') || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
  event.preventDefault();
  const i = TABS.findIndex(([id]) => id === tab);
  openTab(TABS[(i + (event.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length][0], { focus: true });
});

async function load() {
  const answers = await Promise.all([
    ...['bh_painel_resumo', 'bh_painel_usuarios', 'bh_painel_sugestoes'].map((f) => supabaseClient.rpc(f)),
    getActiveFactors()
  ]);
  const failed = answers.find((a) => a.error)?.error;
  if (failed) throw failed;
  const [resumo, usuarios, sugestoes] = answers.map((a) => a.data);
  return { resumo, usuarios: usuarios || [], sugestoes: sugestoes || [], fatores: answers[3] };
}

/** Busca os números de novo sem sair da aba. Se falhar, os que estão na tela continuam. */
async function refresh(button) {
  const mine = run;
  button.disabled = true;
  button.textContent = 'Atualizando…';
  try {
    const fresh = await load();
    if (mine !== run) return;
    data = fresh;
    const top = body.scrollTop;
    openTab(tab);
    body.scrollTop = top;
    showTime();
    showToast('Painel atualizado');
  } catch {
    if (mine === run) showToast('Não foi possível atualizar. Verifique a internet.');
  }
  button.disabled = false;
  button.textContent = 'Atualizar';
}

async function enter() {
  const mine = ++run;
  showMessage('Carregando…', 'Buscando os números do app.');
  try {
    const second = await needsSecondStep();
    const factors = await getActiveFactors();
    if (mine !== run) return;
    if (second) return showCode(factors);
    if (!factors.length) return showIntro();
    const fresh = await load();
    if (mine !== run) return;
    data = fresh;
    render();
  } catch (error) {
    if (mine !== run) return;
    if (error?.code === '42501') showMessage('Acesso negado', 'Esta conta não pode abrir o painel.');
    else showMessage('Não foi possível abrir o painel', 'Ele precisa de internet. Verifique a conexão e tente de novo.', enter);
  }
}

export function openPanel(options = {}) {
  showToast = options.showToast || showToast;
  confirmDialog = options.confirmDialog || confirmDialog;
  tab = 'geral';
  openAnimatedModal(modal);
  void enter();
}

// Fechou ou saiu da conta: nada do painel fica na página
export function closePanel() {
  run += 1;
  data = null;
  closeAnimatedModal(modal, () => { if (!data) body.innerHTML = ''; });
}
