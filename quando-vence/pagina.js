import { addDaysToISO, formatDateBR, getLocalDateISO, isValidISODate } from '../js/config.js';
import { montarCabecalho } from '../js/cabecalho.js?v=5';

const DIAS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];

/** Mesmo dia do mês, tantos meses depois; se o mês não tiver esse dia, o último dele. */
export function somarMeses(iso, meses) {
  const [ano, mes, dia] = iso.split('-').map(Number);
  const ultimo = new Date(ano, mes - 1 + meses + 1, 0).getDate();
  return getLocalDateISO(new Date(ano, mes - 1 + meses, Math.min(dia, ultimo)));
}

export function diasEntre(deISO, ateISO) {
  const utc = (iso) => { const [a, m, d] = iso.split('-').map(Number); return Date.UTC(a, m - 1, d); };
  return Math.round((utc(ateISO) - utc(deISO)) / 86400000);
}

/** Frase sobre quanto falta. No último dia as horas ainda valem, como no app. */
export function dizerQuantoFalta(faltam) {
  if (faltam === 0) return 'É hoje o último dia para usar.';
  if (faltam === 1) return 'Falta 1 dia.';
  if (faltam > 1) return `Faltam ${faltam} dias.`;
  return faltam === -1 ? 'O prazo passou ontem.' : `O prazo passou há ${-faltam} dias.`;
}

/** Endereço do app com os dados para o formulário; lá a pessoa confere e salva. */
export function montarLink({ dia, minutos, prazo, modo }) {
  const p = new URLSearchParams();
  if (modo) p.set('mode', modo);
  p.set('dia', dia);
  p.set('prazo', prazo);
  if (minutos) {
    p.set('h', Math.floor(minutos / 60));
    p.set('m', minutos % 60);
  }
  return `../app.html?${p}`;
}

// Leitor de tela só anuncia o erro com "true": o atributo vazio vale como "sem erro"
const marcarErro = (campo, ruim) => (ruim ? campo.setAttribute('aria-invalid', 'true') : campo.removeAttribute('aria-invalid'));

