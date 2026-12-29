// Página "Quando vencem as minhas horas?" e regra passada por link.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { diasEntre, dizerQuantoFalta, montarLink, somarMeses } from '../quando-vence/pagina.js';
import { addDaysToISO } from '../js/config.js';
import { buildRuleCode, buildRuleLink, describeRule, linkEntryToForm, parseLinkEntry, parseRuleCode } from '../js/links.js';
import { parseAndCleanAppLaunchUrl } from '../js/pwa.js';
import { SECTOR_CATALOG, UNION_CATALOG } from '../js/rules-catalog.js';

const raiz = new URL('../', import.meta.url);
const ler = (f) => fs.readFileSync(new URL(f, raiz), 'utf8');
const html = ler('quando-vence/index.html');
const URL_PAGINA = 'https://vb2103.github.io/MeuBancodeHoras.brunosantos/quando-vence/';

test('meses pelo calendário: mesmo dia, ou o último do mês', () => {
  assert.equal(somarMeses('2026-12-10', 6), '2027-06-10');
  assert.equal(somarMeses('2026-08-31', 6), '2027-02-28');
  assert.equal(somarMeses('2027-08-31', 6), '2028-02-29');
  assert.equal(somarMeses('2028-02-29', 12), '2029-02-28');
  assert.equal(somarMeses('2026-12-31', 12), '2027-12-31');
});

test('120, 180 e 365 dias nunca passam da data contada mês a mês', () => {
  for (let i = 0; i < 1500; i += 1) {
    const dia = addDaysToISO('2026-01-01', i);
    assert.ok(addDaysToISO(dia, 120) <= somarMeses(dia, 4), dia);
    assert.ok(addDaysToISO(dia, 180) <= somarMeses(dia, 6), dia);
    assert.ok(addDaysToISO(dia, 365) <= somarMeses(dia, 12), dia);
  }
});

test('quanto falta segue o app: no último dia ainda vale', () => {
  assert.equal(diasEntre('2026-12-26', '2027-01-01'), 6);
  assert.match(dizerQuantoFalta(0), /É hoje/);
  assert.equal(dizerQuantoFalta(1), 'Falta 1 dia.');
  assert.equal(dizerQuantoFalta(164), 'Faltam 164 dias.');
  assert.equal(dizerQuantoFalta(-1), 'O prazo passou ontem.');
  assert.equal(dizerQuantoFalta(-20), 'O prazo passou há 20 dias.');
});

test('horas da página chegam ao formulário do app com a mesma data-limite', () => {
  const href = new URL(montarLink({ dia: '2026-12-10', minutos: 150, prazo: 365, modo: 'signup' }), URL_PAGINA).href;
  const launch = parseAndCleanAppLaunchUrl(`${href}&code=pkce-1`);
  assert.deepEqual([launch.mode, launch.hours, launch.minutes, launch.date, launch.expiryDays], ['signup', 2, 30, '2026-12-10', 365]);
  assert.match(launch.cleanUrl, /app\.html\?code=pkce-1$/);
  const entry = parseLinkEntry({ date: launch.date, minutes: 150, expiryDays: launch.expiryDays });
  assert.deepEqual(linkEntryToForm(entry), { type: 'credit', category: 'overtime', date: '2026-12-10', minutes: 150, expiry: '2027-12-10' });
});

test('horas com valores estranhos no endereço são ignoradas', () => {
  for (const date of [null, '', '2026-02-30', '1999-12-31', '<b>', '2026-12-10x', 20261210]) assert.equal(parseLinkEntry({ date, minutes: 60, expiryDays: 180 }), null, String(date));
  assert.deepEqual(parseLinkEntry({ date: '2026-12-10', minutes: -5, expiryDays: 9999 }), { category: 'overtime', date: '2026-12-10', minutes: 0, expiryDays: null });
  assert.equal('expiry' in linkEntryToForm(parseLinkEntry({ date: '2026-12-10', minutes: 60, expiryDays: 1.5 })), false);
});

const base = { userName: 'Fulana de Tal', dailyMinutes: 480, overtimeMultiplier: 1.5, holidayMultiplier: 1.4, expiryDays: 180, stateUf: 'MG' };

test('toda regra do catálogo e a personalizada vão e voltam iguais', () => {
  const casos = [
    ...UNION_CATALOG.map((u) => ({ ...base, ...u, unionMode: 'union', unionCode: u.code, companySector: u.sector })),
    ...SECTOR_CATALOG.map((s) => ({ ...base, ...s, unionMode: 'sector', unionCode: s.unionCode, companySector: s.code })),
    { ...base, unionMode: 'custom', dailyMinutes: 528, overtimeMultiplier: 1.6667, holidayMultiplier: 2, expiryDays: 90 }
  ];
  for (const s of casos) {
    const rule = parseRuleCode(buildRuleCode(s));
    assert.ok(rule, buildRuleCode(s));
    for (const [k, v] of Object.entries(rule)) assert.equal(v, s[k], `${buildRuleCode(s)}: ${k}`);
  }
});

test('o link leva só o código da regra e os números', () => {
  const link = buildRuleLink({ ...base, unionMode: 'union', unionCode: 'sindpd_sp', notes: 'segredo', entries: [1] }, 'https://exemplo.com/pasta/');
  assert.equal(link, 'https://exemplo.com/pasta/app.html?regra=u-sindpd_sp-480-1.5-1.4-180');
  // Código que não está no catálogo não vai como texto
  assert.equal(buildRuleCode({ ...base, unionMode: 'union', unionCode: 'Fulana' }), 'p-480-1.5-1.4-180');
  assert.deepEqual(Object.keys(parseRuleCode('p-480-1.5-1.4-180')).sort(), ['dailyMinutes', 'expiryDays', 'holidayMultiplier', 'overtimeMultiplier', 'unionMode']);
});

