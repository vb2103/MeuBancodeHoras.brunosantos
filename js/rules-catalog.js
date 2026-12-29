import { applyMultiplierToMinutes, formatHHMM } from './time.js';

/**
 * Catálogo de referência para Sindicatos / CCTs e Ramos da Empresa (Brasil).
 * Os parâmetros sugeridos preenchem automaticamente jornada (HH:MM), multiplicadores,
 * validade e UF padrão, podendo ser ajustados manualmente conforme acordo vigente.
 */

export const UNION_CATALOG = [
  {
    code: 'sindpd_sp',
    name: 'SINDPD-SP — Tecnologia da Informação (SP)',
    sector: 'tecnologia',
    stateUf: 'SP',
    dailyMinutes: 480,
    overtimeMultiplier: 1.5,
    holidayMultiplier: 1.4,
    expiryDays: 120,
    note: 'Já preenche a jornada, quanto vale a hora e o prazo. Você pode mudar tudo conforme o seu acordo. Se o prazo passar, as horas continuam no seu saldo.'
  },
  {
    code: 'ti_sindpd',
    name: 'SINDPD / TI — Referência Nacional',
    sector: 'tecnologia',
    stateUf: 'SP',
    dailyMinutes: 480,
    overtimeMultiplier: 1.5,
    holidayMultiplier: 1.4,
    expiryDays: 180,
    note: 'Referência SINDPD/TI (Banco de Horas): jornada 08:00/dia, hora extra 1,5x, feriado trabalhado 1,4x (+40% em horas) e prazo de 180 dias.'
  },
  {
    code: 'sindpd_rj',
    name: 'SINDPD-RJ — Tecnologia da Informação (RJ)',
    sector: 'tecnologia',
    stateUf: 'RJ',
    dailyMinutes: 480,
    overtimeMultiplier: 1.5,
    holidayMultiplier: 2.0,
    expiryDays: 180,
    note: 'Referência TI/RJ: jornada 08:00/dia, extra 1,5x, feriado 2,0x e validade 180 dias.'
  },
  {
    code: 'sindados_mg',
    name: 'SINDADOS-MG — Processamento de Dados (MG)',
    sector: 'tecnologia',
    stateUf: 'MG',
    dailyMinutes: 480,
    overtimeMultiplier: 1.5,
    holidayMultiplier: 2.0,
    expiryDays: 180,
    note: 'Referência TI/MG: jornada 08:00/dia, extra 1,5x, feriado 2,0x e validade 180 dias.'
  },
  {
    code: 'bancarios',
    name: 'Contraf / FENABAN — Categoria Bancária',
    sector: 'financeiro',
    stateUf: 'SP',
    dailyMinutes: 360,
    overtimeMultiplier: 1.5,
    holidayMultiplier: 2.0,
    expiryDays: 180,
    note: 'Referência Bancários: jornada padrão 06:00/dia (30h/sem), extra 1,5x, feriado 2,0x.'
  },
  {
    code: 'comerciarios',
    name: 'Fecomerciários / SECOM — Comércio e Varejo',
    sector: 'comercio',
    stateUf: 'SP',
    dailyMinutes: 504,
    overtimeMultiplier: 1.5,
    holidayMultiplier: 1.0,
    expiryDays: 180,
    note: 'Referência Comércio: 08:24/dia (42h/sem em 5 dias, EC 141/2026; 40h a partir de 16/12/2027), folga compensatória de feriado 1,0x. Confira seu contrato ou acordo.'
  },
  {
    code: 'metalurgicos',
    name: 'CNTM / SMABC — Metalúrgicos e Indústria',
    sector: 'industria',
    stateUf: 'SP',
    dailyMinutes: 504,
    overtimeMultiplier: 1.5,
    holidayMultiplier: 2.0,
    expiryDays: 365,
    note: 'Referência Indústria: 08:24/dia (42h/sem em 5 dias, EC 141/2026; 40h a partir de 16/12/2027), extra 1,5x, feriado 2,0x e banco anual (365 dias). Confira seu contrato ou acordo.'
  },
  {
    code: 'saude',
    name: 'SINDHOSP / Saúde e Hospitais',
    sector: 'saude',
    stateUf: 'SP',
    dailyMinutes: 360,
    overtimeMultiplier: 1.5,
    holidayMultiplier: 2.0,
    expiryDays: 180,
    note: 'Referência Saúde: jornada de 06:00/dia (36h/sem), ajuste livre para 12:00 em escalas 12x36.'
  },
  {
    code: 'callcenter',
    name: 'Sintratel — Telemarketing e Atendimento',
    sector: 'servicos',
    stateUf: 'SP',
    dailyMinutes: 360,
    overtimeMultiplier: 1.5,
    holidayMultiplier: 1.0,
    expiryDays: 180,
    note: 'Referência Atendimento (NR-17): até 06:00/dia e 36h/sem de atividade, extra 1,5x e compensação 1,0x. Até 15/12/2027 há transição que permite até 07:12 em 5 dias: confira seu contrato ou acordo.'
  },
  {
    code: 'logistica',
    name: 'Fetrolog — Transportes e Logística',
    sector: 'logistica',
    stateUf: 'SP',
    dailyMinutes: 504,
    overtimeMultiplier: 1.5,
    holidayMultiplier: 2.0,
    expiryDays: 180,
    note: 'Referência Logística: 08:24/dia (42h/sem em 5 dias, EC 141/2026; 40h a partir de 16/12/2027), extra 1,5x e feriado 2,0x. Confira seu contrato ou acordo.'
  },
  {
    code: 'educacao',
    name: 'SINPRO — Professores e Ensino Privado',
    sector: 'educacao',
    stateUf: 'SP',
    dailyMinutes: 480,
    overtimeMultiplier: 1.5,
    holidayMultiplier: 2.0,
    expiryDays: 180,
    note: 'Referência Ensino Privado: base 08:00/dia, extra 1,5x, feriado 2,0x e compensação semestral.'
  },
  {
    code: 'clt_individual',
    name: 'Acordo Individual CLT (Art. 59 §5º — 1:1)',
    sector: 'servicos',
    stateUf: 'SP',
    dailyMinutes: 480,
    overtimeMultiplier: 1.0,
    holidayMultiplier: 1.0,
    expiryDays: 180,
    note: 'Banco de horas individual semestral (180 dias) com compensação simples 1:1.'
  },
  {
    code: 'outro',
    name: 'Outro Sindicato / Acordo Personalizado',
    sector: 'outro',
    stateUf: 'SP',
    dailyMinutes: 480,
    overtimeMultiplier: 1.0,
    holidayMultiplier: 1.0,
    expiryDays: 180,
    note: 'Ajuste manualmente a jornada (HH:MM), multiplicadores e prazo de validade.'
  }
];

