import test from 'node:test';
import assert from 'node:assert/strict';
import { agentState, animateAgent, makeTeam, officeActivity, placeTeam } from '../public/office.mjs';

test('every session gets a character, with defaults based on work and an available manager', () => {
  const agents = [
    { id: 'a', label: 'Ajustar serviço', provider: 'codex', primary: true, state: 'working' },
    { id: 'b', label: 'Campanha da loja', provider: 'antigravity', state: 'waiting' },
    { id: 'c', label: 'Revisar contrato e LGPD', state: 'done' },
    { id: 'd', label: 'Validar build e testes', interrupted: true, state: 'working' }
  ];
  const team = makeTeam([...agents, agents[0]]);
  assert.deepEqual(team.map(item => item.name), ['Gerente', 'Marketing', 'Jurídico', 'Executor']);
  assert.equal(agentState(team.at(-1)), 'Interrompido');
  assert.equal(placeTeam(team).length, agents.length);
  const reassigned = makeTeam(agents, { d: { name: 'Maya', role: 'legal' } });
  const changed = placeTeam(reassigned).find(item => item.id === 'd');
  assert.equal(changed.name, 'Maya');
  assert.equal(changed.role, 'legal');
  assert.ok(changed.x > 260 && changed.y >= 250);
});

test('agent layout makes room for multiple rows without dropping sessions', () => {
  const agents = Array.from({ length: 34 }, (_, index) => ({
    id: 'job-' + index, label: 'Campanha', provider: 'codex'
  }));
  const placed = placeTeam(makeTeam(agents));
  assert.equal(placed.length, 34);
  assert.equal(new Set(placed.map(item => item.x + ':' + item.y)).size, 34);
});

test('a team of four generalists starts with one character in each room', () => {
  const agents = Array.from({ length: 4 }, (_, index) => ({ id: 'general-' + index }));
  const team = makeTeam(agents);
  assert.deepEqual(new Set(team.map(item => item.role)), new Set(['manager', 'executor', 'marketing', 'legal']));
});

test('an unassigned agent from a populated department fills an empty room', () => {
  const team = makeTeam([
    { id: 'a', label: 'Gerência' }, { id: 'b', label: 'Integração' },
    { id: 'c', label: 'SEO' }, { id: 'd', label: 'Campanha' }
  ]);
  assert.equal(team.find(agent => agent.id === 'd').role, 'legal');
});

test('working agents stay at their desks and idle agents walk and pause', () => {
  const members = makeTeam([
    { id: 'worker', roleHint: 'executor', state: 'working' },
    { id: 'resting', roleHint: 'executor', state: 'done' },
    { id: 'warning', roleHint: 'executor', state: 'working', interrupted: true },
    { id: 'pending', roleHint: 'executor', state: 'dispatched' }
  ]);
  const placed = new Map(placeTeam(members).map(agent => [agent.id, agent]));
  const worker = placed.get('worker');
  const idle = placed.get('resting');
  const when = (agent, offset) => 80000 - agent.phase * 43 + offset;
  assert.equal(worker.activity, 'working');
  assert.equal(idle.activity, 'idle');
  assert.equal(placed.get('warning').activity, 'attention');
  assert.equal(placed.get('pending').activity, 'queued');
  assert.equal(officeActivity({ state: 'unknown' }), null);
  assert.ok(worker.y < idle.y);
  assert.equal(animateAgent(worker, when(worker, 1300)).x, worker.x);
  assert.notEqual(animateAgent(worker, when(worker, 0)).step, animateAgent(worker, when(worker, 160)).step);
  assert.notEqual(animateAgent(idle, when(idle, 1300)).x, idle.x);
  assert.equal(animateAgent(idle, when(idle, 1300)).walking, true);
  assert.equal(animateAgent(idle, when(idle, 6000)).walking, false);
  assert.deepEqual(animateAgent(idle, when(idle, 1300), true), animateAgent(idle, when(idle, 6000), true));
});
