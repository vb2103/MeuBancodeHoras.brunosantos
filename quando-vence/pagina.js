import { addDaysToISO, formatDateBR, getLocalDateISO, isValidISODate } from '../js/config.js';
import { montarCabecalho } from '../js/cabecalho.js';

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
  if (faltam === 0) return 'É hoje. Amanhã o prazo já terá passado.';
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

function iniciar() {
  const id = (n) => document.getElementById(n);
  const [dia, horas, minutos, outro] = ['qv-dia', 'qv-horas', 'qv-minutos', 'qv-outro'].map(id);
  const prazos = [...document.querySelectorAll('[data-prazo]')];
  const hoje = getLocalDateISO();
  dia.max = hoje;
  dia.value = hoje;
  let escolha = prazos.find((b) => b.getAttribute('aria-pressed') === 'true');

  const numero = (campo, max) => Math.max(0, Math.min(max, Math.trunc(Number(campo.value)) || 0));

  function mostrarErro(texto) {
    id('qv-certo').hidden = Boolean(texto);
    id('qv-erro').hidden = !texto;
    id('qv-erro').textContent = texto;
  }

  function atualizar() {
    const eOutro = escolha.dataset.prazo === 'outro';
    id('qv-outro-campo').hidden = !eOutro;
    const prazo = Number(eOutro ? outro.value : escolha.dataset.prazo);
    const semData = !isValidISODate(dia.value) || dia.value < '2000-01-01';
    const semPrazo = !Number.isInteger(prazo) || prazo < 1 || prazo > 730;
    dia.toggleAttribute('aria-invalid', semData || dia.value > hoje);
    outro.toggleAttribute('aria-invalid', semPrazo);
    if (semData) return mostrarErro('Escolha o dia em que você fez as horas.');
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
    id('qv-data').classList.toggle('sh-fd-vencida', faltam < 0);
    id('qv-passou').hidden = faltam >= 0;
    const meses = Number(escolha.dataset.meses);
    id('qv-conta').textContent = meses
      ? `Contamos ${meses} meses como ${prazo} dias corridos, igual ao app. Se o seu acordo conta mês a mês, a data é ${formatDateBR(somarMeses(dia.value, meses))}.`
      : `${prazo} ${prazo === 1 ? 'dia corrido' : 'dias corridos'} depois do dia em que você fez as horas.`;

    const dados = { dia: dia.value, prazo, minutos: numero(horas, 24) * 60 + numero(minutos, 59) };
    let semConta = false;
    try { semConta = localStorage.getItem('saldohoras_guest_active_v1') === '1'; } catch { /* navegador sem armazenamento */ }
    // Quem já usa o app, com ou sem conta, vai direto; os outros escolhem
    const jaUsa = semConta || document.documentElement.classList.contains('sh-has-session');
    id('qv-anotar').href = montarLink({ ...dados, modo: jaUsa ? '' : 'signup' });
    id('qv-sem-conta').href = montarLink({ ...dados, modo: 'guest' });
    id('qv-sem-conta').hidden = jaUsa;
    return undefined;
  }

  prazos.forEach((botao) => botao.addEventListener('click', () => {
    escolha = botao;
    prazos.forEach((b) => b.setAttribute('aria-pressed', String(b === botao)));
    atualizar();
    if (botao.dataset.prazo === 'outro') outro.focus();
  }));
  [dia, horas, minutos, outro].forEach((campo) => campo.addEventListener('input', atualizar));
  window.addEventListener('pageshow', atualizar); // ao voltar pela seta, o navegador repõe os campos
  atualizar();
}

if (typeof document !== 'undefined') {
  iniciar();
  montarCabecalho();
}