function iniciar() {
  const id = (n) => document.getElementById(n);
  const [dia, horas, minutos, outro] = ['qv-dia', 'qv-horas', 'qv-minutos', 'qv-outro'].map(id);
  const prazos = [...document.querySelectorAll('[data-prazo]')];
  // Ao voltar do app, o navegador repõe os campos (o Firefox, antes deste arquivo rodar), mas não o botão do prazo
  if (!dia.value) dia.value = getLocalDateISO();
  let escolha;
  const marcarPrazo = (botao) => {
    escolha = botao;
    prazos.forEach((b) => b.setAttribute('aria-pressed', String(b === botao)));
  };
  marcarPrazo(prazos.find((b) => b.dataset.prazo === window.history.state?.prazo) || prazos.find((b) => b.getAttribute('aria-pressed') === 'true'));

  // Os botões para o app, no resultado e no rodapé, levam o que foi preenchido
  const links = [...document.querySelectorAll('main a[href*="app.html"], footer a[href*="app.html"]')]
    .map((a) => ({ a, puro: a.getAttribute('href'), modo: new URL(a.href).searchParams.get('mode') || '' }));
  const levar = (dados) => links.forEach(({ a, puro, modo }) => { a.setAttribute('href', dados ? montarLink({ ...dados, modo }) : puro); });

  function mostrarErro(texto) {
    id('qv-certo').hidden = Boolean(texto);
    id('qv-erro').hidden = !texto;
    id('qv-erro').textContent = texto;
    if (texto) levar(null);
  }

  // Horas e minutos são só para anotar no app: um número errado não esconde a data, só não é levado
  function lerTempo() {
    const [h, m] = [horas, minutos].map((c) => (c.validity?.badInput ? NaN : Number(c.value)));
    const horasRuins = !Number.isInteger(h) || h < 0 || h > 24;
    const minutosRuins = !Number.isInteger(m) || m < 0 || m > 59 || (h === 24 && m > 0);
    marcarErro(horas, horasRuins);
    marcarErro(minutos, minutosRuins);
    let erro = '';
    if (horasRuins || (h === 24 && m > 0)) erro = 'O tempo vai até 24 horas, sem vírgula. Corrija para ele já aparecer preenchido no app.';
    else if (minutosRuins) erro = 'Os minutos vão de 0 a 59. Corrija para o tempo já aparecer preenchido no app.';
    if (id('qv-erro-tempo').textContent !== erro) id('qv-erro-tempo').textContent = erro;
    return erro ? 0 : h * 60 + m;
  }

  function atualizar() {
    const hoje = getLocalDateISO(); // lido a cada conta: a página pode ficar aberta de um dia para o outro
    dia.max = hoje;
    const eOutro = escolha.dataset.prazo === 'outro';
    id('qv-outro-campo').hidden = !eOutro;
    const tempo = lerTempo();
    const prazo = Number(eOutro ? outro.value : escolha.dataset.prazo);
    const semData = !isValidISODate(dia.value) || dia.value < '2000-01-01';
    const semPrazo = !Number.isInteger(prazo) || prazo < 1 || prazo > 730;
    marcarErro(dia, semData || dia.value > hoje);
    marcarErro(outro, semPrazo);
    if (semData) return mostrarErro('Escolha o dia em que você fez hora extra.');
    if (dia.value > hoje) return mostrarErro('Escolha hoje ou um dia que já passou.');
    if (semPrazo) return mostrarErro('Escreva o prazo em dias, de 1 a 730.');
    mostrarErro('');

    const limite = addDaysToISO(dia.value, prazo);
    const faltam = diasEntre(hoje, limite);
    const [ano, mes, d] = limite.split('-').map(Number);
    id('qv-data').textContent = formatDateBR(limite);
    id('qv-semana').textContent = DIAS[new Date(ano, mes - 1, d).getDay()];
    id('qv-falta').textContent = dizerQuantoFalta(faltam);
    id('qv-rotulo').textContent = faltam < 0 ? 'O prazo era' : 'Use até';
    id('qv-data').classList.toggle('vencida', faltam < 0);
    id('qv-passou').hidden = faltam >= 0;
    const meses = Number(escolha.dataset.meses);
    const mesAMes = meses && somarMeses(dia.value, meses);
    id('qv-conta').textContent = meses
      ? `Contamos ${meses} meses como ${prazo} dias corridos, igual ao app.${mesAMes === limite ? '' : ` Se o seu acordo conta os meses pelo calendário, a data é ${formatDateBR(mesAMes)}.`}`
      : `${prazo} ${prazo === 1 ? 'dia corrido' : 'dias corridos'} depois do dia em que você fez hora extra.`;

    levar({ dia: dia.value, prazo, minutos: tempo });
    return undefined;
  }

  // No celular o resultado fica embaixo: quem escolheu o prazo já o vê
  function mostrarResultado() {
    const calmo = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    document.querySelector('.qv-resultado').scrollIntoView({ block: 'nearest', behavior: calmo ? 'instant' : 'smooth' });
  }

  prazos.forEach((botao) => botao.addEventListener('click', () => {
    marcarPrazo(botao);
    window.history.replaceState({ prazo: botao.dataset.prazo }, '');
    atualizar();
    if (botao.dataset.prazo === 'outro') outro.focus();
    else mostrarResultado();
  }));
  outro.addEventListener('change', mostrarResultado);
  [dia, horas, minutos, outro].forEach((campo) => campo.addEventListener('input', atualizar));
  window.addEventListener('pageshow', atualizar); // ao voltar pela seta, o navegador repõe os campos
  document.addEventListener('visibilitychange', () => { if (!document.hidden) atualizar(); });
  atualizar();
}

if (typeof document !== 'undefined') {
  iniciar();
  montarCabecalho();
}