export const SECTOR_CATALOG = [
  {
    code: 'tecnologia',
    label: 'Tecnologia, Software e Dados',
    unionCode: 'sindpd_sp',
    dailyMinutes: 480,
    overtimeMultiplier: 1.5,
    holidayMultiplier: 1.4,
    expiryDays: 120,
    desc: 'Ramo de TI (ref. SINDPD-SP): jornada de 08:00/dia, extra 1,5x e feriado trabalhado 1,4x (+40% em banco de horas: 08:00 = 11:12). Se o prazo passar, as horas continuam no saldo.'
  },
  {
    code: 'comercio',
    label: 'Comércio, Varejo e Lojas',
    unionCode: 'comerciarios',
    dailyMinutes: 504,
    overtimeMultiplier: 1.5,
    holidayMultiplier: 1.0,
    expiryDays: 180,
    desc: 'Ramo do Comércio: sugerimos 08:24/dia (42h/sem em 5 dias; 40h a partir de 16/12/2027) com compensação de feriados em folga. Confira seu acordo.'
  },
  {
    code: 'industria',
    label: 'Indústria e Manufatura',
    unionCode: 'metalurgicos',
    dailyMinutes: 504,
    overtimeMultiplier: 1.5,
    holidayMultiplier: 2.0,
    expiryDays: 365,
    desc: 'Ramo Industrial: sugerimos 08:24/dia (42h/sem em 5 dias; 40h a partir de 16/12/2027), extra 1,5x, feriado 2,0x e banco anual (365 dias). Confira seu acordo.'
  },
  {
    code: 'saude',
    label: 'Saúde, Clínicas e Hospitais',
    unionCode: 'saude',
    dailyMinutes: 360,
    overtimeMultiplier: 1.5,
    holidayMultiplier: 2.0,
    expiryDays: 180,
    desc: 'Ramo da Saúde: sugerimos 06:00/dia (ou edite para 12:00 em escala 12x36).'
  },
  {
    code: 'financeiro',
    label: 'Bancos, Fintechs e Financeiro',
    unionCode: 'bancarios',
    dailyMinutes: 360,
    overtimeMultiplier: 1.5,
    holidayMultiplier: 2.0,
    expiryDays: 180,
    desc: 'Ramo Financeiro: sugerimos jornada padrão de 06:00/dia (30h/sem), extra 1,5x e feriado 2,0x.'
  },
  {
    code: 'logistica',
    label: 'Logística, Armazenagem e Transportes',
    unionCode: 'logistica',
    dailyMinutes: 504,
    overtimeMultiplier: 1.5,
    holidayMultiplier: 2.0,
    expiryDays: 180,
    desc: 'Ramo de Logística: sugerimos 08:24/dia (42h/sem em 5 dias; 40h a partir de 16/12/2027), extra 1,5x e feriado 2,0x. Confira seu acordo.'
  },
  {
    code: 'servicos',
    label: 'Serviços, Escritório e Administrativo',
    unionCode: 'sindpd_sp',
    dailyMinutes: 480,
    overtimeMultiplier: 1.5,
    holidayMultiplier: 1.4,
    expiryDays: 120,
    desc: 'Ramo de Serviços/Escritório (ref. SINDPD-SP): jornada 08:00/dia, extra 1,5x e feriado 1,4x (+40% em horas), editável conforme sua CCT. Se o prazo passar, as horas continuam no saldo.'
  },
  {
    code: 'educacao',
    label: 'Educação, Escolas e Treinamento',
    unionCode: 'educacao',
    dailyMinutes: 480,
    overtimeMultiplier: 1.5,
    holidayMultiplier: 2.0,
    expiryDays: 180,
    desc: 'Ramo Educacional: sugerimos 08:00/dia, extra 1,5x, feriado 2,0x e validade de 180 dias.'
  },
  {
    code: 'publico',
    label: 'Setor Público / Autarquia (1:1)',
    unionCode: 'clt_individual',
    dailyMinutes: 480,
    overtimeMultiplier: 1.0,
    holidayMultiplier: 1.0,
    expiryDays: 365,
    desc: 'Setor Público: compensação simples 1:1 (08:00/dia) com prazo estendido de 365 dias.'
  },
  {
    code: 'outro',
    label: 'Outro Ramo / Personalizado',
    unionCode: 'outro',
    dailyMinutes: 480,
    overtimeMultiplier: 1.0,
    holidayMultiplier: 1.0,
    expiryDays: 180,
    desc: 'Ramo personalizado: defina sua jornada diária em HH:MM e os multiplicadores desejados.'
  }
];

