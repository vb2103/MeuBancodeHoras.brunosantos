// App aberto passando da meia-noite: a tela é refeita com o dia novo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { functions, run, slice } from './tela.mjs';

function app() {
  const scope = {
    today: '2026-12-31', draws: 0, document: { visibilityState: 'visible' }, getLocalDateISO: () => scope.today,
    hasActiveWorkspace: () => true, setInterval: (fn) => { scope.everyMinute = fn; }, lastCloudRefresh: 0,
    // só o começo de renderAll interessa: ele marca o dia da tela
    renderAll: () => { scope.draws += 1; if (slice('main.js', 'function renderAll()', '\n}\n').includes('renderedDay = todayISO')) scope.renderedDay = scope.today; }
  };
  scope.Date = Date;
  functions('main.js', ['refreshWhenVisible'], scope);
  try { functions('main.js', ['renderIfDayChanged'], scope); } catch { /* versão antiga */ }
  run(slice('main.js', 'setInterval(() => {', '}, 60000);'), new Proxy(scope, { has: () => true }));
  scope.renderAll();
  return scope;
}

test('com o app na frente, a tela muda sozinha depois da meia-noite, uma vez só', () => {
  const scope = app();
  scope.everyMinute();
  assert.equal(scope.draws, 1, 'no mesmo dia não redesenha');
  scope.today = '2027-01-01';
  scope.everyMinute();
  scope.everyMinute();
  assert.equal(scope.draws, 2);
});

test('voltando ao app no dia seguinte, a tela já vem certa, mesmo sem internet', () => {
  const scope = app();
  scope.today = '2027-01-01';
  scope.refreshWhenVisible();
  assert.equal(scope.draws, 2);
});
