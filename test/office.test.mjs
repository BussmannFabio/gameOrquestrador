import test from 'node:test';
import assert from 'node:assert/strict';
import { advancePlayer, agentState, makeTeam, newPlayer, placeTeam } from '../public/office.mjs';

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

test('player can move, climb the office stairs and descend through a platform', () => {
  const player = newPlayer();
  const keys = { left: false, right: false, up: false, down: false };
  const run = (steps, pressed = {}) => {
    for (let frame = 0; frame < steps; frame++) advancePlayer(player, { ...keys, ...pressed }, 1 / 60);
  };
  for (let stair = 0; stair < 5; stair++) {
    run(1, { up: true });
    run(70);
    assert.equal(player.floor, 257 - stair * 27);
  }
  run(1, { up: true, right: true });
  run(19, { right: true });
  run(55);
  assert.equal(player.floor, 134);
  assert.ok(player.x > 265);
  run(1, { down: true });
  run(65);
  assert.equal(player.floor, 280);
});
