import test from 'node:test';
import assert from 'node:assert/strict';
import { agentState, animateAgent, buildFixedTeam, makeTeam, officeActivity, placeTeam } from '../public/office.mjs';

test('fixed ValeMind roster always keeps exactly 5 permanent staff members and only active interns', () => {
  const signals = [
    { id: 'plan-1', role: 'planning', roleHint: 'manager', state: 'done' },
    { id: 'plan-2', role: 'planning', roleHint: 'manager', state: 'working' },
    { id: 'plan-3', role: 'planning', roleHint: 'manager', state: 'done' },
    { id: 'plan-4', role: 'planning', roleHint: 'manager', state: 'done' },
    { id: 'dev-active', role: 'development', roleHint: 'executor', intern: true, state: 'working', worktree: 'Real Mercado' },
    { id: 'mkt-done', role: 'marketing', roleHint: 'marketing', intern: true, discarded: true, state: 'done' }
  ];
  const team = buildFixedTeam(signals, { 'staff:manager': { name: 'Diretor ValeMind' } });
  const fixed = team.filter(item => item.fixed);
  const interns = team.filter(item => item.intern);

  assert.equal(fixed.length, 5);
  assert.equal(fixed.filter(item => item.role === 'manager').length, 1);
  assert.equal(fixed.find(item => item.role === 'manager').name, 'Diretor ValeMind');
  assert.equal(fixed.find(item => item.role === 'manager').state, 'working');
  assert.equal(interns.length, 1);
  assert.match(interns[0].name, /Estagiário · Engenharia/);
});

test('every session gets a character in legacy makeTeam and places without overlap', () => {
  const agents = [
    { id: 'a', label: 'Ajustar serviço', provider: 'codex', primary: true, state: 'working' },
    { id: 'b', label: 'Campanha da loja', provider: 'antigravity', state: 'waiting' },
    { id: 'c', label: 'Revisar contrato e LGPD', state: 'done' },
    { id: 'd', label: 'Validar build e testes', interrupted: true, state: 'working' }
  ];
  const team = makeTeam([...agents, agents[0]]);
  assert.deepEqual(team.map(item => item.name), ['Orquestrador', 'Marketing', 'Jurídico', 'Engenharia']);
  assert.equal(agentState(team.at(-1)), 'Interrompido');
  assert.equal(placeTeam(team).length, agents.length);
  const reassigned = makeTeam(agents, { d: { name: 'Maya', role: 'legal' } });
  const changed = placeTeam(reassigned).find(item => item.id === 'd');
  assert.equal(changed.name, 'Maya');
  assert.equal(changed.role, 'legal');
});

test('agent layout makes room for multiple entries without dropping sessions', () => {
  const agents = Array.from({ length: 16 }, (_, index) => ({
    id: 'job-' + index, label: 'Campanha', provider: 'codex'
  }));
  const placed = placeTeam(makeTeam(agents));
  assert.equal(placed.length, 16);
  assert.equal(new Set(placed.map(item => item.x + ':' + item.y)).size, 16);
});

test('stationary top-down seats animate working steps without wandering across stairs', () => {
  const members = buildFixedTeam([
    { id: 'worker', roleHint: 'executor', intern: true, state: 'working' },
    { id: 'warning', roleHint: 'legal', intern: true, state: 'working', interrupted: true },
    { id: 'pending', roleHint: 'marketing', intern: true, state: 'dispatched' }
  ]);
  const placed = new Map(placeTeam(members).map(agent => [agent.id, agent]));
  const worker = placed.get('intern:worker');
  const idleFixed = placed.get('staff:accounting');
  assert.equal(worker.activity, 'working');
  assert.equal(idleFixed.activity, 'idle');
  assert.equal(placed.get('intern:warning').activity, 'attention');
  assert.equal(placed.get('intern:pending').activity, 'queued');
  assert.equal(officeActivity({ state: 'unknown' }), null);
  assert.equal(animateAgent(worker, 0).walking, false);
  assert.equal(animateAgent(idleFixed, 1300).x, idleFixed.x);
  assert.notEqual(animateAgent(worker, 0).step, animateAgent(worker, 240).step);
});