test('regra adulterada é recusada', () => {
  const ruins = ['', null, 5, 'x', 'u-inventado-480-1.5-1.4-180', 's-sindpd_sp-480-1.5-1.4-180', 'u-__proto__-480-1.5-1.4-180',
    'p-59-1.5-1.4-180', 'p-1441-1.5-1.4-180', 'p-480-0.4-1.4-180', 'p-480-1.5-5.1-180', 'p-480-1.5-1.4-14', 'p-480-1.5-1.4-731',
    'p-480-1.5-1.4--180', 'p-480-1e1-1.4-180', 'p-480-1.5-1.4-180-', ' p-480-1.5-1.4-180', 'p-480-1.5-1.4-180\n', '<img src=x>-480-1.5-1.4-180',
    `p-480-1.5-1.4-${'1'.repeat(500)}`];
  for (const r of ruins) assert.equal(parseRuleCode(r), null, String(r).slice(0, 60));
});

test('o que aparece antes de enviar', () => {
  assert.deepEqual(describeRule(parseRuleCode('u-sindpd_sp-480-1.5-1.4-180')), [
    ['Regra', 'SINDPD-SP, Tecnologia da Informação (SP)'], ['Dia de trabalho', '08:00'], ['1 hora extra vale', '1h30'],
    ['1 hora no feriado vale', '1h24'], ['As horas vencem em', '180 dias']
  ]);
  assert.equal(describeRule(parseRuleCode('p-480-1-1-180'))[0][1], 'Regra própria');
});

test('página: endereço oficial, sitemap, CSP e arquivos', () => {
  assert.ok(html.includes(`<link rel="canonical" href="${URL_PAGINA}" />`));
  assert.ok(ler('sitemap.xml').includes(`<loc>${URL_PAGINA}</loc>`));
  const limpo = html.replace(/<!--[\s\S]*?-->/g, '');
  const csp = limpo.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(csp, /media-src 'self'/);
  const scripts = csp.split(';').map((d) => d.trim()).find((d) => d.startsWith('script-src'));
  assert.doesNotMatch(scripts, /unsafe|\*/);
  for (const [, corpo] of limpo.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
    const hash = `'sha256-${createHash('sha256').update(corpo.replace(/\r\n/g, '\n')).digest('base64')}'`;
    assert.ok(scripts.includes(hash), `script embutido mudou; no script-src da CSP use ${hash}`);
  }
  for (const [, ref] of html.matchAll(/\s(?:href|src)="(\.[^"]+)"/g)) {
    const alvo = new URL(ref, new URL('quando-vence/', raiz));
    assert.ok(fs.existsSync(new URL(alvo.pathname + (alvo.pathname.endsWith('/') ? 'index.html' : ''), alvo)), `${ref} não existe`);
  }
  assert.equal(html.match(/landing\.css\?v=\d+/)[0], ler('index.html').match(/landing\.css\?v=\d+/)[0]);
  assert.ok(ler('index.html').includes('href="./quando-vence/"'));
});

test('página: prazos prontos e o que acontece com hora vencida', () => {
  const prazos = [...html.matchAll(/data-prazo="(\d+)" data-meses="(\d+)"/g)].map((m) => [Number(m[1]), Number(m[2])]);
  assert.deepEqual(prazos, [[120, 4], [180, 6], [365, 12]]);
  assert.match(html, /hora vencida não some/);
  assert.doesNotMatch(html, /sindicato|sindpd|convenç/i, 'só prazos genéricos');
});

test('página fica fora da cópia do app, e sem conexão dá lugar à inicial', () => {
  const sw = ler('sw.js');
  const listas = [...sw.matchAll(/const (?:APP_SHELL|OPTIONAL)_ASSETS = \[([\s\S]*?)\n\];/g)].map((m) => m[1]).join('');
  assert.ok(!listas.includes('quando-vence'));
  assert.match(sw, /\['\.\/manuais\/', '\.\/quando-vence\/'\]/);
  // Quem pediu um guia fica sabendo o motivo
  assert.ok(sw.includes("'./#guias-sem-internet'") && ler('js/inicial.js').includes("'#guias-sem-internet'"));
});

test('página: os nomes dos botões são os mesmos do resto do site, e o rodapé leva o que foi preenchido', () => {
  const nomes = new Set([...html.matchAll(/<a [^>]*href="\.\.\/app\.html[^"]*"[^>]*>([^<]+)<\/a>/g)].map((m) => m[1]));
  assert.deepEqual([...nomes].sort(), ['Abrir o app', 'Criar conta grátis', 'Entrar', 'Experimentar sem criar conta']);
  const js = ler('quando-vence/pagina.js');
  assert.match(js, /'main a\[href\*="app\.html"\], footer a\[href\*="app\.html"\]'/);
  assert.equal(montarLink({ dia: '2026-03-10', minutos: 125, prazo: 90, modo: 'guest' }), '../app.html?mode=guest&dia=2026-03-10&prazo=90&h=2&m=5');
});

test('quando vence: campo com erro é anunciado pelo leitor de tela', () => {
  const js = ler('quando-vence/pagina.js');
  assert.doesNotMatch(js, /toggleAttribute\('aria-invalid'/, 'atributo vazio vale como "sem erro"');
  assert.match(js, /setAttribute\('aria-invalid', 'true'\)/);
});