export function findUnionByCode(code) {
  return UNION_CATALOG.find((u) => u.code === code) || null;
}

export function findSectorByCode(code) {
  return SECTOR_CATALOG.find((s) => s.code === code) || null;
}

/** Nome da regra na tela e na mensagem. Nos arquivos e nos ciclos salvos vale getActiveRuleSummary. */
export function getRuleNameForScreen(settings) {
  return settings.unionMode === 'custom' ? 'Regra própria' : getActiveRuleSummary(settings);
}

/** Quanto vale 1 hora, em horas: 1 vira "1 hora", 1,4 vira "1h24". Nos arquivos vale formatMultiplier. */
export function formatHourWorth(multiplier) {
  const [hours, minutes] = formatHHMM(applyMultiplierToMinutes(60, Number(multiplier) || 1)).split(':');
  if (minutes === '00') return Number(hours) === 1 ? '1 hora' : `${Number(hours)} horas`;
  return `${Number(hours)}h${minutes}`;
}

export function getActiveRuleSummary(settings) {
  if (settings.unionMode === 'union') {
    const u = findUnionByCode(settings.unionCode);
    return u ? u.name.split('—')[0].trim() : (settings.unionCode || 'Sindicato');
  }
  if (settings.unionMode === 'custom') {
    return 'Regra Personalizada';
  }
  const s = findSectorByCode(settings.companySector);
  return s ? s.label.split(',')[0].trim() : (settings.companySector || 'Ramo');
}
